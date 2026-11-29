/**
 * D1-A agent tools.
 *
 * Create/list/get operate inside the workspace owning the calling session. There
 * is intentionally no workspace parameter and no respond/dismiss tool: those
 * are owner actions.
 */
import { PRIORITIES, STATUSES } from "./decision-model.js";
import { resolveToolWorkspace } from "./workspace.js";

const optionInputSchema = {
  type: "object",
  properties: {
    label: { type: "string", description: "Short option label shown to the user." },
    description: { type: "string", description: "Optional one-sentence tradeoff." },
    impact: { type: "string", description: "Optional expected impact of this option." },
    risk: { type: "string", description: "Optional main risk of this option." },
    recommended: {
      type: "boolean",
      description: "Mark at most one option as the Agent recommendation.",
    },
  },
  required: ["label"],
  additionalProperties: false,
};

const decisionSummarySchema = {
  type: "object",
  properties: {
    id: { type: "string" },
    title: { type: "string" },
    question: { type: "string" },
    options: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          label: { type: "string" },
          description: { type: "string" },
        },
        required: ["id", "label"],
        additionalProperties: true,
      },
    },
    priority: { type: "string", enum: PRIORITIES },
    blocking: { type: "boolean" },
    status: { type: "string", enum: STATUSES },
    revision: { type: "integer" },
    createdAt: { type: "string" },
    updatedAt: { type: "string" },
  },
  required: [
    "id",
    "title",
    "question",
    "options",
    "priority",
    "blocking",
    "status",
    "revision",
    "createdAt",
    "updatedAt",
  ],
  additionalProperties: true,
};

const textContent = (_args, value) => [{ type: "text", text: JSON.stringify(value, null, 2) }];

/**
 * @param {object} ctx
 * @param {Promise<import("./decision-service.js").DecisionService>} serviceReady
 */
