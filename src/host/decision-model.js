/**
 * D1-A Decision record schema and storage domain declaration.
 *
 * A Decision belongs to exactly one Workspace. The workspace id is stored on
 * every record and every read/write path filters by it; the owner-only Fetch
 * gate is authentication, not workspace isolation.
 */
import { z } from "zod";

export const PRIORITIES = ["P0", "P1", "P2", "P3"];
export const STATUSES = ["pending", "decided", "dismissed", "withdrawn"];

/**
 * D1-A policy is fixed: P0/P1 block. A configurable per-workspace threshold is
 * deliberately deferred to the policy UI, so the stored blocking flag and the
 * computed value cannot disagree yet.
 */
export const BLOCKING_THRESHOLD = "P1";

/**
 * @param {string} priority
 * @returns {boolean}
 */
export function isBlockingPriority(priority) {
  return PRIORITIES.indexOf(priority) <= PRIORITIES.indexOf(BLOCKING_THRESHOLD);
}

/** Server-assigned option ids keep actions stable across presentations. */
export const optionIdAt = (index) => `option-${index + 1}`;

export const decisionOptionSchema = z
  .object({
    id: z.string().min(1).max(64),
    label: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).optional(),
    impact: z.string().trim().max(1000).optional(),
    risk: z.string().trim().max(1000).optional(),
  })
  .strict();

const evidenceItemSchema = z.string().trim().min(1).max(2000);

export const decisionEvidenceSchema = z
  .object({
    verified: z.array(evidenceItemSchema).max(20).optional(),
    assumptions: z.array(evidenceItemSchema).max(20).optional(),
    openQuestions: z.array(evidenceItemSchema).max(20).optional(),
  })
  .strict();

export const decisionSourceSchema = z
  .object({
    label: z.string().trim().min(1).max(200),
    url: z.string().url().max(2000).optional(),
    detail: z.string().trim().max(2000).optional(),
  })
  .strict();

export const decisionParameterSchema = z
  .object({
    min: z.number().finite(),
    max: z.number().finite(),
    step: z.number().finite().positive(),
    defaultValue: z.number().finite(),
    unit: z.string().trim().max(40).optional(),
    label: z.string().trim().max(120).optional(),
  })
  .strict()
  .superRefine((parameter, context) => {
    if (!(parameter.max > parameter.min)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "parameter.max must exceed min" });
    }
    if (parameter.defaultValue < parameter.min || parameter.defaultValue > parameter.max) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "parameter.defaultValue must be within min/max",
      });
    }
  });

export const decisionCorrectionSchema = z
  .object({
    previousOptionId: z.string().min(1).optional(),
    optionId: z.string().min(1).optional(),
    previousValue: z.number().finite().optional(),
    value: z.number().finite().optional(),
    reason: z.string().trim().max(2000).optional(),
    at: z.string().datetime(),
    revision: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((correction, context) => {
    const optionPair =
      correction.previousOptionId !== undefined && correction.optionId !== undefined;
    const valuePair = correction.previousValue !== undefined && correction.value !== undefined;
    if (!optionPair && !valuePair) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "correction must carry an option pair or a value pair",
      });
    }
    if (optionPair && valuePair) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "correction cannot mix option and value pairs",
      });
    }
  });

const decisionResponseSchema = z
  .object({
    optionId: z.string().min(1).max(64).optional(),
    value: z.number().finite().optional(),
    comment: z.string().trim().max(2000).optional(),
    at: z.string().datetime(),
  })
  .strict()
  .superRefine((response, context) => {
    if ((response.optionId === undefined) === (response.value === undefined)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "response must carry exactly one of optionId or value",
      });
    }
  });

const outcomeLinkSchema = z
  .object({
    label: z.string().trim().min(1).max(200),
    url: z.string().url().max(2000).optional(),
  })
  .strict();

const gitShaSchema = z.string().regex(/^[0-9a-f]{7,64}$/);

/**
 * A repository-relative path may use either slash, but it must not be rooted,
 * UNC, drive-relative, or escape through `..`. This is intentionally shared by
 * the schema and the host write path.
 * @param {string} path
 * @returns {boolean}
 */
export function isRepositoryRelativePath(path) {
  if (typeof path !== "string" || path === "") return false;
  if (path.startsWith("/") || path.startsWith("\\")) return false;
  if (path.includes(":")) return false;
  if (path.split(/[\\/]/).includes("..")) return false;
  return true;
}

const repoPathSchema = z
  .string()
  .trim()
  .min(1)
  .max(1000)
  .refine(
    isRepositoryRelativePath,
    "path must be repository-relative and must not traverse outside it",
  );

export const decisionRelationSchema = z
  .object({
    type: z.enum(["caused_by", "depends_on", "supersedes", "related"]),
    decisionId: z.string().min(1).max(100),
  })
  .strict();

const stateFileChangeSchema = z
  .object({
    path: repoPathSchema,
    change: z.enum(["added", "modified", "deleted"]),
    sha: gitShaSchema.optional(),
  })
  .strict();

export const decisionStateChangeSchema = z
  .object({
    id: z.string().min(1).max(80),
    at: z.string().datetime(),
    summary: z.string().trim().min(1).max(4000),
    commit: gitShaSchema.optional(),
    files: z.array(stateFileChangeSchema).max(200).optional(),
    decisionRevision: z.number().int().nonnegative(),
  })
  .strict();

