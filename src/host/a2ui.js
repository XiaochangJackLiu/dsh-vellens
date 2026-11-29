/**
 * D2-A: compile one fixed A2UI decision-card body with the official SDK.
 *
 * This is intentionally a fixture. It proves the Host can produce A2UI wire
 * messages; the client still renders this D2-A card until D2-B uses the D1-A
 * Decision records and their dynamic card bodies.
 */
import { A2uiGenerator, CatalogConfig, ExpressFormatFactory } from "@a2ui/agent";
import { basicCatalog } from "@a2ui/web_core/v1_0";

export const DEMO_BODY = `surface("decision-demo")
root = Column(children=[title, question, options, actions])
title = Text(text="决策收件箱 · D2-A 渲染验证", variant="caption")
question = Text(text="是否把这次迁移拆成两步？")
options = Text(text="A. 先双写过渡，再切读，回滚成本低。\\nB. 一次性切换，速度快，但回滚成本高。")
actions = Row(children=[chooseA, chooseB])
chooseA = Button(child=chooseALabel, action=Event("decision.choose", {option: "A"}))
chooseALabel = Text(text="选择 A")
chooseB = Button(child=chooseBLabel, action=Event("decision.choose", {option: "B"}))
chooseBLabel = Text(text="选择 B")
`;

const generator = new A2uiGenerator(
  [new CatalogConfig(basicCatalog)],
  undefined,
  new ExpressFormatFactory({ version: "1.0" }),
);

const processor = generator.createProcessor({
  "1.0": { supportedCatalogIds: [basicCatalog.id] },
});

/**
 * Compile the fixed demo body.
 * @returns official A2UI wire messages
 * @throws when the official compiler rejects the body or the shape is wrong
 */
export function compileDemo() {
  const parts = processor.parseResponse(DEMO_BODY, { wrapped: false });
  const messages = parts.flatMap((part) =>
    part && typeof part === "object" && part.type === "a2ui" ? part.a2ui : [],
  );
  const createSurfaces = messages.filter(
    (message) => message && typeof message === "object" && "createSurface" in message,
  );
  if (createSurfaces.length !== 1) {
    throw new Error(
      `D2-A demo body must compile to exactly one createSurface, got ${createSurfaces.length}`,
    );
  }
  return messages;
}
