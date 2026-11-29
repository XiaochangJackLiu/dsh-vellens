/**
 * D5: deliver decisions answered while the source Agent was offline.
 *
 * Recovery is triggered only when that Agent is next created or resumed. It does
 * not resume an Agent and it does not create a turn per decision: all offline
 * results for one Agent arrive in a single ordinary follow-up message.
 */
import { randomUUID } from "node:crypto";

/**
 * @param {object} decision
 * @returns {string}
 */
function resultLine(decision) {
  if (decision.status === "withdrawn") {
    const reason = decision.withdrawal?.reason;
    return `撤回${reason === undefined ? "" : `；原因：${reason}`}`;
  }
  const correction = decision.corrections?.at(-1);
  if (correction?.value !== undefined) {
    const unit = decision.parameter?.unit;
    const suffix = unit === undefined ? "" : ` ${unit}`;
    return `更正：${correction.previousValue}${suffix} → ${correction.value}${suffix}${correction.reason === undefined ? "" : `；原因：${correction.reason}`}`;
  }
  if (correction !== undefined) {
    const previous = decision.options.find((option) => option.id === correction.previousOptionId);
    const current = decision.options.find((option) => option.id === correction.optionId);
    return `更正：${previous?.label ?? correction.previousOptionId} → ${current?.label ?? correction.optionId}${correction.reason === undefined ? "" : `；原因：${correction.reason}`}`;
  }
  if (decision.response?.value !== undefined) {
    const unit = decision.parameter?.unit;
    return `参数值：${decision.response.value}${unit === undefined ? "" : ` ${unit}`}${decision.response.comment === undefined ? "" : `；备注：${decision.response.comment}`}`;
  }
  const option = decision.options.find((candidate) => candidate.id === decision.response?.optionId);
  const comment = decision.response?.comment;
  return `选择：${option?.label ?? decision.response?.optionId ?? "(unknown)"}（${decision.response?.optionId ?? "unknown"}）${comment === undefined ? "" : `；备注：${comment}`}`;
}

/**
 * Recover all offline results for one Agent in one follow-up.
 * @param {Promise<import("./decision-service.js").DecisionService>} serviceReady
 * @param {{ id: string, followup(message: object): void }} agent
 * @returns {Promise<{ count: number, delivered: number, failed: number }>}
 */
export async function recoverOfflineDeliveries(serviceReady, agent) {
  if (typeof agent?.id !== "string" || agent.id === "") {
    return { count: 0, delivered: 0, failed: 0 };
  }
  const service = await serviceReady;
  const decisions = service.listOfflineDeliveries(agent.id);
  if (decisions.length === 0) return { count: 0, delivered: 0, failed: 0 };

  const lines = [
    `[决策收件箱] 你在离线期间有 ${decisions.length} 条决策结果，请以最新结果为准。`,
    ...decisions.map(
      (decision, index) =>
        `（${index + 1}/${decisions.length}）${decision.title}（${decision.id}，revision ${decision.revision}）\n${resultLine(decision)}`,
    ),
    "这些结果由用户在 Agent 离线时提交。请据此继续当前任务；如果上下文已经变化，请说明并重新评估。",
  ];
  const message = {
    id: `decision-recovery-${agent.id}-${randomUUID()}`,
    role: "user",
    content: [{ type: "text", text: lines.join("\n\n") }],
    source: { kind: "user" },
  };

  let delivered = false;
  let failure;
  try {
    agent.followup(message);
    delivered = true;
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }

  let persisted = 0;
  for (const decision of decisions) {
    try {
      await service.recordDelivery(decision.workspaceId, decision.id, {
        status: delivered ? "delivered" : "failed",
        sessionId: agent.id,
        ...(delivered || failure === undefined ? {} : { error: failure }),
      });
      persisted += 1;
    } catch (error) {
      console.error("[decision-inbox] could not mark recovered delivery", decision.id, error);
    }
  }
  return {
    count: decisions.length,
    delivered: delivered ? persisted : 0,
    failed: delivered ? decisions.length - persisted : decisions.length,
  };
}
