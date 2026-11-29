/**
 * Host half of the Decision Inbox bundle.
 *
 * D2-A proved the owner-only Fetch path and A2UI rendering. D1-A adds the real
 * workspace-scoped Decision domain, its agent tools, and the owner-only
 * list/get/respond routes. The demo route and card remain for D2-A's client
 * spike until D2-B replaces them with the real Inbox.
 */
import { randomUUID } from "node:crypto";
import { compileDemo } from "./src/host/a2ui.js";
import { decisionDomainSpec } from "./src/host/decision-model.js";
import { DecisionService } from "./src/host/decision-service.js";
import { createDecisionTools } from "./src/host/decision-tools.js";
import { registerDecisionRoutes } from "./src/host/decision-routes.js";

export const inject = [
  "agents",
  "connection",
  "storageDomain",
  "systemPrompt",
  "tools",
  "sessions",
  "workspaceRegistry",
];

const DEMO_ROUTE = "/api/decision-inbox.demo";

export function apply(ctx) {
  // Compile the fixed D2-A fixture once at activation so an invalid body fails
  // loudly instead of returning a 500 on every browser request.
  const demoMessages = compileDemo();

  // Open the schema-validated domain lazily; the handle is owned by this plugin.
  // Route/tool handlers await the shared promise, so a slow storage backend does
  // not block plugin activation or the demo surface.
  const domainReady = ctx.storageDomain.open(decisionDomainSpec);
  const serviceReady = domainReady.then(
    (domain) => new DecisionService({ table: domain.table("decisions") }),
  );
  serviceReady.catch((error) => {
    console.error("[decision-inbox] could not open the decision-inbox storage domain", error);
  });
  ctx.effect(() => () => {
    void domainReady.then((domain) => domain.close()).catch(() => {});
  });

  ctx.effect(() =>
    ctx.connection.fetch.register({
      path: DEMO_ROUTE,
      methods: ["GET", "HEAD"],
      requestBody: "buffered",
      fetch: async (request) => {
        if (request.method === "HEAD") {
          return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
        }
        return Response.json(
          {
            ok: true,
            route: DEMO_ROUTE,
            demo: { title: "D2-A A2UI decision card" },
            messages: demoMessages,
          },
          { headers: { "Cache-Control": "no-store" } },
        );
      },
    }),
  );

  registerDecisionRoutes(ctx, serviceReady);

  for (const tool of createDecisionTools(ctx, serviceReady)) {
    ctx.effect(() => ctx.tools.register(tool), `decision-inbox: tool ${tool.name}`);
  }

  // An idle Agent receives a normal follow-up immediately. A running Agent is
  // never interrupted; this prompt makes the explicit pull discoverable at the
  // next safe boundary.
  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: "decision-inbox:async-pull",
        order: 4242,
        text: "Decision Inbox: user decisions may be queued while you are busy. At a safe boundary after finishing the current unit of work, call decision_pull before starting unrelated work. Do not call it while waiting for user input; idle decisions are delivered as normal user follow-ups.",
      }),
    "decision-inbox: async pull prompt",
  );

  // A running Agent queues results. When it becomes idle, nothing else would
  // wake it to pull; nudge once so the queued result cannot sit silently.
  const lastNudgeAt = new Map();
  ctx.effect(
    () =>
      ctx.on("agent/status", (payload) => {
        const agent = payload?.agent;
        if (
          payload?.status !== "idle" ||
          agent === undefined ||
          typeof agent.id !== "string" ||
          typeof agent.followup !== "function"
        ) {
          return;
        }
        const now = Date.now();
        if (now - (lastNudgeAt.get(agent.id) ?? 0) < 15_000) return;
        lastNudgeAt.set(agent.id, now);
        void serviceReady
          .then((service) => service.countQueuedDeliveries(agent.id))
          .then((count) => {
            if (count === 0) return;
            agent.followup({
              id: `decision-nudge-${randomUUID()}`,
              role: "user",
              content: [
                {
                  type: "text",
                  text: `[决策收件箱] 有 ${count} 条决策结果在排队。请在当前安全边界调用 decision_pull 取走；不要忽略。`,
                },
              ],
              source: { kind: "user" },
            });
          })
          .catch((error) => {
            console.error("[decision-inbox] idle pull nudge failed", error);
          });
      }),
    "decision-inbox: idle pull nudge",
  );
}
