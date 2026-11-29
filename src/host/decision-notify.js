/**
 * D3-A: notify the source Agent when an owner answers or withdraws a Decision.
 *
 * Delivery is best-effort at this layer: the owner's decision is already
 * durable, and a failed follow-up is recorded rather than rolling it back.
 * A decision created by an offline Agent records `offline`; it is delivered by
 * the Agent's next run/poll, not by auto-resuming the Agent in D3-A.
 */
import { randomUUID } from "node:crypto";

/**
 * @param {object} decision - decided, corrected, withdrawn, or reopened Decision record
 * @param {"decided"|"corrected"|"withdrawn"|"reopened"} kind
 * @returns {string}
 */
function messageText(decision, kind) {
  if (kind === "reopened") {
    const reopening = decision.reopenings?.at(-1);
    const option = decision.options.find(
      (candidate) => candidate.id === reopening?.previousOptionId,
    );
    const oldValue =
      reopening?.previousValue === undefined
        ? (option?.label ?? reopening?.previousOptionId ?? "(unknown)")
        : `${reopening.previousValue}${decision.parameter?.unit === undefined ? "" : ` ${decision.parameter.unit}`}`;
    return [
      "[决策收件箱] 用户重新打开了已作出的决定。",
      `决策：${decision.title}（${decision.id}）`,
      `问题：${decision.question}`,
      `原选择：${oldValue}`,
      ...(reopening?.reason === undefined ? [] : [`重新打开原因：${reopening.reason}`]),
      `决策版本：revision ${decision.revision}`,
      "请重新评估这个问题，并等待用户的新选择；旧选择保留在决策历史中。",
    ].join("\n");
  }
  if (kind === "withdrawn") {
    const reason = decision.withdrawal?.reason;
    return [
      "[决策收件箱] 用户撤回了待处理的决策。",
      `决策：${decision.title}（${decision.id}）`,
      `问题：${decision.question}`,
      ...(reason === undefined ? [] : [`撤回原因：${reason}`]),
      "请停止等待这个决策；不要把它当成已回答。",
    ].join("\n");
  }
  if (kind === "corrected") {
    const correction = decision.corrections?.at(-1);
    if (correction?.value !== undefined) {
      const unit = decision.parameter?.unit;
      const suffix = unit === undefined ? "" : ` ${unit}`;
      return [
        "[决策收件箱] 用户更正了已作出的决定。",
        `决策：${decision.title}（${decision.id}）`,
        `问题：${decision.question}`,
        `原参数值：${correction.previousValue}${suffix}`,
        `新参数值：${correction.value}${suffix}`,
        ...(correction.reason === undefined ? [] : [`更正原因：${correction.reason}`]),
        `决策版本：revision ${decision.revision}`,
        "请以最新参数值为准；旧值仍保留在决策历史中。",
      ].join("\n");
    }
    const previousOption = decision.options.find(
      (candidate) => candidate.id === correction?.previousOptionId,
    );
    const option = decision.options.find((candidate) => candidate.id === correction?.optionId);
    return [
      "[决策收件箱] 用户更正了已作出的决定。",
      `决策：${decision.title}（${decision.id}）`,
      `问题：${decision.question}`,
      `原选择：${previousOption?.label ?? correction?.previousOptionId ?? "(unknown)"}`,
      `新选择：${option?.label ?? correction?.optionId ?? "(unknown)"}`,
      ...(correction?.reason === undefined ? [] : [`更正原因：${correction.reason}`]),
      `决策版本：revision ${decision.revision}`,
      "请以最新选择为准；旧选择仍保留在决策历史中，不要把它当作当前结果。",
    ].join("\n");
  }
  if (decision.response?.value !== undefined) {
    const unit = decision.parameter?.unit;
    const comment = decision.response.comment;
    return [
      "[决策收件箱] 用户已作出决定。",
      `决策：${decision.title}（${decision.id}）`,
      `问题：${decision.question}`,
      `参数值：${decision.response.value}${unit === undefined ? "" : ` ${unit}`}`,
      ...(comment === undefined ? [] : [`备注：${comment}`]),
      `决策版本：revision ${decision.revision}`,
      "这是用户通过决策收件箱提交的真实结果；请据此继续当前任务。若它已与当前上下文无关，可忽略并说明。",
    ].join("\n");
  }
  const option = decision.options.find((candidate) => candidate.id === decision.response?.optionId);
  const comment = decision.response?.comment;
  return [
    "[决策收件箱] 用户已作出决定。",
    `决策：${decision.title}（${decision.id}）`,
    `问题：${decision.question}`,
    `选择：${option?.label ?? decision.response?.optionId ?? "(unknown)"}（${decision.response?.optionId ?? "unknown"}）`,
    ...(comment === undefined ? [] : [`备注：${comment}`]),
    `决策版本：revision ${decision.revision}`,
    "这是用户通过决策收件箱提交的真实结果；请据此继续当前任务。若它已与当前上下文无关，可忽略并说明。",
  ].join("\n");
}

