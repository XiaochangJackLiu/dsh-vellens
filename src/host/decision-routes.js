/**
 * D1-A owner-only exact Fetch routes.
 *
 * `connection.fetch.register` places these behind the Connection owner gate.
 * The workspace id is still resolved against the durable registry and every
 * service call is scoped to it; owner authentication alone is not isolation.
 */
import { DecisionError } from "./decision-service.js";
import { compileDecisionCard } from "./decision-a2ui.js";
import { notifyDecisionResult, notifyDecisionInquiry } from "./decision-notify.js";
import { WorkspaceResolutionError, resolveRouteWorkspace } from "./workspace.js";

const HEADERS = { "Cache-Control": "no-store" };

/**
 * @param {number} status
 * @param {unknown} body
 * @returns {Response}
 */
function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...HEADERS, "Content-Type": "application/json; charset=utf-8" },
  });
}

/** @returns {Response} */
function head() {
  return new Response(null, { status: 200, headers: HEADERS });
}

/**
 * @param {unknown} error
 * @returns {Response}
 */
function failure(error) {
  if (error instanceof DecisionError) {
    return json(error.status, { ok: false, error: { code: error.code, message: error.message } });
  }
  if (error instanceof WorkspaceResolutionError) {
    const status = error.code === "INVALID_ARGUMENT" ? 400 : error.status;
    return json(status, { ok: false, error: { code: error.code, message: error.message } });
  }
  console.error("[decision-inbox] owner route failed", error);
  return json(500, {
    ok: false,
    error: { code: "INTERNAL_ERROR", message: "Decision operation failed" },
  });
}

/**
 * @param {Request} request
 * @returns {URLSearchParams}
 */
function queryOf(request) {
  return new URL(request.url).searchParams;
}

/**
 * @param {Request} request
 * @returns {Promise<object>}
 */
async function bodyOf(request) {
  try {
    const value = await request.json();
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      throw new DecisionError("INVALID_BODY", "Request body must be a JSON object");
    }
    return value;
  } catch (error) {
    if (error instanceof DecisionError) throw error;
    throw new DecisionError("INVALID_BODY", "Request body must be valid JSON");
  }
}

/**
 * @param {string | null} value
 * @param {string} field
 * @returns {string}
 */
function requiredQuery(value, field) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new DecisionError("INVALID_ARGUMENT", `${field} is required`);
  }
  return value.trim();
}

/**
 * The owner list may narrow to one session, but only when that session is
 * actually attached to the requested workspace. The absent parameter keeps the
 * existing workspace-wide owner contract.
 * @param {object} ctx
 * @param {string} workspaceId
 * @param {string | null} value
 * @returns {string | undefined}
 */
function optionalSourceSession(ctx, workspaceId, value) {
  if (value === null) return undefined;
  if (typeof value !== "string" || value.trim() === "") {
    throw new DecisionError("INVALID_ARGUMENT", "sourceSessionId must not be empty");
  }
  const sessionId = value.trim();
  const workspace = ctx.workspaceRegistry.get(workspaceId);
  if (
    workspace === undefined ||
    !Array.isArray(workspace.sessionIds) ||
    !workspace.sessionIds.includes(sessionId)
  ) {
    throw new DecisionError(
      "INVALID_ARGUMENT",
      "sourceSessionId is not attached to this workspace",
    );
  }
  return sessionId;
}

/**
 * Deliver when the source Agent is idle; otherwise queue for an explicit Pull.
 * The idle push is a user follow-up after the Agent already reached quiescence;
 * a running Agent is never interrupted and must call `decision_pull` itself.
 * @param {object} ctx
 * @param {import("./decision-service.js").DecisionService} service
 * @param {object} decision
 * @param {"decided"|"corrected"|"withdrawn"|"reopened"} kind
 * @returns {Promise<{ decision: object, delivery: object, deliveryPersisted: boolean }>}
 */
