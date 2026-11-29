import { win32 } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { DecisionService } from "../src/host/decision-service.js";
import { decisionStateChangeSchema, isRepositoryRelativePath } from "../src/host/decision-model.js";
import { compileDecisionCard } from "../src/host/decision-a2ui.js";
import { notifyDecisionResult } from "../src/host/decision-notify.js";
import { recoverOfflineDeliveries } from "../src/host/decision-recovery.js";
import {
  resolveRouteWorkspace,
  resolveToolWorkspace,
  WorkspaceResolutionError,
} from "../src/host/workspace.js";
import { registerDecisionRoutes } from "../src/host/decision-routes.js";

class MemoryTable {
  constructor() {
    this.records = new Map();
  }
  get(key) {
    return this.records.get(key);
  }
  entries() {
    return this.records.entries();
  }
  async put(key, value) {
    this.records.set(key, structuredClone(value));
  }
}

const NOW = "2026-11-22T00:00:00.000Z";

function createService() {
  let counter = 0;
  const table = new MemoryTable();
  const service = new DecisionService({
    table,
    now: () => NOW,
    newId: () => `dec-00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
  });
  return { service, table };
}

function input(overrides = {}) {
  return {
    title: "Split the migration?",
    question: "Should the migration ship in two steps?",
    context: "Step one dual-writes; step two switches reads.",
    options: [
      { label: "Two steps", description: "Lower rollback cost." },
      { label: "One step", description: "Faster, higher rollback cost." },
    ],
    recommendation: "Two steps",
    priority: "P1",
    ...overrides,
  };
}

test("DecisionService create/list/get are hard-scoped by workspace", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input());
  const b = await service.create("ws-b", input({ title: "Other workspace" }));

  assert.equal(service.list("ws-a").length, 1);
  assert.equal(service.list("ws-a")[0].id, a.id);
  assert.equal(service.list("ws-b").length, 1);
  assert.equal(service.list("ws-b")[0].id, b.id);
  assert.equal(service.get("ws-a", b.id), undefined);
  assert.equal(service.get("ws-b", a.id), undefined);
  assert.equal(service.get("ws-a", a.id).id, a.id);
});

test("DecisionService responds only in the owning workspace and transitions pending -> decided", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input());

  await assert.rejects(
    () => service.respond("ws-b", a.id, { optionId: "option-1" }),
    (error) => error.code === "DECISION_NOT_FOUND" && error.status === 404,
  );

  const decided = await service.respond("ws-a", a.id, { optionId: "option-1", comment: "Go" });
  assert.equal(decided.status, "decided");
  assert.equal(decided.revision, 1);
  assert.deepEqual(decided.response, { optionId: "option-1", comment: "Go", at: NOW });
  assert.equal(service.list("ws-a", "decided").length, 1);
  assert.equal(service.list("ws-a", "pending").length, 0);

  await assert.rejects(
    () => service.respond("ws-a", a.id, { optionId: "option-2" }),
    (error) => error.code === "DECISION_ALREADY_DECIDED" && error.status === 409,
  );
});

test("DecisionService rejects stale revision and unknown option", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input());

  await assert.rejects(
    () => service.respond("ws-a", a.id, { optionId: "option-1", expectedRevision: 4 }),
    (error) => error.code === "DECISION_REVISION_CONFLICT" && error.status === 409,
  );
  await assert.rejects(
    () => service.respond("ws-a", a.id, { optionId: "option-9", expectedRevision: 0 }),
    (error) => error.code === "DECISION_OPTION_NOT_FOUND" && error.status === 400,
  );
  const decided = await service.respond("ws-a", a.id, {
    optionId: "option-2",
    expectedRevision: 0,
  });
  assert.equal(decided.response.optionId, "option-2");
});

test("DecisionService computes blocking from priority", async () => {
  const { service } = createService();
  for (const [priority, blocking] of [
    ["P0", true],
    ["P1", true],
    ["P2", false],
    ["P3", false],
  ]) {
    const decision = await service.create("ws-a", input({ priority }));
    assert.equal(decision.priority, priority);
    assert.equal(decision.blocking, blocking);
  }
});

test("DecisionService rejects invalid create input", async () => {
  const { service } = createService();
  await assert.rejects(
    () => service.create("ws-a", input({ options: [{ label: "Only one" }] })),
    (error) => error.code === "INVALID_ARGUMENT",
  );
  await assert.rejects(
    () => service.create("ws-a", input({ priority: "P9" })),
    (error) => error.code === "INVALID_ARGUMENT",
  );
  await assert.rejects(
    () => service.create("ws-a", input({ title: "  " })),
    (error) => error.code === "INVALID_ARGUMENT",
  );
});

test("tool workspace resolution uses the calling session, never a caller argument", async () => {
  const ctx = {
    sessions: {
      get(id) {
        return id === "session-a" ? { id, header: { cwd: "synthetic/ws-a" } } : undefined;
      },
    },
    workspaceRegistry: {
      list: () => [
        { id: "ws-a", path: "synthetic/ws-a", sessionIds: ["session-a"] },
        { id: "ws-b", path: "synthetic/ws-b", sessionIds: ["session-b"] },
      ],
    },
  };
  assert.deepEqual(await resolveToolWorkspace(ctx, { id: "session-a" }), {
    id: "ws-a",
    path: "synthetic/ws-a",
  });
  await assert.rejects(
    () => resolveToolWorkspace(ctx, { id: "session-missing" }),
    (error) => error instanceof WorkspaceResolutionError && error.code === "SESSION_NOT_FOUND",
  );
  await assert.rejects(
    () => resolveToolWorkspace(ctx, undefined),
    (error) => error instanceof WorkspaceResolutionError,
  );
});

test("DecisionService persists editorial fields and one recommended option", async () => {
  const { service } = createService();
  const decision = await service.create("ws-a", {
    title: "Editorial review",
    question: "Which path?",
    kind: "review",
    context: "A richer brief",
    options: [
      {
        label: "Recommended path",
        description: "Best tradeoff",
        impact: "Low migration risk",
        risk: "Needs dual-write",
        recommended: true,
      },
      { label: "Fast path", impact: "Fast", risk: "Costly rollback" },
    ],
    recommendation: "Take the recommended path",
    rationale: ["Lower rollback cost", "Reversible"],
    evidence: {
      verified: ["Existing data is dual-written"],
      assumptions: ["Traffic stays flat"],
      openQuestions: ["When can reads switch?"],
    },
    sources: [
      { label: "Migration note", url: "https://example.com/migration", detail: "Section 3" },
    ],
    priority: "P1",
  });
  assert.equal(decision.kind, "review");
  assert.equal(decision.recommendedOptionId, "option-1");
  assert.deepEqual(decision.rationale, ["Lower rollback cost", "Reversible"]);
  assert.deepEqual(decision.evidence, {
    verified: ["Existing data is dual-written"],
    assumptions: ["Traffic stays flat"],
    openQuestions: ["When can reads switch?"],
  });
  assert.equal(decision.sources[0].url, "https://example.com/migration");
  assert.equal(decision.options[0].impact, "Low migration risk");
  assert.equal(decision.options[1].risk, "Costly rollback");

  await assert.rejects(
    () =>
      service.create("ws-a", {
        title: "Two recommendations",
        question: "Which?",
        options: [
          { label: "A", recommended: true },
          { label: "B", recommended: true },
        ],
      }),
    (error) => error.code === "INVALID_ARGUMENT",
  );
});

test("DecisionService validates and responds to parameter decisions", async () => {
  const { service } = createService();
  const decision = await service.create(
    "ws-a",
    {
      title: "Set the threshold",
      question: "Which threshold should we use?",
      kind: "parameter",
      parameter: { min: 0, max: 100, step: 5, defaultValue: 20, unit: "%", label: "Threshold" },
      priority: "P1",
    },
    { sessionId: "session-a" },
  );
  assert.equal(decision.kind, "parameter");
  assert.deepEqual(decision.options, []);
  assert.equal(decision.parameter.defaultValue, 20);

  await assert.rejects(
    () => service.respond("ws-a", decision.id, { value: 103 }),
    (error) => error.code === "DECISION_VALUE_OUT_OF_RANGE",
  );
  await assert.rejects(
    () => service.respond("ws-a", decision.id, { value: 22 }),
    (error) => error.code === "DECISION_VALUE_STEP",
  );
  const decided = await service.respond("ws-a", decision.id, { value: 25 });
  assert.equal(decided.status, "decided");
  assert.deepEqual(decided.response, { value: 25, at: NOW });

  const corrected = await service.correct("ws-a", decision.id, {
    value: 30,
    reason: "Adjusted",
  });
  assert.equal(corrected.response.value, 30);
  assert.deepEqual(corrected.corrections[0], {
    previousValue: 25,
    value: 30,
    reason: "Adjusted",
    at: NOW,
    revision: 2,
  });

  const notification = notifyDecisionResult(
    { agents: { get: () => ({ followup() {} }) } },
    decided,
    "decided",
    () => NOW,
  );
  assert.equal(notification.status, "delivered");

  await assert.rejects(
    () =>
      service.create("ws-a", {
        title: "Bad parameter",
        question: "Which?",
        kind: "parameter",
        options: [{ label: "A" }, { label: "B" }],
        parameter: { min: 0, max: 10, step: 1, defaultValue: 5 },
      }),
    (error) => error.code === "INVALID_ARGUMENT",
  );
});

test("DecisionService pulls queued results only for the owning workspace/session", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input({ title: "Pull A" }), { sessionId: "session-a" });
  const b = await service.create("ws-a", input({ title: "Pull B" }), { sessionId: "session-b" });
  const c = await service.create("ws-b", input({ title: "Pull C" }), { sessionId: "session-a" });
  await service.respond("ws-a", a.id, { optionId: "option-1" });
  await service.respond("ws-a", b.id, { optionId: "option-1" });
  await service.respond("ws-b", c.id, { optionId: "option-1" });
  await service.recordDelivery("ws-a", a.id, { status: "queued", sessionId: "session-a" });
  await service.recordDelivery("ws-a", b.id, { status: "queued", sessionId: "session-b" });
  await service.recordDelivery("ws-b", c.id, { status: "queued", sessionId: "session-a" });

  const pulled = await service.pullQueuedDeliveries("ws-a", "session-a", 20);
  assert.deepEqual(
    pulled.map((decision) => decision.id),
    [a.id],
  );
  assert.equal(pulled[0].delivery.status, "delivered");
  assert.equal(pulled[0].delivery.pulledAt, NOW);
  assert.deepEqual(await service.pullQueuedDeliveries("ws-a", "session-a", 20), []);
  assert.equal(service.get("ws-a", b.id).delivery.status, "queued");
  assert.equal(service.get("ws-b", c.id).delivery.status, "queued");
});

test("owner route pushes to an idle Agent and queues a running Agent", async () => {
  const { service } = createService();
  const idle = await service.create("ws-a", input({ title: "Idle decision" }), {
    sessionId: "session-idle",
  });
  const busy = await service.create("ws-a", input({ title: "Busy decision" }), {
    sessionId: "session-busy",
  });
  const routes = new Map();
  const pushes = [];
  const ctx = {
    effect: (fn) => fn(),
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route);
        },
      },
    },
    workspaceRegistry: {
      get(id) {
        return id === "ws-a" ? { id, path: "synthetic/ws-a" } : undefined;
      },
    },
    agents: {
      get(id) {
        if (id === "session-idle") {
          return {
            status: "idle",
            followup(message) {
              pushes.push(message);
            },
          };
        }
        if (id === "session-busy") return { status: "running" };
        return undefined;
      },
    },
  };
  registerDecisionRoutes(ctx, Promise.resolve(service));
  const call = (url, init) => {
    const path = url.split("?")[0];
    return routes.get(path).fetch(new Request(`http://localhost${url}`, init));
  };
  const respond = (decisionId) =>
    call("/api/decision-inbox.respond", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId: "ws-a", decisionId, optionId: "option-1" }),
    });

  const idleResponse = await respond(idle.id);
  assert.equal(idleResponse.status, 200);
  assert.equal((await idleResponse.json()).decision.delivery.status, "delivered");
  assert.equal(pushes.length, 1);

  const busyResponse = await respond(busy.id);
  assert.equal(busyResponse.status, 200);
  assert.equal((await busyResponse.json()).decision.delivery.status, "queued");
  assert.equal(pushes.length, 1);
  assert.deepEqual(
    (await service.pullQueuedDeliveries("ws-a", "session-busy", 20)).map((decision) => decision.id),
    [busy.id],
  );
});

