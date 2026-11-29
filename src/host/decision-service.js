/**
 * D1-A workspace-scoped Decision operation service.
 *
 * Every operation takes the caller's workspace id explicitly. There is no
 * "list all" or "get by id only" path, so a route or tool cannot accidentally
 * bypass workspace isolation. The same service backs both the owner-only Fetch
 * routes and the agent tools.
 */
import { randomUUID } from "node:crypto";
import {
  decisionSchema,
  isBlockingPriority,
  isRepositoryRelativePath,
  optionIdAt,
  PRIORITIES,
  STATUSES,
} from "./decision-model.js";

export class DecisionError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {number} status
   */
  constructor(code, message, status = 400) {
    super(message);
    this.name = "DecisionError";
    this.code = code;
    this.status = status;
  }
}

const clone = (value) => structuredClone(value);
const isoNow = () => new Date().toISOString();

/**
 * @param {unknown} value
 * @param {string} field
 * @param {number} max
 * @returns {string}
 */
function requiredText(value, field, max) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new DecisionError("INVALID_ARGUMENT", `${field} must be a non-empty string`);
  }
  const text = value.trim();
  if (text.length > max) {
    throw new DecisionError("INVALID_ARGUMENT", `${field} must be at most ${max} characters`);
  }
  return text;
}

/**
 * @param {unknown} value
 * @param {string} field
 * @param {number} max
 * @returns {string | undefined}
 */
function optionalText(value, field, max) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string") {
    throw new DecisionError("INVALID_ARGUMENT", `${field} must be a string`);
  }
  const text = value.trim();
  if (text === "") return undefined;
  if (text.length > max) {
    throw new DecisionError("INVALID_ARGUMENT", `${field} must be at most ${max} characters`);
  }
  return text;
}

/**
 * @param {unknown} input
 * @returns {{ options: Array<{ id: string, label: string, description?: string, impact?: string, risk?: string }>, recommendedOptionId?: string }}
 */
function normalizeOptions(input) {
  if (!Array.isArray(input) || input.length < 2 || input.length > 4) {
    throw new DecisionError("INVALID_ARGUMENT", "options must contain 2 to 4 entries");
  }
  let recommendedOptionId;
  const options = input.map((option, index) => {
    if (option === null || typeof option !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", `options[${index}] must be an object`);
    }
    const label = requiredText(option.label, `options[${index}].label`, 120);
    const description = optionalText(option.description, `options[${index}].description`, 500);
    const impact = optionalText(option.impact, `options[${index}].impact`, 1000);
    const risk = optionalText(option.risk, `options[${index}].risk`, 1000);
    if (option.recommended === true) {
      if (recommendedOptionId !== undefined) {
        throw new DecisionError("INVALID_ARGUMENT", "only one option may be recommended");
      }
      recommendedOptionId = optionIdAt(index);
    }
    return {
      id: optionIdAt(index),
      label,
      ...(description === undefined ? {} : { description }),
      ...(impact === undefined ? {} : { impact }),
      ...(risk === undefined ? {} : { risk }),
    };
  });
  return { options, ...(recommendedOptionId === undefined ? {} : { recommendedOptionId }) };
}

/**
 * @param {unknown} value
 * @param {string} field
 * @param {number} maxItems
 * @returns {string[] | undefined}
 */
function optionalStringArray(value, field, maxItems) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > maxItems) {
    throw new DecisionError(
      "INVALID_ARGUMENT",
      `${field} must be an array of at most ${maxItems} strings`,
    );
  }
  return value.map((item, index) => requiredText(item, `${field}[${index}]`, 2000));
}

/**
 * @param {unknown} value
 * @returns {{ verified?: string[], assumptions?: string[], openQuestions?: string[] } | undefined}
 */
function normalizeEvidence(value) {
  if (value === undefined) return undefined;
  if (value === null || typeof value !== "object") {
    throw new DecisionError("INVALID_ARGUMENT", "evidence must be an object");
  }
  return {
    ...(value.verified === undefined
      ? {}
      : { verified: optionalStringArray(value.verified, "evidence.verified", 20) }),
    ...(value.assumptions === undefined
      ? {}
      : { assumptions: optionalStringArray(value.assumptions, "evidence.assumptions", 20) }),
    ...(value.openQuestions === undefined
      ? {}
      : { openQuestions: optionalStringArray(value.openQuestions, "evidence.openQuestions", 20) }),
  };
}

/**
 * @param {unknown} value
 * @returns {Array<{ label: string, url?: string, detail?: string }> | undefined}
 */
function normalizeSources(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20) {
    throw new DecisionError("INVALID_ARGUMENT", "sources must be an array of at most 20 entries");
  }
  return value.map((source, index) => {
    if (source === null || typeof source !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", `sources[${index}] must be an object`);
    }
    return {
      label: requiredText(source.label, `sources[${index}].label`, 200),
      ...(optionalText(source.url, `sources[${index}].url`, 2000) === undefined
        ? {}
        : { url: optionalText(source.url, `sources[${index}].url`, 2000) }),
      ...(optionalText(source.detail, `sources[${index}].detail`, 2000) === undefined
        ? {}
        : { detail: optionalText(source.detail, `sources[${index}].detail`, 2000) }),
    };
  });
}