async function queueDelivery(ctx, service, decision, kind) {
  const sessionId = decision.source?.sessionId;
  if (typeof sessionId !== "string" || sessionId === "") {
    const delivery = { status: "offline", error: "Decision has no source session" };
    try {
      const stored = await service.recordDelivery(decision.workspaceId, decision.id, delivery);
      return { decision: stored, delivery, deliveryPersisted: true };
    } catch (error) {
      console.error("[decision-inbox] could not persist delivery", error);
      return { decision, delivery, deliveryPersisted: false };
    }
  }

  const agent = ctx.agents?.get(sessionId);
  let delivery;
  if (agent?.status === "idle") {
    const pushed = notifyDecisionResult(ctx, decision, kind);
    if (pushed.status === "delivered") {
      delivery = { status: "delivered", sessionId };
    } else {
      delivery = {
        status: "queued",
        sessionId,
        ...(pushed.error === undefined ? {} : { error: pushed.error }),
      };
    }
  } else {
    // running or offline: the Agent consumes this on its own safe boundary.
    delivery = { status: "queued", sessionId };
  }

  try {
    const stored = await service.recordDelivery(decision.workspaceId, decision.id, delivery);
    return { decision: stored, delivery, deliveryPersisted: true };
  } catch (error) {
    console.error("[decision-inbox] could not persist async delivery", error);
    return { decision, delivery, deliveryPersisted: false };
  }
}

/**
 * @param {object} ctx
 * @param {Promise<import("./decision-service.js").DecisionService>} serviceReady
 */