test("DecisionService records execution outcomes without changing the decision revision", async () => {
  const { service } = createService();
  const pending = await service.create("ws-a", input({ title: "Record outcome" }), {
    sessionId: "session-a",
  });
  await assert.rejects(
    () => service.recordOutcome("ws-a", pending.id, { status: "completed", summary: "too early" }),
    (error) => error.code === "DECISION_NOT_DECIDED",
  );
  const decided = await service.respond("ws-a", pending.id, { optionId: "option-1" });
  const withOutcome = await service.recordOutcome("ws-a", decided.id, {
    status: "completed",
    summary: "Implemented and verified",
    links: [{ label: "CI", url: "https://example.test/ci" }],
  });
  assert.equal(withOutcome.revision, decided.revision);
  assert.equal(withOutcome.outcomes.length, 1);
  assert.deepEqual(withOutcome.outcomes[0], {
    status: "completed",
    summary: "Implemented and verified",
    links: [{ label: "CI", url: "https://example.test/ci" }],
    at: NOW,
    decisionRevision: decided.revision,
  });
  const second = await service.recordOutcome("ws-a", decided.id, {
    status: "deviated",
    summary: "Rolled back due to dependency",
  });
  assert.equal(second.outcomes.length, 2);
  await assert.rejects(
    () => service.recordOutcome("ws-b", decided.id, { status: "completed", summary: "wrong" }),
    (error) => error.code === "DECISION_NOT_FOUND",
  );
  await assert.rejects(
    () =>
      service.recordOutcome("ws-a", decided.id, {
        status: "completed",
        summary: "bad link",
        links: [{ label: "bad", url: "not-a-url" }],
      }),
    (error) => error.code === "INVALID_ARGUMENT",
  );
});

