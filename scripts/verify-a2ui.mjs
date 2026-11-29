import { compileDemo, DEMO_BODY } from "../src/host/a2ui.js";

const messages = compileDemo();
const createSurfaces = messages.filter(
  (message) => message && typeof message === "object" && "createSurface" in message,
);
const components = messages
  .filter((message) => message && typeof message === "object" && "updateComponents" in message)
  .reduce((count, message) => count + (message.updateComponents?.components?.length ?? 0), 0);

console.log(
  JSON.stringify(
    {
      sourceLines: DEMO_BODY.split("\n").filter((line) => line.trim() !== "").length,
      messageCount: messages.length,
      createSurfaceCount: createSurfaces.length,
      componentUpdates: components,
      firstMessageKeys: messages[0] ? Object.keys(messages[0]) : [],
    },
    null,
    2,
  ),
);
