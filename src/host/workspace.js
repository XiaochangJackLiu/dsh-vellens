/**
 * D1-A workspace resolution.
 *
 * Agent tools never accept a workspace id: the workspace is the one that owns
 * the calling session. Owner routes receive the workspace id from the Client and
 * must still resolve it against the durable registry before touching records.
 */

export class WorkspaceResolutionError extends Error {
  /**
   * @param {string} message
   * @param {string} [code]
   */
  constructor(message, code = "WORKSPACE_NOT_FOUND") {
    super(message);
    this.name = "WorkspaceResolutionError";
    this.code = code;
    this.status = 404;
  }
}

/**
 * Resolve the workspace of the session that invoked a tool.
 * @param {object} ctx - Host context with sessions and workspaceRegistry.
 * @param {{ id?: string } | undefined} agent - calling agent
 * @returns {Promise<{ id: string, path: string }>}
 */
export async function resolveToolWorkspace(ctx, agent) {
  const sessionId = agent?.id;
  if (typeof sessionId !== "string" || sessionId === "") {
    throw new WorkspaceResolutionError("The calling session is unavailable", "SESSION_NOT_FOUND");
  }
  const session = ctx.sessions.get(sessionId);
  if (session === undefined) {
    throw new WorkspaceResolutionError("The calling session is not live", "SESSION_NOT_FOUND");
  }
  const workspaces = ctx.workspaceRegistry.list();
  const bySession = workspaces.find(
    (workspace) => Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(session.id),
  );
  if (bySession !== undefined) {
    return { id: bySession.id, path: bySession.path };
  }
  const cwd = session.header?.cwd;
  if (typeof cwd === "string" && cwd !== "") {
    try {
      const byPath = await ctx.workspaceRegistry.resolveByPath(cwd);
      if (byPath !== undefined) return { id: byPath.id, path: byPath.path };
    } catch {
      // A deleted workspace directory must not become an arbitrary-path write.
    }
  }
  throw new WorkspaceResolutionError(
    "The calling session is not attached to a registered workspace",
    "WORKSPACE_NOT_FOUND",
  );
}

/**
 * Resolve an owner-supplied workspace id. Routes must call this before any
 * record operation so arbitrary ids cannot select a storage namespace.
 * @param {object} ctx - Host context with workspaceRegistry.
 * @param {unknown} workspaceId
 * @returns {{ id: string, path: string }}
 */
export function resolveRouteWorkspace(ctx, workspaceId) {
  if (typeof workspaceId !== "string" || workspaceId.trim() === "") {
    throw new WorkspaceResolutionError("workspaceId is required", "INVALID_ARGUMENT");
  }
  const workspace = ctx.workspaceRegistry.get(workspaceId);
  if (workspace === undefined) {
    throw new WorkspaceResolutionError("Workspace not found", "WORKSPACE_NOT_FOUND");
  }
  return { id: workspace.id, path: workspace.path };
}