test("DecisionService appends inquiries and pulls their delivery without changing revision", async () => {
  const { service } = createService();
  const decision = await service.create("ws-a", input({ title: "Inquire" }), {
    sessionId: "session-a",
  });
  const withInquiry = await service.addInquiry("ws-a", decision.id, {
    kind: "question",
    message: "What evidence supports option A?",
  });
  assert.equal(withInquiry.revision, decision.revision);
  assert.equal(withInquiry.inquiries.length, 1);
  assert.equal(withInquiry.inquiries[0].deliveryStatus, "queued");
  assert.equal(withInquiry.inquiries[0].kind, "question");

  const pulled = await service.pullQueuedDeliveries("ws-a", "session-a", 20);
  assert.equal(pulled.length, 1);
  assert.equal(pulled[0].inquiries[0].deliveryStatus, "delivered");
  assert.equal(pulled[0].inquiries[0].deliveredAt, NOW);
  assert.deepEqual(await service.pullQueuedDeliveries("ws-a", "session-a", 20), []);

  await assert.rejects(
    () => service.addInquiry("ws-b", decision.id, { kind: "question", message: "wrong" }),
    (error) => error.code === "DECISION_NOT_FOUND",
  );
  await service.withdraw("ws-a", decision.id, {});
  await assert.rejects(
    () => service.addInquiry("ws-a", decision.id, { kind: "question", message: "closed" }),
    (error) => error.code === "DECISION_NOT_OPEN",
  );
});