/**
 * @param {unknown} value
 * @returns {Array<{ label: string, url?: string }> | undefined}
 */
function normalizeOutcomeLinks(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20) {
    throw new DecisionError("INVALID_ARGUMENT", "links must be an array of at most 20 entries");
  }
  return value.map((link, index) => {
    if (link === null || typeof link !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", `links[${index}] must be an object`);
    }
    const label = requiredText(link.label, `links[${index}].label`, 200);
    const url = optionalText(link.url, `links[${index}].url`, 2000);
    if (url !== undefined) {
      try {
        new URL(url);
      } catch {
        throw new DecisionError("INVALID_ARGUMENT", `links[${index}].url must be a URL`);
      }
    }
    return { label, ...(url === undefined ? {} : { url }) };
  });
}

/**
 * @param {unknown} value
 * @returns {Array<{ type: 'caused_by'|'depends_on'|'supersedes'|'related', decisionId: string }> | undefined}
 */
function normalizeRelations(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20) {
    throw new DecisionError("INVALID_ARGUMENT", "relations must be an array of at most 20 entries");
  }
  const seen = new Set();
  return value.map((relation, index) => {
    if (relation === null || typeof relation !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", `relations[${index}] must be an object`);
    }
    if (!["caused_by", "depends_on", "supersedes", "related"].includes(relation.type)) {
      throw new DecisionError("INVALID_ARGUMENT", `relations[${index}].type is invalid`);
    }
    const decisionId = requiredText(relation.decisionId, `relations[${index}].decisionId`, 100);
    const key = `${relation.type}:${decisionId}`;
    if (seen.has(key)) {
      throw new DecisionError("INVALID_ARGUMENT", `duplicate relation ${key}`);
    }
    seen.add(key);
    return { type: relation.type, decisionId };
  });
}

/**
 * @param {unknown} value
 * @returns {Array<{ path: string, change: 'added'|'modified'|'deleted', sha?: string }> | undefined}
 */
function normalizeStateFiles(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 200) {
    throw new DecisionError("INVALID_ARGUMENT", "files must be an array of at most 200 entries");
  }
  return value.map((file, index) => {
    if (file === null || typeof file !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", `files[${index}] must be an object`);
    }
    const path = requiredText(file.path, `files[${index}].path`, 1000);
    if (!isRepositoryRelativePath(path)) {
      throw new DecisionError(
        "INVALID_ARGUMENT",
        `files[${index}].path must be repository-relative`,
      );
    }
    if (!["added", "modified", "deleted"].includes(file.change)) {
      throw new DecisionError("INVALID_ARGUMENT", `files[${index}].change is invalid`);
    }
    const sha = optionalText(file.sha, `files[${index}].sha`, 64);
    if (sha !== undefined && !/^[0-9a-f]{7,64}$/.test(sha)) {
      throw new DecisionError("INVALID_ARGUMENT", `files[${index}].sha must be a git SHA`);
    }
    return {
      path,
      change: file.change,
      ...(sha === undefined ? {} : { sha }),
    };
  });
}

/**
 * @param {unknown} value
 * @returns {{ sessionId?: string, workspacePath?: string } | undefined}
 */
function normalizeSource(value) {
  if (value === null || typeof value !== "object") return undefined;
  const source = {};
  if (typeof value.sessionId === "string" && value.sessionId.trim() !== "") {
    source.sessionId = value.sessionId.trim();
  }
  if (typeof value.workspacePath === "string" && value.workspacePath.trim() !== "") {
    source.workspacePath = value.workspacePath.trim();
  }
  return source.sessionId === undefined && source.workspacePath === undefined ? undefined : source;
}

/**
 * @param {unknown} value
 * @param {string} field
 * @returns {number}
 */
function requiredNumber(value, field) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new DecisionError("INVALID_ARGUMENT", `${field} must be a finite number`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @returns {{ min: number, max: number, step: number, defaultValue: number, unit?: string, label?: string }}
 */
function normalizeParameter(value) {
  if (value === null || typeof value !== "object") {
    throw new DecisionError("INVALID_ARGUMENT", "parameter must be an object");
  }
  const min = requiredNumber(value.min, "parameter.min");
  const max = requiredNumber(value.max, "parameter.max");
  const step = requiredNumber(value.step, "parameter.step");
  const defaultValue = requiredNumber(value.defaultValue, "parameter.defaultValue");
  if (!(max > min)) {
    throw new DecisionError("INVALID_ARGUMENT", "parameter.max must exceed parameter.min");
  }
  if (!(step > 0)) {
    throw new DecisionError("INVALID_ARGUMENT", "parameter.step must be positive");
  }
  if (defaultValue < min || defaultValue > max) {
    throw new DecisionError(
      "INVALID_ARGUMENT",
      "parameter.defaultValue must be within parameter.min/max",
    );
  }
  const unit = optionalText(value.unit, "parameter.unit", 40);
  const label = optionalText(value.label, "parameter.label", 120);
  return {
    min,
    max,
    step,
    defaultValue,
    ...(unit === undefined ? {} : { unit }),
    ...(label === undefined ? {} : { label }),
  };
}

/**
 * @param {number} value
 * @param {{ min: number, max: number, step: number }} parameter
 * @returns {void}
 */
function validateParameterValue(value, parameter) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new DecisionError("DECISION_VALUE_REQUIRED", "A finite parameter value is required", 400);
  }
  if (value < parameter.min || value > parameter.max) {
    throw new DecisionError(
      "DECISION_VALUE_OUT_OF_RANGE",
      `Parameter value must be between ${parameter.min} and ${parameter.max}`,
      400,
    );
  }
  const steps = (value - parameter.min) / parameter.step;
  if (Math.abs(steps - Math.round(steps)) > 1e-9) {
    throw new DecisionError(
      "DECISION_VALUE_STEP",
      `Parameter value must align to step ${parameter.step} from ${parameter.min}`,
      400,
    );
  }
}