export const decisionOutcomeSchema = z
  .object({
    status: z.enum(["in_progress", "completed", "deviated", "failed"]),
    summary: z.string().trim().min(1).max(4000),
    links: z.array(outcomeLinkSchema).max(20).optional(),
    at: z.string().datetime(),
    decisionRevision: z.number().int().nonnegative(),
  })
  .strict();

export const decisionInquirySchema = z
  .object({
    id: z.string().min(1).max(80),
    kind: z.enum(["evidence", "question", "constraint"]),
    message: z.string().trim().min(1).max(4000),
    at: z.string().datetime(),
    deliveryStatus: z.enum(["queued", "delivered"]),
    deliveredAt: z.string().datetime().optional(),
  })
  .strict();

export const decisionReopeningSchema = z
  .object({
    previousOptionId: z.string().min(1).max(64).optional(),
    previousValue: z.number().finite().optional(),
    previousComment: z.string().trim().max(2000).optional(),
    reason: z.string().trim().max(2000).optional(),
    at: z.string().datetime(),
    revision: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((reopening, context) => {
    if ((reopening.previousOptionId === undefined) === (reopening.previousValue === undefined)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "reopening must carry exactly one of previousOptionId or previousValue",
      });
    }
  });

export const decisionSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z.string().regex(/^dec-[0-9a-f-]{36}$/),
    workspaceId: z.string().min(1).max(200),
    title: z.string().trim().min(1).max(200),
    question: z.string().trim().min(1).max(4000),
    context: z.string().trim().max(12000).optional(),
    kind: z.enum(["choice", "confirm", "parameter", "review"]).optional(),
    parentDecisionId: z.string().min(1).max(100).optional(),
    relations: z.array(decisionRelationSchema).max(20).optional(),
    options: z.array(decisionOptionSchema).max(4),
    parameter: decisionParameterSchema.optional(),
    recommendedOptionId: z.string().min(1).max(64).optional(),
    rationale: z.array(evidenceItemSchema).max(10).optional(),
    evidence: decisionEvidenceSchema.optional(),
    sources: z.array(decisionSourceSchema).max(20).optional(),
    recommendation: z.string().trim().max(4000).optional(),
    priority: z.enum(PRIORITIES),
    blocking: z.boolean(),
    status: z.enum(STATUSES),
    revision: z.number().int().nonnegative(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    source: z
      .object({
        sessionId: z.string().min(1).optional(),
        workspacePath: z.string().min(1).optional(),
      })
      .strict()
      .optional(),
    response: decisionResponseSchema.optional(),
    withdrawal: z
      .object({
        reason: z.string().trim().max(2000).optional(),
        at: z.string().datetime(),
      })
      .strict()
      .optional(),
    corrections: z.array(decisionCorrectionSchema).optional(),
    outcomes: z.array(decisionOutcomeSchema).max(50).optional(),
    inquiries: z.array(decisionInquirySchema).max(50).optional(),
    reopenings: z.array(decisionReopeningSchema).max(20).optional(),
    stateChanges: z.array(decisionStateChangeSchema).max(100).optional(),
    archivedAt: z.string().datetime().optional(),
    archivedBy: z.literal("owner").optional(),
    delivery: z
      .object({
        status: z.enum(["queued", "delivered", "offline", "failed"]),
        at: z.string().datetime(),
        pulledAt: z.string().datetime().optional(),
        sessionId: z.string().min(1).optional(),
        error: z.string().max(4000).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .superRefine((decision, context) => {
    const kind = decision.kind ?? "choice";
    if (kind === "parameter") {
      if (decision.parameter === undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "parameter decisions require a parameter spec",
        });
      }
      if (decision.options.length !== 0) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "parameter decisions must not carry choice options",
        });
      }
      if (decision.recommendedOptionId !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "parameter decisions cannot recommend an option",
        });
      }
      if (decision.response?.optionId !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "parameter responses must carry a value",
        });
      }
    } else {
      if (decision.parameter !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "parameter spec is only valid for a parameter decision",
        });
      }
      if (decision.options.length < 2) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "choice decisions require 2 to 4 options",
        });
      }
      if (decision.response?.value !== undefined) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "choice responses must carry an optionId",
        });
      }
      if (
        decision.recommendedOptionId !== undefined &&
        !decision.options.some((option) => option.id === decision.recommendedOptionId)
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "recommendedOptionId must name one of the options",
        });
      }
    }
    if (decision.status === "decided" && decision.response === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "decided decisions require a response",
      });
    }
    if (decision.parentDecisionId === decision.id) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "a decision cannot be its own parent",
      });
    }
    for (const relation of decision.relations ?? []) {
      if (relation.decisionId === decision.id) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: "a decision cannot relate to itself",
        });
      }
    }
  });

/**
 * The domain is keyed per Decision record. Workspace filtering is performed by
 * DecisionService rather than by table key so a record can never be reached by
 * guessing another workspace's key through the owner route.
 */
export const decisionDomainSpec = {
  name: "decision_inbox",
  version: 1,
  layout: "per-record",
  tables: {
    decisions: { valueSchema: decisionSchema },
  },
};