test("DecisionService reopens a decided Decision and preserves the previous response", async () => {
  const { service } = createService();
  const decision = await service.create("ws-a", input({ title: "Reopen" }), {
    sessionId: "session-a",
  });
  const decided = await service.respond("ws-a", decision.id, {
    optionId: "option-2",
    comment: "First pass",
  });
  await assert.rejects(
    () => service.reopen("ws-b", decided.id, {}),
    (error) => error.code === "DECISION_NOT_FOUND",
  );
  const reopened = await service.reopen("ws-a", decided.id, {
    reason: "New evidence",
    expectedRevision: 1,
  });
  assert.equal(reopened.status, "pending");
  assert.equal(reopened.revision, 2);
  assert.equal(reopened.response, undefined);
  assert.equal(reopened.reopenings.length, 1);
  assert.deepEqual(reopened.reopenings[0], {
    previousOptionId: "option-2",
    previousComment: "First pass",
    reason: "New evidence",
    at: NOW,
    revision: 2,
  });
  await assert.rejects(
    () => service.reopen("ws-a", reopened.id, {}),
    (error) => error.code === "DECISION_NOT_DECIDED",
  );
  const redecided = await service.respond("ws-a", reopened.id, { optionId: "option-1" });
  assert.equal(redecided.status, "decided");
  assert.equal(redecided.revision, 3);
});

test("DecisionService counts queued delivery/inquiry work for an idle nudge", async () => {
  const { service } = createService();
  const decision = await service.create("ws-a", input({ title: "Idle nudge" }), {
    sessionId: "session-a",
  });
  assert.equal(service.countQueuedDeliveries("session-a"), 0);
  await service.addInquiry("ws-a", decision.id, { kind: "question", message: "queued" });
  assert.equal(service.countQueuedDeliveries("session-a"), 1);
  await service.pullQueuedDeliveries("ws-a", "session-a", 20);
  assert.equal(service.countQueuedDeliveries("session-a"), 0);
  await service.respond("ws-a", decision.id, { optionId: "option-1" });
  await service.recordDelivery("ws-a", decision.id, {
    status: "queued",
    sessionId: "session-a",
  });
  assert.equal(service.countQueuedDeliveries("session-a"), 1);
  assert.equal(service.countQueuedDeliveries("session-other"), 0);
});

test("DecisionService links a decision tree and records repository state changes", async () => {
  const { service } = createService();
  const parent = await service.create("ws-a", input({ title: "Parent" }), {
    sessionId: "session-a",
  });
  const child = await service.create(
    "ws-a",
    input({
      title: "Child",
      parentDecisionId: parent.id,
      relations: [{ type: "depends_on", decisionId: parent.id }],
    }),
    { sessionId: "session-a" },
  );
  assert.equal(child.parentDecisionId, parent.id);
  assert.deepEqual(child.relations, [{ type: "depends_on", decisionId: parent.id }]);
  await assert.rejects(
    () => service.create("ws-a", input({ title: "Bad parent", parentDecisionId: "dec-missing" })),
    (error) => error.code === "INVALID_ARGUMENT",
  );
  await assert.rejects(
    () => service.recordStateChange("ws-a", child.id, { summary: "before deciding" }),
    (error) => error.code === "DECISION_NOT_DECIDED",
  );
  await service.respond("ws-a", child.id, { optionId: "option-1" });
  const withState = await service.recordStateChange("ws-a", child.id, {
    summary: "Implemented the child decision",
    commit: "a".repeat(40),
    files: [{ path: "plugins/decision-inbox/index.js", change: "modified" }],
  });
  assert.equal(withState.revision, 1);
  assert.equal(withState.stateChanges.length, 1);
  assert.deepEqual(withState.stateChanges[0].files, [
    { path: "plugins/decision-inbox/index.js", change: "modified" },
  ]);
  await assert.rejects(
    () =>
      service.recordStateChange("ws-a", child.id, {
        summary: "bad path",
        files: [{ path: "../outside", change: "modified" }],
      }),
    (error) => error.code === "INVALID_ARGUMENT",
  );
  await assert.rejects(
    () => service.create("ws-b", input({ title: "Cross parent", parentDecisionId: parent.id })),
    (error) => error.code === "INVALID_ARGUMENT",
  );
});