/**
 * @param {unknown} value
 * @returns {{ id: string, title: string, question: string, context?: string, options: Array<{ id: string, label: string, description?: string }>, recommendation?: string, priority: string, blocking: boolean, status: string, revision: number, createdAt: string, updatedAt: string, source?: object }}
 */
function normalizeCreateInput(value) {
  if (value === null || typeof value !== "object") {
    throw new DecisionError("INVALID_ARGUMENT", "decision input must be an object");
  }
  const priority = value.priority ?? "P2";
  if (!PRIORITIES.includes(priority)) {
    throw new DecisionError("INVALID_ARGUMENT", `priority must be one of ${PRIORITIES.join(", ")}`);
  }
  const kind = value.kind ?? "choice";
  if (!["choice", "confirm", "parameter", "review"].includes(kind)) {
    throw new DecisionError(
      "INVALID_ARGUMENT",
      "kind must be choice, confirm, parameter, or review",
    );
  }
  const context = optionalText(value.context, "context", 12000);
  const recommendation = optionalText(value.recommendation, "recommendation", 4000);
  const rationale = optionalStringArray(value.rationale, "rationale", 10);
  const evidence = normalizeEvidence(value.evidence);
  const sources = normalizeSources(value.sources);
  const parentDecisionId = optionalText(value.parentDecisionId, "parentDecisionId", 100);
  const relations = normalizeRelations(value.relations);
  if (kind === "parameter") {
    if (Array.isArray(value.options) && value.options.length > 0) {
      throw new DecisionError("INVALID_ARGUMENT", "parameter decisions must not provide options");
    }
    const parameter = normalizeParameter(value.parameter);
    return {
      title: requiredText(value.title, "title", 200),
      question: requiredText(value.question, "question", 4000),
      kind,
      options: [],
      parameter,
      priority,
      ...(context === undefined ? {} : { context }),
      ...(recommendation === undefined ? {} : { recommendation }),
      ...(rationale === undefined ? {} : { rationale }),
      ...(evidence === undefined ? {} : { evidence }),
      ...(sources === undefined ? {} : { sources }),
      ...(parentDecisionId === undefined ? {} : { parentDecisionId }),
      ...(relations === undefined ? {} : { relations }),
    };
  }
  if (value.parameter !== undefined) {
    throw new DecisionError("INVALID_ARGUMENT", "parameter is only valid for parameter decisions");
  }
  const options = normalizeOptions(value.options);
  return {
    title: requiredText(value.title, "title", 200),
    question: requiredText(value.question, "question", 4000),
    kind,
    options: options.options,
    priority,
    ...(context === undefined ? {} : { context }),
    ...(recommendation === undefined ? {} : { recommendation }),
    ...(options.recommendedOptionId === undefined
      ? {}
      : { recommendedOptionId: options.recommendedOptionId }),
    ...(rationale === undefined ? {} : { rationale }),
    ...(evidence === undefined ? {} : { evidence }),
    ...(sources === undefined ? {} : { sources }),
    ...(parentDecisionId === undefined ? {} : { parentDecisionId }),
    ...(relations === undefined ? {} : { relations }),
  };
}

/**
 * @param {unknown} value
 * @param {string} field
 * @returns {string}
 */
function requiredWorkspaceId(value) {
  return requiredText(value, "workspaceId", 200);
}

/**
 * @param {unknown} value
 * @param {string} field
 * @returns {string}
 */
function requiredId(value, field) {
  return requiredText(value, field, 200);
}

/**
 * @param {unknown} value
 * @returns {void}
 */
function validateRecord(value) {
  try {
    decisionSchema.parse(value);
  } catch (error) {
    throw new DecisionError(
      "INVALID_RECORD",
      error instanceof Error ? error.message : "Decision record failed validation",
      500,
    );
  }
}

export class DecisionService {
  /**
   * @param {{ table: { get(key: string): unknown, entries(): IterableIterator<[string, unknown]>, put(key: string, value: unknown): Promise<void> }, now?: () => string, newId?: () => string }} options
   */
  constructor({ table, now = isoNow, newId = () => `dec-${randomUUID()}` }) {
    this.table = table;
    this.now = now;
    this.newId = newId;
  }