/**
 * @param {object} ctx - Host context with optional agents service
 * @param {object} decision - terminal Decision record
 * @param {"decided"|"corrected"|"withdrawn"|"reopened"} kind
 * @param {() => string} [now]
 * @returns {{ status: "delivered"|"offline"|"failed", at: string, sessionId?: string, error?: string }}
 */
export function notifyDecisionResult(ctx, decision, kind, now = () => new Date().toISOString()) {
  const at = now();
  const sessionId = decision.source?.sessionId;
  if (typeof sessionId !== "string" || sessionId === "") {
    return { status: "offline", at, error: "Decision has no source session" };
  }
  const agent = ctx.agents?.get(sessionId);
  if (agent === undefined || typeof agent.followup !== "function") {
    return { status: "offline", at, sessionId };
  }
  const message = {
    id: `decision-${decision.id}-${randomUUID()}`,
    role: "user",
    content: [{ type: "text", text: messageText(decision, kind) }],
    source: { kind: "user" },
  };
  try {
    agent.followup(message);
    return { status: "delivered", at, sessionId };
  } catch (error) {
    return {
      status: "failed",
      at,
      sessionId,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Deliver an owner inquiry to an idle source Agent. Busy/offline Agents receive
 * it through `decision_pull` instead.
 * @param {object} ctx
 * @param {object} decision
 * @param {{ kind: 'evidence'|'question'|'constraint', message: string }} inquiry
 * @param {() => string} [now]
 * @returns {{ status: "delivered"|"offline"|"failed", at: string, sessionId?: string, error?: string }}
 */
export function notifyDecisionInquiry(
  ctx,
  decision,
  inquiry,
  now = () => new Date().toISOString(),
) {
  const at = now();
  const sessionId = decision.source?.sessionId;
  if (typeof sessionId !== "string" || sessionId === "") {
    return { status: "offline", at, error: "Decision has no source session" };
  }
  const agent = ctx.agents?.get(sessionId);
  if (agent === undefined || typeof agent.followup !== "function") {
    return { status: "offline", at, sessionId };
  }
  const labels = { evidence: "证据/补充", question: "追问", constraint: "新增约束" };
  const message = {
    id: `decision-inquiry-${decision.id}-${randomUUID()}`,
    role: "user",
    content: [
      {
        type: "text",
        text: [
          "[决策收件箱] 用户对决策补充了信息。",
          `决策：${decision.title}（${decision.id}）`,
          `问题：${decision.question}`,
          `类型：${labels[inquiry.kind] ?? inquiry.kind}`,
          `内容：${inquiry.message}`,
          `当前状态：${decision.status}`,
          "请结合这条信息处理；不要把它当成已完成的用户选择。",
        ].join("\n"),
      },
    ],
    source: { kind: "user" },
  };
  try {
    agent.followup(message);
    return { status: "delivered", at, sessionId };
  } catch (error) {
    return {
      status: "failed",
      at,
      sessionId,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