test("D8-A path conformance rejects UNC, rooted and drive-relative paths", async () => {
  const { service } = createService();
  const decision = await service.create("ws-a", input({ title: "Path contract" }), {
    sessionId: "session-a",
  });
  await service.respond("ws-a", decision.id, { optionId: "option-1" });
  const invalidPaths = [
    win32.sep.repeat(2) + ["example.test", "share", "file.md"].join(win32.sep),
    String.raw`\rooted\file.md`,
    String.raw`C:relative\file.md`,
    win32.join("C:" + win32.sep, "absolute", "file.md"),
    String.raw`../escape.md`,
  ];
  const schemaBase = { id: "st-test", at: NOW, summary: "path test", decisionRevision: 1 };
  for (const path of invalidPaths) {
    assert.equal(isRepositoryRelativePath(path), false, path);
    await assert.rejects(
      () =>
        service.recordStateChange("ws-a", decision.id, {
          summary: "invalid path",
          files: [{ path, change: "modified" }],
        }),
      (error) => error.code === "INVALID_ARGUMENT",
      path,
    );
    assert.equal(
      decisionStateChangeSchema.safeParse({
        ...schemaBase,
        files: [{ path, change: "modified" }],
      }).success,
      false,
      path,
    );
  }
  const validPaths = [String.raw`docs\qa\file.md`, "docs/qa/file.md"];
  for (const path of validPaths) {
    assert.equal(isRepositoryRelativePath(path), true, path);
    assert.equal(
      decisionStateChangeSchema.safeParse({
        ...schemaBase,
        files: [{ path, change: "modified" }],
      }).success,
      true,
      path,
    );
  }
  const recorded = await service.recordStateChange("ws-a", decision.id, {
    summary: "valid path",
    files: [{ path: validPaths[0], change: "modified" }],
  });
  assert.equal(recorded.stateChanges[0].files[0].path, validPaths[0]);
});

test("DecisionService scopes list by source session only when requested", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input({ title: "Session A" }), {
    sessionId: "session-a",
  });
  const b = await service.create("ws-a", input({ title: "Session B" }), {
    sessionId: "session-b",
  });
  const noSource = await service.create("ws-a", input({ title: "No source" }));
  assert.deepEqual(
    service
      .list("ws-a")
      .map((decision) => decision.id)
      .sort(),
    [a.id, b.id, noSource.id].sort(),
  );
  assert.deepEqual(
    service.list("ws-a", { sourceSessionId: "session-a" }).map((decision) => decision.id),
    [a.id],
  );
  assert.deepEqual(
    service.list("ws-a", { sourceSessionId: "session-b" }).map((decision) => decision.id),
    [b.id],
  );
  assert.deepEqual(service.list("ws-a", { sourceSessionId: "session-other" }), []);
  assert.throws(
    () => service.list("ws-a", { sourceSessionId: " " }),
    (error) => error.code === "INVALID_ARGUMENT",
  );
});

test("DecisionService search and filters stay inside one workspace", async () => {
  const { service } = createService();
  const migration = await service.create("ws-a", input());
  const unrelated = await service.create(
    "ws-a",
    input({
      title: "Unrelated",
      question: "Nothing to see here",
      context: "unrelated",
      options: [{ label: "Alpha" }, { label: "Beta" }],
      recommendation: "Alpha",
      priority: "P0",
    }),
  );
  const otherWorkspace = await service.create(
    "ws-b",
    input({ title: "Migration in another workspace", priority: "P3" }),
  );

  assert.deepEqual(
    service.list("ws-a", { search: "MIGRATION" }).map((decision) => decision.id),
    [migration.id],
  );
  assert.deepEqual(
    service.list("ws-a", { search: "two steps" }).map((decision) => decision.id),
    [migration.id],
  );
  assert.deepEqual(
    service.list("ws-a", { priority: "P0" }).map((decision) => decision.id),
    [unrelated.id],
  );
  assert.deepEqual(
    service
      .list("ws-a", { blocking: true })
      .map((decision) => decision.id)
      .sort(),
    [migration.id, unrelated.id].sort(),
  );
  assert.deepEqual(
    service.list("ws-a", { status: "pending", search: "migration" }).map((decision) => decision.id),
    [migration.id],
  );
  assert.deepEqual(
    service.list("ws-b", { search: "migration" }).map((decision) => decision.id),
    [otherWorkspace.id],
  );
  assert.throws(
    () => service.list("ws-a", { priority: "P9" }),
    (error) => error.code === "INVALID_ARGUMENT",
  );
  assert.throws(
    () => service.list("ws-a", { blocking: "true" }),
    (error) => error.code === "INVALID_ARGUMENT",
  );
  assert.throws(
    () => service.list("ws-a", { search: 42 }),
    (error) => error.code === "INVALID_ARGUMENT",
  );
});

test("DecisionService lists only offline deliveries for the source session", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input({ title: "Offline A" }), { sessionId: "session-a" });
  const b = await service.create("ws-b", input({ title: "Offline B" }), { sessionId: "session-b" });
  await service.respond("ws-a", a.id, { optionId: "option-1" });
  await service.respond("ws-b", b.id, { optionId: "option-2" });
  await service.recordDelivery("ws-a", a.id, { status: "offline", sessionId: "session-a" });
  await service.recordDelivery("ws-b", b.id, { status: "delivered", sessionId: "session-b" });
  assert.deepEqual(
    service.listOfflineDeliveries("session-a").map((decision) => decision.id),
    [a.id],
  );
  assert.deepEqual(service.listOfflineDeliveries("session-b"), []);
});