export function createDecisionTools(ctx, serviceReady) {
  return [
    {
      name: "decision_create",
      description:
        "Create a decision card in the current workspace for a human to decide. The workspace is inferred from the calling session; do not pass one. Returns the decision id and whether it blocks the current work.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string", description: "Short card title." },
          question: { type: "string", description: "The single decision question for the human." },
          context: {
            type: "string",
            description: "Optional concise context the human needs; do not restate the whole task.",
          },
          kind: {
            type: "string",
            enum: ["choice", "confirm", "parameter", "review"],
            default: "choice",
            description: "Decision kind; D6 renders choice/review editorially.",
          },
          parentDecisionId: {
            type: "string",
            description: "Optional parent decision id in the same workspace.",
          },
          relations: {
            type: "array",
            maxItems: 20,
            items: {
              type: "object",
              properties: {
                type: {
                  type: "string",
                  enum: ["caused_by", "depends_on", "supersedes", "related"],
                },
                decisionId: { type: "string" },
              },
              required: ["type", "decisionId"],
              additionalProperties: false,
            },
            description: "Optional cross-links to other decisions in the same workspace.",
          },
          options: {
            type: "array",
            minItems: 0,
            maxItems: 4,
            items: optionInputSchema,
            description: "Choice options for choice/confirm/review; empty for parameter decisions.",
          },
          parameter: {
            type: "object",
            properties: {
              min: { type: "number" },
              max: { type: "number" },
              step: { type: "number" },
              defaultValue: { type: "number" },
              unit: { type: "string" },
              label: { type: "string" },
            },
            required: ["min", "max", "step", "defaultValue"],
            additionalProperties: false,
            description: "Required for kind=parameter; omit for other kinds.",
          },
          recommendation: {
            type: "string",
            description: "Optional recommended option or recommendation text.",
          },
          rationale: {
            type: "array",
            maxItems: 10,
            items: { type: "string" },
            description: "Key reasons supporting the recommendation.",
          },
          evidence: {
            type: "object",
            properties: {
              verified: { type: "array", items: { type: "string" } },
              assumptions: { type: "array", items: { type: "string" } },
              openQuestions: { type: "array", items: { type: "string" } },
            },
            additionalProperties: false,
            description: "Keep verified facts, Agent assumptions, and open questions distinct.",
          },
          sources: {
            type: "array",
            maxItems: 20,
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                url: { type: "string" },
                detail: { type: "string" },
              },
              required: ["label"],
              additionalProperties: false,
            },
            description: "Optional source references for the evidence.",
          },
          priority: {
            type: "string",
            enum: PRIORITIES,
            default: "P2",
            description: "P0/P1 block the current work; P2/P3 do not.",
          },
        },
        required: ["title", "question"],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: "object",
          properties: {
            decisionId: { type: "string" },
            workspaceId: { type: "string" },
            title: { type: "string" },
            priority: { type: "string", enum: PRIORITIES },
            blocking: { type: "boolean" },
            status: { type: "string", enum: STATUSES },
            revision: { type: "integer" },
          },
          required: [
            "decisionId",
            "workspaceId",
            "title",
            "priority",
            "blocking",
            "status",
            "revision",
          ],
          additionalProperties: false,
        },
        render: textContent,
      },
      async execute(args, exec) {
        const workspace = await resolveToolWorkspace(ctx, exec.agent);
        const service = await serviceReady;
        const record = await service.create(workspace.id, args, {
          sessionId: exec.agent?.id,
          workspacePath: workspace.path,
        });
        return {
          decisionId: record.id,
          workspaceId: record.workspaceId,
          title: record.title,
          priority: record.priority,
          blocking: record.blocking,
          status: record.status,
          revision: record.revision,
        };
      },
    },
    {
      name: "decision_list",
      description:
        "List decision cards in the current workspace, newest first. Supports case-insensitive text search and status/priority/blocking filters. Use this to recover pending decisions before asking the human again.",
      parameters: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: STATUSES,
            description: "Optional status filter.",
          },
          search: {
            type: "string",
            description:
              "Optional case-insensitive text search over title, question, context, recommendation, options, and id.",
          },
          priority: {
            type: "string",
            enum: PRIORITIES,
            description: "Optional priority filter.",
          },
          blocking: {
            type: "boolean",
            description: "Optional blocking flag filter.",
          },
          includeArchived: {
            type: "boolean",
            description: "Include archived terminal decisions; defaults to false.",
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: {
          type: "object",
          properties: {
            workspaceId: { type: "string" },
            count: { type: "integer" },
            decisions: { type: "array", items: decisionSummarySchema },
          },
          required: ["workspaceId", "count", "decisions"],
          additionalProperties: false,
        },
        render: textContent,
      },
      async execute(args, exec) {
        const workspace = await resolveToolWorkspace(ctx, exec.agent);
        const service = await serviceReady;
        const decisions = service.list(workspace.id, {
          ...(args?.status === undefined ? {} : { status: args.status }),
          ...(args?.search === undefined ? {} : { search: args.search }),
          ...(args?.priority === undefined ? {} : { priority: args.priority }),
          ...(args?.blocking === undefined ? {} : { blocking: args.blocking }),
          ...(args?.includeArchived === undefined ? {} : { includeArchived: args.includeArchived }),
        });
        return { workspaceId: workspace.id, count: decisions.length, decisions };
      },
    },
    {
      name: "decision_pull",
      description:
        "Pull queued decision results for the current workspace and this Agent session. Call only at a safe task boundary: this never wakes or interrupts an Agent, and it marks each pulled result delivered. Prefer this over assuming a push notification arrived.",
      parameters: {
        type: "object",
        properties: {
          limit: {
            type: "integer",
            minimum: 1,
            maximum: 50,
            default: 20,
            description: "Maximum number of queued results to consume.",
          },
        },
        additionalProperties: false,
      },
      output: {
        schema: {
          type: "object",
          properties: {
            workspaceId: { type: "string" },
            count: { type: "integer" },
            decisions: { type: "array", items: decisionSummarySchema },
          },
          required: ["workspaceId", "count", "decisions"],
          additionalProperties: false,
        },
        render: textContent,
      },
      async execute(args, exec) {
        const workspace = await resolveToolWorkspace(ctx, exec.agent);
        const service = await serviceReady;
        if (typeof exec.agent?.id !== "string") {
          throw new Error("decision_pull requires a calling Agent session");
        }
        const limit = args?.limit ?? 20;
        const decisions = await service.pullQueuedDeliveries(workspace.id, exec.agent.id, limit);
        return { workspaceId: workspace.id, count: decisions.length, decisions };
      },
    },
    {
      name: "decision_record_outcome",
      description:
        "Append an execution update to a decided decision in the current workspace. Use in_progress/completed/deviated/failed with a concise summary and optional evidence links. This never changes the user's response or wakes the user.",
      parameters: {
        type: "object",
        properties: {
          decisionId: { type: "string" },
          status: {
            type: "string",
            enum: ["in_progress", "completed", "deviated", "failed"],
          },
          summary: { type: "string" },
          links: {
            type: "array",
            maxItems: 20,
            items: {
              type: "object",
              properties: {
                label: { type: "string" },
                url: { type: "string" },
              },
              required: ["label"],
              additionalProperties: false,
            },
          },
        },
        required: ["decisionId", "status", "summary"],
        additionalProperties: false,
      },
      output: {
        schema: decisionSummarySchema,
        render: textContent,
      },
      async execute(args, exec) {
        const workspace = await resolveToolWorkspace(ctx, exec.agent);
        const service = await serviceReady;
        const decision = await service.recordOutcome(workspace.id, args.decisionId, {
          status: args.status,
          summary: args.summary,
          ...(args.links === undefined ? {} : { links: args.links }),
        });
        return decision;
      },
    },
    {
      name: "decision_record_state",
      description:
        "Append the repository delta caused by a decided decision: summary, optional git commit, and optional file adds/modifies/deletes. Paths must be repo-relative; the Host does not execute git.",
      parameters: {
        type: "object",
        properties: {
          decisionId: { type: "string" },
          summary: { type: "string" },
          commit: { type: "string" },
          files: {
            type: "array",
            maxItems: 200,
            items: {
              type: "object",
              properties: {
                path: { type: "string" },
                change: { type: "string", enum: ["added", "modified", "deleted"] },
                sha: { type: "string" },
              },
              required: ["path", "change"],
              additionalProperties: false,
            },
          },
        },
        required: ["decisionId", "summary"],
        additionalProperties: false,
      },
      output: {
        schema: decisionSummarySchema,
        render: textContent,
      },
      async execute(args, exec) {
        const workspace = await resolveToolWorkspace(ctx, exec.agent);
        const service = await serviceReady;
        return service.recordStateChange(workspace.id, args.decisionId, {
          summary: args.summary,
          ...(args.commit === undefined ? {} : { commit: args.commit }),
          ...(args.files === undefined ? {} : { files: args.files }),
        });
      },
    },
    {
      name: "decision_get",
      description:
        "Read one decision card from the current workspace. A decision belonging to another workspace is reported as not found.",
      parameters: {
        type: "object",
        properties: {
          decisionId: {
            type: "string",
            description: "Decision id returned by decision_create or decision_list.",
          },
        },
        required: ["decisionId"],
        additionalProperties: false,
      },
      output: {
        schema: {
          type: "object",
          properties: {
            decision: { ...decisionSummarySchema, additionalProperties: true },
          },
          required: ["decision"],
          additionalProperties: false,
        },
        render: textContent,
      },
      async execute(args, exec) {
        const workspace = await resolveToolWorkspace(ctx, exec.agent);
        const service = await serviceReady;
        const decisionId = args?.decisionId;
        if (typeof decisionId !== "string" || decisionId.trim() === "") {
          throw new Error("decisionId is required");
        }
        const decision = service.get(workspace.id, decisionId);
        if (decision === undefined) {
          throw new Error(`Decision not found in the current workspace: ${decisionId}`);
        }
        return { decision };
      },
    },
  ];
}