  /**
   * Create a pending Decision in one workspace.
   * @param {string} workspaceId
   * @param {unknown} input
   * @param {{ sessionId?: string, workspacePath?: string }=} source
   * @returns {Promise<object>}
   */
  async create(workspaceId, input, source) {
    const workspace = requiredWorkspaceId(workspaceId);
    const normalized = normalizeCreateInput(input);
    const timestamp = this.now();
    const sourceValue = normalizeSource(source);
    const record = {
      schemaVersion: 1,
      id: this.newId(),
      workspaceId: workspace,
      ...normalized,
      blocking: isBlockingPriority(normalized.priority),
      status: "pending",
      revision: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
      ...(sourceValue === undefined ? {} : { source: sourceValue }),
    };
    if (normalized.parentDecisionId !== undefined) {
      const seen = new Set([record.id]);
      let cursor = normalized.parentDecisionId;
      while (cursor !== undefined) {
        if (seen.has(cursor)) {
          throw new DecisionError("INVALID_ARGUMENT", "parent chain contains a cycle");
        }
        seen.add(cursor);
        const parent = this.table.get(cursor);
        if (parent === null || typeof parent !== "object" || parent.workspaceId !== workspace) {
          throw new DecisionError(
            "INVALID_ARGUMENT",
            "parentDecisionId must name a Decision in this workspace",
          );
        }
        cursor = parent.parentDecisionId;
      }
    }
    for (const relation of normalized.relations ?? []) {
      const target = this.table.get(relation.decisionId);
      if (target === null || typeof target !== "object" || target.workspaceId !== workspace) {
        throw new DecisionError(
          "INVALID_ARGUMENT",
          `relation target ${relation.decisionId} must name a Decision in this workspace`,
        );
      }
    }
    validateRecord(record);
    await this.table.put(record.id, record);
    return clone(record);
  }

  /**
   * List only this workspace's decisions, newest first.
   *
   * `options` accepts either the legacy status string or a filter object. Search
   * is a case-insensitive substring over the card text; it never crosses the
   * workspace boundary.
   * @param {string} workspaceId
   * @param {string | { status?: string, priority?: string, blocking?: boolean, search?: string, includeArchived?: boolean, sourceSessionId?: string }=} options
   * @returns {object[]}
   */
  list(workspaceId, options) {
    const workspace = requiredWorkspaceId(workspaceId);
    const filters =
      typeof options === "string" || options === undefined ? { status: options } : options;
    if (filters === null || typeof filters !== "object") {
      throw new DecisionError(
        "INVALID_ARGUMENT",
        "list options must be an object or status string",
      );
    }
    const { status, priority, blocking, includeArchived, sourceSessionId } = filters;
    let sourceSession;
    if (sourceSessionId !== undefined) {
      if (typeof sourceSessionId !== "string" || sourceSessionId.trim() === "") {
        throw new DecisionError("INVALID_ARGUMENT", "sourceSessionId must be a non-empty string");
      }
      sourceSession = sourceSessionId.trim();
    }
    if (status !== undefined && !STATUSES.includes(status)) {
      throw new DecisionError("INVALID_ARGUMENT", `status must be one of ${STATUSES.join(", ")}`);
    }
    if (priority !== undefined && !PRIORITIES.includes(priority)) {
      throw new DecisionError(
        "INVALID_ARGUMENT",
        `priority must be one of ${PRIORITIES.join(", ")}`,
      );
    }
    if (blocking !== undefined && typeof blocking !== "boolean") {
      throw new DecisionError("INVALID_ARGUMENT", "blocking must be a boolean");
    }
    if (includeArchived !== undefined && typeof includeArchived !== "boolean") {
      throw new DecisionError("INVALID_ARGUMENT", "includeArchived must be a boolean");
    }
    const search = optionalText(filters.search, "search", 300)?.toLowerCase();
    const decisions = [];
    for (const [, value] of this.table.entries()) {
      if (value === null || typeof value !== "object") continue;
      if (value.workspaceId !== workspace) continue;
      if (includeArchived !== true && value.archivedAt !== undefined) continue;
      if (sourceSession !== undefined && value.source?.sessionId !== sourceSession) continue;
      if (status !== undefined && value.status !== status) continue;
      if (priority !== undefined && value.priority !== priority) continue;
      if (blocking !== undefined && value.blocking !== blocking) continue;
      if (search !== undefined) {
        const haystack = [
          value.id,
          value.title,
          value.question,
          value.context,
          value.recommendation,
          value.parameter?.label,
          value.parameter?.unit,
          ...value.options.flatMap((option) => [option.id, option.label, option.description]),
        ]
          .filter((part) => typeof part === "string")
          .join("\n")
          .toLowerCase();
        if (!haystack.includes(search)) continue;
      }
      decisions.push(clone(value));
    }
    decisions.sort((left, right) => {
      const byCreated = String(right.createdAt).localeCompare(String(left.createdAt));
      return byCreated !== 0 ? byCreated : String(right.id).localeCompare(String(left.id));
    });
    return decisions;
  }

  /**
   * Return terminal decisions whose result could not be delivered to the source
   * Agent while it was offline. Recovery delivers one batch when that Agent is
   * next created or resumed; it does not resume the Agent itself.
   * @param {string} sourceSessionId
   * @returns {object[]}
   */
  listOfflineDeliveries(sourceSessionId) {
    const sessionId = requiredText(sourceSessionId, "sourceSessionId", 200);
    const decisions = [];
    for (const [, value] of this.table.entries()) {
      if (value === null || typeof value !== "object") continue;
      if (value.source?.sessionId !== sessionId) continue;
      if (value.delivery?.status !== "offline") continue;
      decisions.push(clone(value));
    }
    decisions.sort((left, right) => {
      const byCreated = String(left.createdAt).localeCompare(String(right.createdAt));
      return byCreated !== 0 ? byCreated : String(left.id).localeCompare(String(right.id));
    });
    return decisions;
  }