test("offline recovery sends one batched followup and marks deliveries", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input({ title: "Offline A" }), { sessionId: "session-a" });
  const b = await service.create("ws-a", input({ title: "Offline B" }), { sessionId: "session-a" });
  await service.respond("ws-a", a.id, { optionId: "option-1" });
  await service.respond("ws-a", b.id, { optionId: "option-2" });
  await service.recordDelivery("ws-a", a.id, { status: "offline", sessionId: "session-a" });
  await service.recordDelivery("ws-a", b.id, { status: "offline", sessionId: "session-a" });
  const captured = [];
  const agent = {
    id: "session-a",
    followup(message) {
      captured.push(message);
    },
  };
  const result = await recoverOfflineDeliveries(Promise.resolve(service), agent);
  assert.equal(result.count, 2);
  assert.equal(result.delivered, 2);
  assert.equal(captured.length, 1);
  assert.match(captured[0].content[0].text, /离线期间有 2 条/);
  assert.match(captured[0].content[0].text, /Offline A/);
  assert.match(captured[0].content[0].text, /Offline B/);
  assert.deepEqual(service.listOfflineDeliveries("session-a"), []);
  assert.equal(service.get("ws-a", a.id).delivery.status, "delivered");
  assert.equal(service.get("ws-a", b.id).delivery.status, "delivered");
});

test("offline recovery records a failed followup without retrying", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input(), { sessionId: "session-a" });
  await service.respond("ws-a", a.id, { optionId: "option-1" });
  await service.recordDelivery("ws-a", a.id, { status: "offline", sessionId: "session-a" });
  const agent = {
    id: "session-a",
    followup() {
      throw new Error("agent closed");
    },
  };
  const result = await recoverOfflineDeliveries(Promise.resolve(service), agent);
  assert.equal(result.count, 1);
  assert.equal(result.failed, 1);
  assert.equal(service.get("ws-a", a.id).delivery.status, "failed");
  assert.deepEqual(service.listOfflineDeliveries("session-a"), []);
});

test("Drop-in recovery with no offline results does not call followup", async () => {
  const { service } = createService();
  let called = false;
  const result = await recoverOfflineDeliveries(Promise.resolve(service), {
    id: "session-a",
    followup() {
      called = true;
    },
  });
  assert.deepEqual(result, { count: 0, delivered: 0, failed: 0 });
  assert.equal(called, false);
});

test("DecisionService archives terminal decisions and hides them by default", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input());
  await assert.rejects(
    () => service.setArchived("ws-a", a.id, true),
    (error) => error.code === "DECISION_STILL_PENDING" && error.status === 409,
  );
  const decided = await service.respond("ws-a", a.id, { optionId: "option-1" });
  const archived = await service.setArchived("ws-a", a.id, true);
  assert.equal(archived.status, "decided");
  assert.equal(archived.revision, decided.revision);
  assert.equal(archived.archivedBy, "owner");
  assert.equal(archived.archivedAt, NOW);
  assert.deepEqual(service.list("ws-a"), []);
  assert.equal(service.list("ws-a", { includeArchived: true }).length, 1);
  const idempotent = await service.setArchived("ws-a", a.id, true);
  assert.equal(idempotent.archivedAt, NOW);
  const restored = await service.setArchived("ws-a", a.id, false);
  assert.equal(restored.archivedAt, undefined);
  assert.equal(service.list("ws-a").length, 1);
  await assert.rejects(
    () => service.setArchived("ws-b", a.id, true),
    (error) => error.code === "DECISION_NOT_FOUND",
  );
  await assert.rejects(
    () => service.setArchived("ws-a", a.id, "true"),
    (error) => error.code === "INVALID_ARGUMENT",
  );
});

test("DecisionService withdraws only pending decisions and records the audit", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input());

  await assert.rejects(
    () => service.withdraw("ws-b", a.id, { reason: "other workspace" }),
    (error) => error.code === "DECISION_NOT_FOUND" && error.status === 404,
  );
  await assert.rejects(
    () => service.withdraw("ws-a", a.id, { expectedRevision: 4 }),
    (error) => error.code === "DECISION_REVISION_CONFLICT",
  );
  const withdrawn = await service.withdraw("ws-a", a.id, {
    reason: "Stale request",
    expectedRevision: 0,
  });
  assert.equal(withdrawn.status, "withdrawn");
  assert.equal(withdrawn.revision, 1);
  assert.deepEqual(withdrawn.withdrawal, { reason: "Stale request", at: NOW });
  assert.equal(withdrawn.response, undefined);
  await assert.rejects(
    () => service.withdraw("ws-a", a.id, {}),
    (error) => error.code === "DECISION_NOT_PENDING" && error.status === 409,
  );
});

test("notifyDecisionResult delivers a user followup to the source Agent", async () => {
  const { service } = createService();
  const decision = await service.create("ws-a", input(), { sessionId: "session-a" });
  const decided = await service.respond("ws-a", decision.id, {
    optionId: "option-1",
    comment: "Go",
  });
  const captured = [];
  const ctx = {
    agents: {
      get(id) {
        return id === "session-a"
          ? {
              followup(message) {
                captured.push(message);
              },
            }
          : undefined;
      },
    },
  };
  const result = notifyDecisionResult(ctx, decided, "decided", () => NOW);
  assert.equal(result.status, "delivered");
  assert.equal(result.sessionId, "session-a");
  assert.equal(captured.length, 1);
  assert.equal(captured[0].role, "user");
  assert.deepEqual(captured[0].source, { kind: "user" });
  assert.match(captured[0].content[0].text, /用户已作出决定/);
  assert.match(captured[0].content[0].text, /Two steps/);
  assert.match(captured[0].content[0].text, /Go/);

  assert.equal(
    notifyDecisionResult({ agents: { get: () => undefined } }, decided, "decided").status,
    "offline",
  );
  const failed = notifyDecisionResult(
    {
      agents: {
        get: () => ({
          followup() {
            throw new Error("agent closed");
          },
        }),
      },
    },
    decided,
    "decided",
  );
  assert.equal(failed.status, "failed");
  assert.match(failed.error, /agent closed/);
});

