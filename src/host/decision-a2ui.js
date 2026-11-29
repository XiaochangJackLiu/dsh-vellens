/**
 * D2-B: compile a stored Decision into an official A2UI card body.
 *
 * The Host owns the template so the Client only renders wire messages. The body
 * is built from validated Decision fields; option ids and the decision id ride
 * the action context so the owner response route can bind the click to the
 * exact record and revision.
 */
import { A2uiGenerator, CatalogConfig, ExpressFormatFactory } from "@a2ui/agent";
import { basicCatalog } from "@a2ui/web_core/v1_0";

const generator = new A2uiGenerator(
  [new CatalogConfig(basicCatalog)],
  undefined,
  new ExpressFormatFactory({ version: "1.0" }),
);

const literal = (value) => JSON.stringify(value);

/**
 * @param {object} decision - validated D1-A Decision record
 * @returns {object[]} official A2UI wire messages
 */
export function compileDecisionCard(decision) {
  if (decision === null || typeof decision !== "object") {
    throw new Error("compileDecisionCard requires a Decision record");
  }
  const children = ["title", "priority", "question"];
  const lines = [
    `surface(${literal(`decision-${decision.id}`)})`,
    `title = Text(text=${literal(decision.title)}, variant="caption")`,
    `priority = Text(text=${literal(
      `优先级 ${decision.priority}${decision.blocking ? " · 阻塞" : " · 不阻塞"} · ${decision.status}`,
    )}, variant="caption")`,
    `question = Text(text=${literal(decision.question)})`,
  ];
  if (typeof decision.context === "string" && decision.context !== "") {
    children.push("context");
    lines.push(`context = Text(text=${literal(decision.context)}, variant="caption")`);
  }
  if (typeof decision.recommendation === "string" && decision.recommendation !== "") {
    children.push("recommendation");
    lines.push(
      `recommendation = Text(text=${literal(`建议：${decision.recommendation}`)}, variant="caption")`,
    );
  }
  const optionIds = decision.options.map((_, index) => `option${index}`);
  children.push("options");
  lines.push(`options = Column(children=[${optionIds.join(", ")}])`);
  for (const [index, option] of decision.options.entries()) {
    const label =
      option.description === undefined ? option.label : `${option.label} — ${option.description}`;
    lines.push(`option${index} = Text(text=${literal(label)})`);
  }

  const pending = decision.status === "pending";
  if (pending) {
    const actionIds = decision.options.map((_, index) => `button${index}`);
    const buttonLines = [];
    for (const [index, option] of decision.options.entries()) {
      const action = literal({ decisionId: decision.id, optionId: option.id });
      buttonLines.push(
        `button${index} = Button(child=button${index}Label, action=Event("decision.respond", ${action}))`,
        `button${index}Label = Text(text=${literal(option.label)})`,
      );
    }
    children.push("actions");
    lines.push(`actions = Row(children=[${actionIds.join(", ")}])`, ...buttonLines);
  } else {
    children.push("closed");
    lines.push(
      `closed = Text(text=${literal("该决策已结束，等待 Inbox 刷新。")}, variant="caption")`,
    );
  }

  const body = [
    lines[0],
    `root = Column(children=[${children.join(", ")}])`,
    ...lines.slice(1),
  ].join("\n");
  const processor = generator.createProcessor({
    "1.0": { supportedCatalogIds: [basicCatalog.id] },
  });
  const parts = processor.parseResponse(body, { wrapped: false });
  const messages = parts.flatMap((part) =>
    part && typeof part === "object" && part.type === "a2ui" ? part.a2ui : [],
  );
  const surfaces = messages.filter(
    (message) => message && typeof message === "object" && "createSurface" in message,
  );
  if (surfaces.length !== 1) {
    throw new Error(
      `Decision card must compile to exactly one createSurface, got ${surfaces.length}`,
    );
  }
  return messages;
}