export function registerDecisionRoutes(ctx, serviceReady) {
  const register = (path, methods, fetch) => {
    ctx.effect(() =>
      ctx.connection.fetch.register({
        path,
        methods,
        requestBody: "buffered",
        fetch: async (request) => {
          try {
            return await fetch(request);
          } catch (error) {
            return failure(error);
          }
        },
      }),
    );
  };

  register("/api/decision-inbox.list", ["GET", "HEAD"], async (request) => {
    if (request.method === "HEAD") return head();
    const query = queryOf(request);
    const workspace = resolveRouteWorkspace(ctx, query.get("workspaceId"));
    const status = query.get("status") ?? undefined;
    const priority = query.get("priority") ?? undefined;
    const blockingRaw = query.get("blocking");
    let blocking;
    if (blockingRaw !== null) {
      if (blockingRaw !== "true" && blockingRaw !== "false") {
        throw new DecisionError("INVALID_ARGUMENT", "blocking must be true or false");
      }
      blocking = blockingRaw === "true";
    }
    const search = query.get("q") ?? query.get("search") ?? undefined;
    const sourceSessionId = optionalSourceSession(ctx, workspace.id, query.get("sourceSessionId"));
    const includeArchivedRaw = query.get("includeArchived");
    let includeArchived;
    if (includeArchivedRaw !== null) {
      if (includeArchivedRaw !== "true" && includeArchivedRaw !== "false") {
        throw new DecisionError("INVALID_ARGUMENT", "includeArchived must be true or false");
      }
      includeArchived = includeArchivedRaw === "true";
    }
    const service = await serviceReady;
    const decisions = service.list(workspace.id, {
      status,
      priority,
      blocking,
      search,
      includeArchived,
      ...(sourceSessionId === undefined ? {} : { sourceSessionId }),
    });
    return json(200, { ok: true, workspaceId: workspace.id, decisions });
  });

  register("/api/decision-inbox.get", ["GET", "HEAD"], async (request) => {
    if (request.method === "HEAD") return head();
    const query = queryOf(request);
    const workspace = resolveRouteWorkspace(ctx, query.get("workspaceId"));
    const decisionId = requiredQuery(query.get("decisionId"), "decisionId");
    const service = await serviceReady;
    const decision = service.get(workspace.id, decisionId);
    if (decision === undefined) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    return json(200, { ok: true, workspaceId: workspace.id, decision });
  });

  register("/api/decision-inbox.card", ["GET", "HEAD"], async (request) => {
    if (request.method === "HEAD") return head();
    const query = queryOf(request);
    const workspace = resolveRouteWorkspace(ctx, query.get("workspaceId"));
    const decisionId = requiredQuery(query.get("decisionId"), "decisionId");
    const service = await serviceReady;
    const decision = service.get(workspace.id, decisionId);
    if (decision === undefined) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    const messages = compileDecisionCard(decision);
    return json(200, { ok: true, workspaceId: workspace.id, decision, messages });
  });

  register("/api/decision-inbox.inquire", ["POST"], async (request) => {
    const body = await bodyOf(request);
    const workspace = resolveRouteWorkspace(ctx, body.workspaceId);
    const decisionId = requiredQuery(body.decisionId, "decisionId");
    const service = await serviceReady;
    const withInquiry = await service.addInquiry(workspace.id, decisionId, {
      kind: body.kind,
      message: body.message,
    });
    const inquiry = withInquiry.inquiries?.at(-1);
    if (inquiry === undefined) {
      throw new DecisionError("INVALID_ARGUMENT", "Inquiry was not appended");
    }
    let decision = withInquiry;
    let delivery = "queued";
    const sessionId = withInquiry.source?.sessionId;
    if (typeof sessionId === "string" && sessionId !== "") {
      const agent = ctx.agents?.get(sessionId);
      if (agent?.status === "idle") {
        const pushed = notifyDecisionInquiry(ctx, withInquiry, inquiry);
        if (pushed.status === "delivered") {
          decision = await service.markInquiryDelivered(
            workspace.id,
            withInquiry.id,
            inquiry.id,
            pushed.at,
          );
          delivery = "delivered";
        }
      }
    }
    return json(200, {
      ok: true,
      workspaceId: workspace.id,
      decision,
      inquiryId: inquiry.id,
      delivery,
    });
  });

  register("/api/decision-inbox.reopen", ["POST"], async (request) => {
    const body = await bodyOf(request);
    const workspace = resolveRouteWorkspace(ctx, body.workspaceId);
    const decisionId = requiredQuery(body.decisionId, "decisionId");
    const service = await serviceReady;
    const reopened = await service.reopen(workspace.id, decisionId, {
      ...(body.reason === undefined ? {} : { reason: body.reason }),
      ...(body.expectedRevision === undefined ? {} : { expectedRevision: body.expectedRevision }),
    });
    const queued = await queueDelivery(ctx, service, reopened, "reopened");
    return json(200, {
      ok: true,
      workspaceId: workspace.id,
      decision: queued.decision,
      delivery: queued.delivery,
      deliveryPersisted: queued.deliveryPersisted,
    });
  });

  register("/api/decision-inbox.respond", ["POST"], async (request) => {
    const body = await bodyOf(request);
    const workspace = resolveRouteWorkspace(ctx, body.workspaceId);
    const decisionId = requiredQuery(body.decisionId, "decisionId");
    const service = await serviceReady;
    const decided = await service.respond(workspace.id, decisionId, {
      optionId: body.optionId,
      ...(body.value === undefined ? {} : { value: body.value }),
      ...(body.comment === undefined ? {} : { comment: body.comment }),
      ...(body.expectedRevision === undefined ? {} : { expectedRevision: body.expectedRevision }),
    });
    const queued = await queueDelivery(ctx, service, decided, "decided");
    return json(200, {
      ok: true,
      workspaceId: workspace.id,
      decision: queued.decision,
      delivery: queued.delivery,
      deliveryPersisted: queued.deliveryPersisted,
    });
  });

  register("/api/decision-inbox.withdraw", ["POST"], async (request) => {
    const body = await bodyOf(request);
    const workspace = resolveRouteWorkspace(ctx, body.workspaceId);
    const decisionId = requiredQuery(body.decisionId, "decisionId");
    const service = await serviceReady;
    const withdrawn = await service.withdraw(workspace.id, decisionId, {
      ...(body.reason === undefined ? {} : { reason: body.reason }),
      ...(body.expectedRevision === undefined ? {} : { expectedRevision: body.expectedRevision }),
    });
    const queued = await queueDelivery(ctx, service, withdrawn, "withdrawn");
    return json(200, {
      ok: true,
      workspaceId: workspace.id,
      decision: queued.decision,
      delivery: queued.delivery,
      deliveryPersisted: queued.deliveryPersisted,
    });
  });

  register("/api/decision-inbox.correct", ["POST"], async (request) => {
    const body = await bodyOf(request);
    const workspace = resolveRouteWorkspace(ctx, body.workspaceId);
    const decisionId = requiredQuery(body.decisionId, "decisionId");
    const service = await serviceReady;
    const corrected = await service.correct(workspace.id, decisionId, {
      optionId: body.optionId,
      ...(body.value === undefined ? {} : { value: body.value }),
      ...(body.reason === undefined ? {} : { reason: body.reason }),
      ...(body.expectedRevision === undefined ? {} : { expectedRevision: body.expectedRevision }),
    });
    const queued = await queueDelivery(ctx, service, corrected, "corrected");
    return json(200, {
      ok: true,
      workspaceId: workspace.id,
      decision: queued.decision,
      delivery: queued.delivery,
      deliveryPersisted: queued.deliveryPersisted,
    });
  });

  register("/api/decision-inbox.archive", ["POST"], async (request) => {
    const body = await bodyOf(request);
    const workspace = resolveRouteWorkspace(ctx, body.workspaceId);
    const decisionId = requiredQuery(body.decisionId, "decisionId");
    const service = await serviceReady;
    const decision = await service.setArchived(workspace.id, decisionId, body.archived);
    return json(200, { ok: true, workspaceId: workspace.id, decision });
  });
}