test("DecisionService corrects a decided response and keeps correction history", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input());
  const decided = await service.respond("ws-a", a.id, { optionId: "option-1" });

  await assert.rejects(
    () => service.correct("ws-b", a.id, { optionId: "option-2" }),
    (error) => error.code === "DECISION_NOT_FOUND",
  );
  const corrected = await service.correct("ws-a", a.id, {
    optionId: "option-2",
    reason: "Changed my mind",
    expectedRevision: decided.revision,
  });
  assert.equal(corrected.status, "decided");
  assert.equal(corrected.response.optionId, "option-2");
  assert.equal(corrected.revision, 2);
  assert.equal(corrected.corrections.length, 1);
  assert.deepEqual(corrected.corrections[0], {
    previousOptionId: "option-1",
    optionId: "option-2",
    reason: "Changed my mind",
    at: NOW,
    revision: 2,
  });
  await assert.rejects(
    () => service.correct("ws-a", a.id, { optionId: "option-2" }),
    (error) => error.code === "DECISION_OPTION_UNCHANGED",
  );
  const pending = await service.create("ws-a", input({ title: "Pending" }));
  await assert.rejects(
    () => service.correct("ws-a", pending.id, { optionId: "option-2" }),
    (error) => error.code === "DECISION_NOT_DECIDED" && error.status === 409,
  );
});

test("notifyDecisionResult delivers a correction with old and new labels", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input(), { sessionId: "session-a" });
  await service.respond("ws-a", a.id, { optionId: "option-1" });
  const corrected = await service.correct("ws-a", a.id, {
    optionId: "option-2",
    reason: "Changed my mind",
  });
  const captured = [];
  const result = notifyDecisionResult(
    {
      agents: {
        get: () => ({
          followup(message) {
            captured.push(message);
          },
        }),
      },
    },
    corrected,
    "corrected",
    () => NOW,
  );
  assert.equal(result.status, "delivered");
  assert.match(captured[0].content[0].text, /用户更正了已作出的决定/);
  assert.match(captured[0].content[0].text, /原选择：Two steps/);
  assert.match(captured[0].content[0].text, /新选择：One step/);
  assert.match(captured[0].content[0].text, /Changed my mind/);
});

test("DecisionService records delivery without changing the user's decision", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input(), { sessionId: "session-a" });
  const decided = await service.respond("ws-a", a.id, { optionId: "option-1" });
  const delivered = await service.recordDelivery("ws-a", a.id, {
    status: "offline",
    sessionId: "session-a",
  });
  assert.equal(delivered.status, "decided");
  assert.equal(delivered.response.optionId, "option-1");
  assert.equal(delivered.delivery.status, "offline");
  assert.equal(delivered.delivery.sessionId, "session-a");
  assert.equal(delivered.revision, decided.revision);
});

test("compileDecisionCard emits one surface with bound respond actions", async () => {
  const { service } = createService();
  const decision = await service.create("ws-a", input());
  const messages = compileDecisionCard(decision);
  assert.equal(messages.length, 1);
  const surface = messages[0].createSurface;
  assert.equal(surface.surfaceId, `decision-${decision.id}`);
  const components = surface.components;
  const button = components.find((component) => component.id === "button0");
  assert.equal(button.component, "Button");
  assert.equal(button.action.event.name, "decision.respond");
  assert.deepEqual(button.action.event.context, {
    decisionId: decision.id,
    optionId: "option-1",
  });
  assert.ok(
    components.some(
      (component) => component.id === "question" && component.text === decision.question,
    ),
  );
});