  /**
   * Read one decision from this workspace. A decision in another workspace is
   * indistinguishable from a missing decision.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @returns {object | undefined}
   */
  get(workspaceId, decisionId) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace)
      return undefined;
    return clone(value);
  }

  /**
   * Record the owner's response. This is user-only and must not be exposed as an
   * agent tool.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @param {{ optionId: string, comment?: string, expectedRevision?: number }} input
   * @returns {Promise<object>}
   */
  async respond(workspaceId, decisionId, input) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    if (input === null || typeof input !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", "response input must be an object");
    }
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    if (value.status !== "pending") {
      throw new DecisionError("DECISION_ALREADY_DECIDED", "Decision is no longer pending", 409);
    }
    if (input.expectedRevision !== undefined) {
      if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
        throw new DecisionError(
          "INVALID_ARGUMENT",
          "expectedRevision must be a non-negative integer",
        );
      }
      if (input.expectedRevision !== value.revision) {
        throw new DecisionError(
          "DECISION_REVISION_CONFLICT",
          `Decision is at revision ${value.revision}, not ${input.expectedRevision}`,
          409,
        );
      }
    }
    const comment = optionalText(input.comment, "comment", 2000);
    const timestamp = this.now();
    let response;
    if ((value.kind ?? "choice") === "parameter") {
      if (value.parameter === undefined) {
        throw new DecisionError("INVALID_ARGUMENT", "parameter decision has no parameter spec");
      }
      const numericValue = requiredNumber(input.value, "value");
      validateParameterValue(numericValue, value.parameter);
      response = {
        value: numericValue,
        ...(comment === undefined ? {} : { comment }),
        at: timestamp,
      };
    } else {
      const optionId = requiredText(input.optionId, "optionId", 64);
      const option = value.options.find((candidate) => candidate.id === optionId);
      if (option === undefined) {
        throw new DecisionError(
          "DECISION_OPTION_NOT_FOUND",
          "Option not found on this Decision",
          400,
        );
      }
      response = {
        optionId,
        ...(comment === undefined ? {} : { comment }),
        at: timestamp,
      };
    }
    const updated = {
      ...value,
      status: "decided",
      revision: value.revision + 1,
      updatedAt: timestamp,
      response,
    };
    validateRecord(updated);
    await this.table.put(id, updated);
    return clone(updated);
  }

  /**
   * Withdraw a pending Decision. The original question/options stay as an audit
   * trail; no response is invented for the user.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @param {{ reason?: string, expectedRevision?: number= }} input
   * @returns {Promise<object>}
   */
  async withdraw(workspaceId, decisionId, input = {}) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    if (input === null || typeof input !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", "withdraw input must be an object");
    }
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    if (value.status !== "pending") {
      throw new DecisionError(
        "DECISION_NOT_PENDING",
        "Only a pending Decision can be withdrawn",
        409,
      );
    }
    if (input.expectedRevision !== undefined) {
      if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
        throw new DecisionError(
          "INVALID_ARGUMENT",
          "expectedRevision must be a non-negative integer",
        );
      }
      if (input.expectedRevision !== value.revision) {
        throw new DecisionError(
          "DECISION_REVISION_CONFLICT",
          `Decision is at revision ${value.revision}, not ${input.expectedRevision}`,
          409,
        );
      }
    }
    const reason = optionalText(input.reason, "reason", 2000);
    const timestamp = this.now();
    const updated = {
      ...value,
      status: "withdrawn",
      revision: value.revision + 1,
      updatedAt: timestamp,
      withdrawal: {
        ...(reason === undefined ? {} : { reason }),
        at: timestamp,
      },
    };
    validateRecord(updated);
    await this.table.put(id, updated);
    return clone(updated);
  }

  /**
   * Append the repository delta caused by a decided Decision. The Agent supplies
   * exact commits/paths; the Host does not execute git or read the worktree.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @param {{ summary: string, commit?: string, files?: Array<{ path: string, change: 'added'|'modified'|'deleted', sha?: string }> }} input
   * @returns {Promise<object>}
   */
  async recordStateChange(workspaceId, decisionId, input) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    if (input === null || typeof input !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", "state change input must be an object");
    }
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    if (value.status !== "decided") {
      throw new DecisionError(
        "DECISION_NOT_DECIDED",
        "Repository state can only be recorded for a decided Decision",
        409,
      );
    }
    const summary = requiredText(input.summary, "summary", 4000);
    const commit = optionalText(input.commit, "commit", 64);
    if (commit !== undefined && !/^[0-9a-f]{7,64}$/.test(commit)) {
      throw new DecisionError("INVALID_ARGUMENT", "commit must be a git SHA");
    }
    const files = normalizeStateFiles(input.files);
    const timestamp = this.now();
    const stateChange = {
      id: `st-${randomUUID()}`,
      at: timestamp,
      summary,
      ...(commit === undefined ? {} : { commit }),
      ...(files === undefined ? {} : { files }),
      decisionRevision: value.revision,
    };
    const updated = {
      ...value,
      updatedAt: timestamp,
      stateChanges: [...(Array.isArray(value.stateChanges) ? value.stateChanges : []), stateChange],
    };
    validateRecord(updated);
    await this.table.put(id, updated);
    return clone(updated);
  }

  /**
   * Reopen a decided Decision for another user choice. The previous response is
   * preserved in `reopenings`; the Decision returns to pending with a new
   * revision. The old terminal delivery is cleared and the route queues a
   * reopen event for the source Agent.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @param {{ reason?: string, expectedRevision?: number }=} input
   * @returns {Promise<object>}
   */
  async reopen(workspaceId, decisionId, input = {}) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    if (input === null || typeof input !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", "reopen input must be an object");
    }
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    if (value.status !== "decided") {
      throw new DecisionError(
        "DECISION_NOT_DECIDED",
        "Only a decided Decision can be reopened",
        409,
      );
    }
    if (value.archivedAt !== undefined) {
      throw new DecisionError("DECISION_ARCHIVED", "Unarchive the Decision before reopening", 409);
    }
    if (input.expectedRevision !== undefined) {
      if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
        throw new DecisionError(
          "INVALID_ARGUMENT",
          "expectedRevision must be a non-negative integer",
        );
      }
      if (input.expectedRevision !== value.revision) {
        throw new DecisionError(
          "DECISION_REVISION_CONFLICT",
          `Decision is at revision ${value.revision}, not ${input.expectedRevision}`,
          409,
        );
      }
    }
    const response = value.response;
    if (response === undefined) {
      throw new DecisionError("DECISION_NOT_DECIDED", "Decision has no current response", 409);
    }
    const reason = optionalText(input.reason, "reason", 2000);
    const timestamp = this.now();
    const revision = value.revision + 1;
    const { response: _response, delivery: _delivery, ...rest } = value;
    const updated = {
      ...rest,
      status: "pending",
      revision,
      updatedAt: timestamp,
      reopenings: [
        ...(Array.isArray(value.reopenings) ? value.reopenings : []),
        {
          ...(response.optionId === undefined ? {} : { previousOptionId: response.optionId }),
          ...(response.value === undefined ? {} : { previousValue: response.value }),
          ...(response.comment === undefined ? {} : { previousComment: response.comment }),
          ...(reason === undefined ? {} : { reason }),
          at: timestamp,
          revision,
        },
      ],
    };
    validateRecord(updated);
    await this.table.put(id, updated);
    return clone(updated);
  }

  /**
   * Append a user inquiry (evidence/question/constraint) without changing the
   * owner's response or revision. Delivery is decided by the owner route using
   * the current Agent status.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @param {{ kind: 'evidence'|'question'|'constraint', message: string }} input
   * @returns {Promise<object>}
   */
  async addInquiry(workspaceId, decisionId, input) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    if (input === null || typeof input !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", "inquiry input must be an object");
    }
    if (!["evidence", "question", "constraint"].includes(input.kind)) {
      throw new DecisionError("INVALID_ARGUMENT", "inquiry.kind is invalid");
    }
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    if (!["pending", "decided"].includes(value.status)) {
      throw new DecisionError(
        "DECISION_NOT_OPEN",
        "Inquiries are only accepted for pending or decided Decisions",
        409,
      );
    }
    const timestamp = this.now();
    const inquiry = {
      id: `inq-${randomUUID()}`,
      kind: input.kind,
      message: requiredText(input.message, "message", 4000),
      at: timestamp,
      deliveryStatus: "queued",
    };
    const updated = {
      ...value,
      updatedAt: timestamp,
      inquiries: [...(Array.isArray(value.inquiries) ? value.inquiries : []), inquiry],
    };
    validateRecord(updated);
    await this.table.put(id, updated);
    return clone(updated);
  }

  /**
   * Mark one queued inquiry as delivered after an idle push or a pull.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @param {string} inquiryId
   * @param {string} timestamp
   * @returns {Promise<object>}
   */
  async markInquiryDelivered(workspaceId, decisionId, inquiryId, timestamp) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    const inquiries = Array.isArray(value.inquiries) ? value.inquiries : [];
    const index = inquiries.findIndex((inquiry) => inquiry.id === inquiryId);
    if (index < 0) {
      throw new DecisionError("INQUIRY_NOT_FOUND", "Inquiry not found on this Decision", 404);
    }
    if (inquiries[index].deliveryStatus === "delivered") return clone(value);
    const updated = {
      ...value,
      updatedAt: timestamp,
      inquiries: inquiries.map((inquiry, inquiryIndex) =>
        inquiryIndex === index
          ? { ...inquiry, deliveryStatus: "delivered", deliveredAt: timestamp }
          : inquiry,
      ),
    };
    validateRecord(updated);
    await this.table.put(id, updated);
    return clone(updated);
  }

  /**
   * Append an Agent execution update to an already-decided Decision. This is
   * metadata: it never changes the owner's response, revision, or delivery.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @param {{ status: 'in_progress'|'completed'|'deviated'|'failed', summary: string, links?: Array<{ label: string, url?: string }> }} input
   * @returns {Promise<object>}
   */
  async recordOutcome(workspaceId, decisionId, input) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    if (input === null || typeof input !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", "outcome input must be an object");
    }
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    if (value.status !== "decided") {
      throw new DecisionError(
        "DECISION_NOT_DECIDED",
        "Execution can only be recorded for a decided Decision",
        409,
      );
    }
    if (!["in_progress", "completed", "deviated", "failed"].includes(input.status)) {
      throw new DecisionError("INVALID_ARGUMENT", "outcome.status is invalid");
    }
    const summary = requiredText(input.summary, "summary", 4000);
    const links = normalizeOutcomeLinks(input.links);
    const timestamp = this.now();
    const updated = {
      ...value,
      updatedAt: timestamp,
      outcomes: [
        ...(Array.isArray(value.outcomes) ? value.outcomes : []),
        {
          status: input.status,
          summary,
          ...(links === undefined ? {} : { links }),
          at: timestamp,
          decisionRevision: value.revision,
        },
      ],
    };
    validateRecord(updated);
    await this.table.put(id, updated);
    return clone(updated);
  }

  /**
   * Correct an already-decided Decision by appending history and replacing the
   * current response. This is not a silent undo: previous selections remain in
   * `corrections`, and the revision increases.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @param {{ optionId: string, reason?: string, expectedRevision?: number }} input
   * @returns {Promise<object>}
   */
  async correct(workspaceId, decisionId, input) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    if (input === null || typeof input !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", "correction input must be an object");
    }
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    if (value.status !== "decided") {
      throw new DecisionError(
        "DECISION_NOT_DECIDED",
        "Only a decided Decision can be corrected",
        409,
      );
    }
    if (input.expectedRevision !== undefined) {
      if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
        throw new DecisionError(
          "INVALID_ARGUMENT",
          "expectedRevision must be a non-negative integer",
        );
      }
      if (input.expectedRevision !== value.revision) {
        throw new DecisionError(
          "DECISION_REVISION_CONFLICT",
          `Decision is at revision ${value.revision}, not ${input.expectedRevision}`,
          409,
        );
      }
    }
    const reason = optionalText(input.reason, "reason", 2000);
    const timestamp = this.now();
    const revision = value.revision + 1;
    let updated;
    if ((value.kind ?? "choice") === "parameter") {
      if (value.parameter === undefined) {
        throw new DecisionError("INVALID_ARGUMENT", "parameter decision has no parameter spec");
      }
      const previousValue = value.response?.value;
      if (previousValue === undefined) {
        throw new DecisionError("DECISION_NOT_DECIDED", "Decision has no current response", 409);
      }
      const numericValue = requiredNumber(input.value, "value");
      validateParameterValue(numericValue, value.parameter);
      if (numericValue === previousValue) {
        throw new DecisionError(
          "DECISION_VALUE_UNCHANGED",
          "The parameter value did not change",
          400,
        );
      }
      updated = {
        ...value,
        status: "decided",
        revision,
        updatedAt: timestamp,
        response: {
          value: numericValue,
          ...(reason === undefined ? {} : { comment: reason }),
          at: timestamp,
        },
        corrections: [
          ...(Array.isArray(value.corrections) ? value.corrections : []),
          {
            previousValue,
            value: numericValue,
            ...(reason === undefined ? {} : { reason }),
            at: timestamp,
            revision,
          },
        ],
      };
    } else {
      const optionId = requiredText(input.optionId, "optionId", 64);
      const option = value.options.find((candidate) => candidate.id === optionId);
      if (option === undefined) {
        throw new DecisionError(
          "DECISION_OPTION_NOT_FOUND",
          "Option not found on this Decision",
          400,
        );
      }
      const previousOptionId = value.response?.optionId;
      if (previousOptionId === undefined) {
        throw new DecisionError("DECISION_NOT_DECIDED", "Decision has no current response", 409);
      }
      if (previousOptionId === optionId) {
        throw new DecisionError(
          "DECISION_OPTION_UNCHANGED",
          "The selected option did not change",
          400,
        );
      }
      updated = {
        ...value,
        status: "decided",
        revision,
        updatedAt: timestamp,
        response: {
          optionId,
          ...(reason === undefined ? {} : { comment: reason }),
          at: timestamp,
        },
        corrections: [
          ...(Array.isArray(value.corrections) ? value.corrections : []),
          {
            previousOptionId,
            optionId,
            ...(reason === undefined ? {} : { reason }),
            at: timestamp,
            revision,
          },
        ],
      };
    }
    validateRecord(updated);
    await this.table.put(id, updated);
    return clone(updated);
  }

  /**
   * Archive or restore a terminal Decision. Archive is metadata, not a decision
   * state change: status and revision stay stable and no Agent notification is
   * emitted. Pending decisions must be withdrawn instead.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @param {boolean} archived
   * @returns {Promise<object>}
   */
  async setArchived(workspaceId, decisionId, archived) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    if (typeof archived !== "boolean") {
      throw new DecisionError("INVALID_ARGUMENT", "archived must be a boolean");
    }
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    if (!["decided", "withdrawn", "dismissed"].includes(value.status)) {
      throw new DecisionError(
        "DECISION_STILL_PENDING",
        "Only a terminal Decision can be archived",
        409,
      );
    }
    const alreadyArchived = value.archivedAt !== undefined;
    if (archived === alreadyArchived) return clone(value);
    const timestamp = this.now();
    const updated = { ...value, updatedAt: timestamp };
    if (archived) {
      updated.archivedAt = timestamp;
      updated.archivedBy = "owner";
    } else {
      delete updated.archivedAt;
      delete updated.archivedBy;
    }
    validateRecord(updated);
    await this.table.put(id, updated);
    return clone(updated);
  }

  /**
   * Persist the outcome of notifying the source Agent. Notification failure must
   * never roll back the owner's response/withdrawal, so this is a separate write.
   * @param {string} workspaceId
   * @param {string} decisionId
   * @param {{ status: 'queued'|'delivered'|'offline'|'failed', at?: string, pulledAt?: string, sessionId?: string, error?: string }} delivery
   * @returns {Promise<object>}
   */
  async recordDelivery(workspaceId, decisionId, delivery) {
    const workspace = requiredWorkspaceId(workspaceId);
    const id = requiredId(decisionId, "decisionId");
    if (delivery === null || typeof delivery !== "object") {
      throw new DecisionError("INVALID_ARGUMENT", "delivery must be an object");
    }
    if (!["queued", "delivered", "offline", "failed"].includes(delivery.status)) {
      throw new DecisionError("INVALID_ARGUMENT", "delivery.status is invalid");
    }
    const value = this.table.get(id);
    if (value === null || typeof value !== "object" || value.workspaceId !== workspace) {
      throw new DecisionError("DECISION_NOT_FOUND", "Decision not found in this workspace", 404);
    }
    const timestamp = this.now();
    const sessionId = optionalText(delivery.sessionId, "delivery.sessionId", 200);
    const error = optionalText(delivery.error, "delivery.error", 4000);
    const pulledAt = optionalText(delivery.pulledAt, "delivery.pulledAt", 100);
    const updated = {
      ...value,
      delivery: {
        status: delivery.status,
        at: timestamp,
        ...(pulledAt === undefined ? {} : { pulledAt }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(error === undefined ? {} : { error }),
      },
      // Notification metadata is not a decision-state change; revision stays
      // stable so the follow-up's "revision N" names the same state the record
      // exposes. Only owner actions (respond/withdraw/correct) advance it.
      updatedAt: timestamp,
    };
    validateRecord(updated);
    await this.table.put(id, updated);
    return clone(updated);
  }

  /**
   * Count decisions with a queued terminal result or queued inquiry for one
   * Agent session, across workspaces. Used only for the idle wake-up nudge.
   * @param {string} sourceSessionId
   * @returns {number}
   */
  countQueuedDeliveries(sourceSessionId) {
    const sessionId = requiredText(sourceSessionId, "sourceSessionId", 200);
    let count = 0;
    for (const [, value] of this.table.entries()) {
      if (value === null || typeof value !== "object") continue;
      if (value.source?.sessionId !== sessionId) continue;
      const terminalQueued = ["queued", "offline"].includes(value.delivery?.status);
      const inquiryQueued = (value.inquiries ?? []).some(
        (inquiry) => inquiry.deliveryStatus === "queued",
      );
      if (terminalQueued || inquiryQueued) count += 1;
    }
    return count;
  }

  /**
   * Pull queued terminal results for one Agent at a safe point. This is the
   * asynchronous replacement for push follow-ups: an idle or busy Agent is never
   * woken by this call; the Agent asks when it is ready.
   * @param {string} workspaceId
   * @param {string} sourceSessionId
   * @param {number} limit
   * @returns {Promise<object[]>}
   */
  async pullQueuedDeliveries(workspaceId, sourceSessionId, limit = 20) {
    const workspace = requiredWorkspaceId(workspaceId);
    const sessionId = requiredText(sourceSessionId, "sourceSessionId", 200);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new DecisionError("INVALID_ARGUMENT", "limit must be an integer between 1 and 50");
    }
    const candidates = [];
    for (const [, value] of this.table.entries()) {
      if (value === null || typeof value !== "object") continue;
      if (value.workspaceId !== workspace) continue;
      if (value.source?.sessionId !== sessionId) continue;
      const hasTerminal = ["queued", "offline"].includes(value.delivery?.status);
      const hasInquiry = (value.inquiries ?? []).some(
        (inquiry) => inquiry.deliveryStatus === "queued",
      );
      if (hasTerminal || hasInquiry) candidates.push(value);
    }
    candidates.sort((left, right) => {
      const byCreated = String(left.createdAt).localeCompare(String(right.createdAt));
      return byCreated !== 0 ? byCreated : String(left.id).localeCompare(String(right.id));
    });
    const selected = candidates.slice(0, limit);
    const timestamp = this.now();
    const results = [];
    for (const value of selected) {
      const hasTerminal = ["queued", "offline"].includes(value.delivery?.status);
      const updated = {
        ...value,
        ...(hasTerminal
          ? {
              delivery: {
                ...value.delivery,
                status: "delivered",
                pulledAt: timestamp,
              },
            }
          : {}),
        ...(Array.isArray(value.inquiries)
          ? {
              inquiries: value.inquiries.map((inquiry) =>
                inquiry.deliveryStatus === "queued"
                  ? { ...inquiry, deliveryStatus: "delivered", deliveredAt: timestamp }
                  : inquiry,
              ),
            }
          : {}),
        updatedAt: timestamp,
      };
      validateRecord(updated);
      await this.table.put(value.id, updated);
      results.push(clone(updated));
    }
    return results;
  }
}