test("owner routes resolve workspace ids and keep list/get/respond workspace-scoped", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input(), { sessionId: "session-a" });
  const routes = new Map();
  const ctx = {
    effect: (fn) => fn(),
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route);
        },
      },
    },
    workspaceRegistry: {
      get(id) {
        return id === "ws-a" || id === "ws-b" ? { id, path: `synthetic/${id}` } : undefined;
      },
    },
  };
  registerDecisionRoutes(ctx, Promise.resolve(service));

  const call = (url, init) => {
    const path = url.split("?")[0];
    return routes.get(path).fetch(new Request(`http://localhost${url}`, init));
  };

  const aList = await call("/api/decision-inbox.list?workspaceId=ws-a");
  assert.equal(aList.status, 200);
  assert.equal((await aList.json()).decisions.length, 1);

  const bList = await call("/api/decision-inbox.list?workspaceId=ws-b");
  assert.equal(bList.status, 200);
  assert.deepEqual((await bList.json()).decisions, []);

  const filteredList = await call(
    "/api/decision-inbox.list?workspaceId=ws-a&q=split&priority=P1&blocking=true",
  );
  assert.equal(filteredList.status, 200);
  assert.equal((await filteredList.json()).decisions.length, 1);

  const badBlocking = await call("/api/decision-inbox.list?workspaceId=ws-a&blocking=yes");
  assert.equal(badBlocking.status, 400);

  const bGet = await call(`/api/decision-inbox.get?workspaceId=ws-b&decisionId=${a.id}`);
  assert.equal(bGet.status, 404);
  assert.equal((await bGet.json()).error.code, "DECISION_NOT_FOUND");

  const aCard = await call(`/api/decision-inbox.card?workspaceId=ws-a&decisionId=${a.id}`);
  assert.equal(aCard.status, 200);
  const card = await aCard.json();
  assert.equal(card.messages.length, 1);
  assert.equal(card.messages[0].createSurface.surfaceId, `decision-${a.id}`);
  const bCard = await call(`/api/decision-inbox.card?workspaceId=ws-b&decisionId=${a.id}`);
  assert.equal(bCard.status, 404);

  const bRespond = await call("/api/decision-inbox.respond", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId: "ws-b", decisionId: a.id, optionId: "option-1" }),
  });
  assert.equal(bRespond.status, 404);

  const aRespond = await call("/api/decision-inbox.respond", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId: "ws-a", decisionId: a.id, optionId: "option-1" }),
  });
  assert.equal(aRespond.status, 200);
  const responded = await aRespond.json();
  assert.equal(responded.decision.status, "decided");
  assert.equal(responded.decision.delivery.status, "queued");
  assert.equal(responded.deliveryPersisted, true);

  const corrected = await call("/api/decision-inbox.correct", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      workspaceId: "ws-a",
      decisionId: a.id,
      optionId: "option-2",
      reason: "Changed",
      expectedRevision: responded.decision.revision,
    }),
  });
  assert.equal(corrected.status, 200);
  const correctionPayload = await corrected.json();
  assert.equal(correctionPayload.decision.status, "decided");
  assert.equal(correctionPayload.decision.response.optionId, "option-2");
  assert.equal(correctionPayload.decision.corrections.length, 1);
  assert.equal(correctionPayload.decision.delivery.status, "queued");

  const archived = await call("/api/decision-inbox.archive", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId: "ws-a", decisionId: a.id, archived: true }),
  });
  assert.equal(archived.status, 200);
  assert.equal((await archived.json()).decision.archivedBy, "owner");
  const activeList = await call("/api/decision-inbox.list?workspaceId=ws-a");
  assert.equal((await activeList.json()).decisions.length, 0);
  const archivedList = await call("/api/decision-inbox.list?workspaceId=ws-a&includeArchived=true");
  assert.equal((await archivedList.json()).decisions.length, 1);

  const b = await service.create("ws-a", input({ title: "Withdraw me" }), {
    sessionId: "session-a",
  });
  const bWithdraw = await call("/api/decision-inbox.withdraw", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId: "ws-a", decisionId: b.id, reason: "Stale" }),
  });
  assert.equal(bWithdraw.status, 200);
  const withdrawn = await bWithdraw.json();
  assert.equal(withdrawn.decision.status, "withdrawn");
  assert.equal(withdrawn.decision.delivery.status, "queued");
  assert.equal(withdrawn.decision.withdrawal.reason, "Stale");

  const bWithdrawAgain = await call("/api/decision-inbox.withdraw", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId: "ws-a", decisionId: b.id }),
  });
  assert.equal(bWithdrawAgain.status, 409);

  const bWithdrawCross = await call("/api/decision-inbox.withdraw", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId: "ws-b", decisionId: b.id }),
  });
  assert.equal(bWithdrawCross.status, 404);

  assert.equal(resolveRouteWorkspace(ctx, "ws-a").id, "ws-a");
  assert.throws(() => resolveRouteWorkspace(ctx, "ws-unknown"), /not found/i);
});

test("owner list validates sourceSessionId membership and filters before returning", async () => {
  const { service } = createService();
  const a = await service.create("ws-a", input({ title: "A session card" }), {
    sessionId: "session-a",
  });
  await service.create("ws-a", input({ title: "B session card" }), {
    sessionId: "session-b",
  });
  const routes = new Map();
  const ctx = {
    effect: (fn) => fn(),
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route);
        },
      },
    },
    workspaceRegistry: {
      get(id) {
        if (id === "ws-a") {
          return { id, path: "synthetic/ws-a", sessionIds: ["session-a"] };
        }
        return undefined;
      },
    },
  };
  registerDecisionRoutes(ctx, Promise.resolve(service));
  const call = (url) => {
    const path = url.split("?")[0];
    return routes.get(path).fetch(new Request(`http://localhost${url}`));
  };

  const workspaceWide = await call("/api/decision-inbox.list?workspaceId=ws-a");
  assert.equal(workspaceWide.status, 200);
  assert.equal((await workspaceWide.json()).decisions.length, 2);

  const ok = await call("/api/decision-inbox.list?workspaceId=ws-a&sourceSessionId=session-a");
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.deepEqual(
    body.decisions.map((decision) => decision.id),
    [a.id],
  );

  const foreignSession = await call(
    "/api/decision-inbox.list?workspaceId=ws-a&sourceSessionId=session-b",
  );
  assert.equal(foreignSession.status, 400);
  assert.equal((await foreignSession.json()).error.code, "INVALID_ARGUMENT");

  const emptySession = await call("/api/decision-inbox.list?workspaceId=ws-a&sourceSessionId=");
  assert.equal(emptySession.status, 400);
  assert.equal((await emptySession.json()).error.code, "INVALID_ARGUMENT");
});
