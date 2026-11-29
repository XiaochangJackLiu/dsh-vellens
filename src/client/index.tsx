/**
 * D2-B/D6 Client: real workspace Inbox in the native right Sidebar.
 *
 * D6 uses a custom React editorial renderer for Decision Cards. A2UI remains a
 * Host-side optional content protocol, but the primary card no longer loads the
 * A2UI runtime in the browser.
 */
import React, { useCallback, useEffect, useRef, useState } from "react";

type RequireFn = (id: string) => unknown;
type Priority = "P0" | "P1" | "P2" | "P3";
type DecisionStatus = "pending" | "decided" | "dismissed" | "withdrawn";
type DeliveryStatus = "queued" | "delivered" | "offline" | "failed";
type DecisionKind = "choice" | "confirm" | "parameter" | "review";

interface DecisionDelivery {
  status: DeliveryStatus;
  at: string;
  pulledAt?: string;
  sessionId?: string;
  error?: string;
}

interface DecisionOption {
  id: string;
  label: string;
  description?: string;
  impact?: string;
  risk?: string;
}

interface DecisionEvidence {
  verified?: string[];
  assumptions?: string[];
  openQuestions?: string[];
}

interface DecisionSource {
  label: string;
  url?: string;
  detail?: string;
}

interface DecisionParameter {
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit?: string;
  label?: string;
}

interface DecisionCorrection {
  previousOptionId?: string;
  optionId?: string;
  previousValue?: number;
  value?: number;
  reason?: string;
  at: string;
  revision: number;
}

interface DecisionOutcome {
  status: "in_progress" | "completed" | "deviated" | "failed";
  summary: string;
  links?: Array<{ label: string; url?: string }>;
  at: string;
  decisionRevision: number;
}

interface DecisionInquiry {
  id: string;
  kind: "evidence" | "question" | "constraint";
  message: string;
  at: string;
  deliveryStatus: "queued" | "delivered";
  deliveredAt?: string;
}

interface DecisionReopening {
  previousOptionId?: string;
  previousValue?: number;
  previousComment?: string;
  reason?: string;
  at: string;
  revision: number;
}

interface DecisionRelation {
  type: "caused_by" | "depends_on" | "supersedes" | "related";
  decisionId: string;
}

interface DecisionStateChange {
  id: string;
  at: string;
  summary: string;
  commit?: string;
  files?: Array<{
    path: string;
    change: "added" | "modified" | "deleted";
    sha?: string;
  }>;
  decisionRevision: number;
}

interface DecisionRecord {
  schemaVersion: 1;
  id: string;
  workspaceId: string;
  title: string;
  question: string;
  context?: string;
  kind?: DecisionKind;
  parentDecisionId?: string;
  relations?: DecisionRelation[];
  options: DecisionOption[];
  parameter?: DecisionParameter;
  recommendedOptionId?: string;
  rationale?: string[];
  evidence?: DecisionEvidence;
  sources?: DecisionSource[];
  recommendation?: string;
  priority: Priority;
  blocking: boolean;
  status: DecisionStatus;
  revision: number;
  createdAt: string;
  updatedAt: string;
  source?: { sessionId?: string; workspacePath?: string };
  response?: { optionId?: string; value?: number; comment?: string; at: string };
  withdrawal?: { reason?: string; at: string };
  corrections?: DecisionCorrection[];
  outcomes?: DecisionOutcome[];
  inquiries?: DecisionInquiry[];
  reopenings?: DecisionReopening[];
  stateChanges?: DecisionStateChange[];
  archivedAt?: string;
  archivedBy?: "owner";
  delivery?: DecisionDelivery;
}

interface WorkspaceView {
  workspaceId: string;
  title: string;
  sessionIds: readonly string[];
}

interface WorkspaceSnapshot {
  items: readonly WorkspaceView[];
  state?: string;
  phase?: string;
}

type UseWorkspaces = <T>(selector: (snapshot: WorkspaceSnapshot) => T) => T;

interface InboxTabProps {
  sessionId?: string;
  useWorkspaces?: UseWorkspaces;
}

interface ClientDefinition {
  inject: string[];
  apply(ctx: ClientContext): void;
}

interface ClientContext {
  slots: {
    inject(key: string, callback: () => unknown): unknown;
    register(options: Record<string, unknown>, component: unknown): unknown;
  };
  sidebarRight: {
    openTab(kind: string, options?: Record<string, unknown>): void;
  };
  sidebarRightTabs: {
    register(definition: Record<string, unknown>): () => void;
  };
  layout: {
    selectPanel(panelId: string | null): void;
  };
  effect(fn: () => unknown): void;
}

const CSS = `
.di-inbox{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base,#fbfbfa);color:var(--dsw-alias-label-primary,#1f2328);font-family:inherit}
.di-inbox-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:14px 12px 10px;border-bottom:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-inbox-title{font-size:14px;font-weight:650;line-height:1.4}
.di-inbox-sub{margin-top:2px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#5f6670);overflow-wrap:anywhere}
.di-scope-badge{display:inline-block;margin-left:2px;padding:0 5px;border:1px solid var(--dsw-alias-border-l1,#e2e4e8);border-radius:999px;font-size:10px;line-height:1.6;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-inbox-actions{display:flex;align-items:center;gap:6px;flex:none}
.di-inbox-body{flex:1;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:8px}
.di-filters{display:flex;flex-direction:column;gap:6px;padding:0 0 2px}
.di-search{width:100%;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1,#d9dde3);border-radius:8px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;line-height:1.4;padding:7px 9px}
.di-search:focus{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:1px}
.di-filter-row{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.di-filter-select{max-width:100%;border:1px solid var(--dsw-alias-border-l1,#d9dde3);border-radius:7px;background:var(--dsw-alias-bg-base,#fbfbfa);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:11px;line-height:1.4;padding:4px 6px}
.di-filter-select:focus{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:1px}
.di-filter-count{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-tertiary,#7b8491);white-space:nowrap}
.di-inbox-center{min-height:160px;display:flex;align-items:center;justify-content:center;padding:20px 14px;font-size:13px;line-height:1.7;color:var(--dsw-alias-label-secondary,#5f6670);text-align:center}
.di-error{color:var(--dsw-alias-state-error-primary,#b42318);white-space:pre-wrap}
.di-decision{appearance:none;width:100%;display:flex;flex-direction:column;gap:6px;border:1px solid var(--dsw-alias-border-l1,#e2e4e8);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;font:inherit;text-align:left;padding:11px 12px;cursor:pointer}
.di-decision:hover{border-color:var(--dsw-alias-border-l2,#b9bfc8);background:var(--dsw-alias-interactive-bg-hover,#f6f7f8)}
.di-decision:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:2px}
.di-decision-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.di-decision-title{font-size:13px;font-weight:650;line-height:1.45;overflow-wrap:anywhere}
.di-decision-question{margin-top:1px;font-size:12px;line-height:1.55;color:var(--dsw-alias-label-secondary,#5f6670);overflow-wrap:anywhere}
.di-decision-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-badge{display:inline-flex;align-items:center;border-radius:999px;padding:1px 7px;font-size:10px;line-height:1.6;font-weight:500;border:1px solid transparent;white-space:nowrap}
.di-priority-P0,.di-priority-P1{color:var(--dsw-alias-state-error-primary,#b42318);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#b42318) 9%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#b42318) 24%,transparent)}
.di-priority-P2,.di-priority-P3{color:var(--dsw-alias-label-secondary,#5f6670);background:var(--dsw-alias-bg-layer-2,#f6f7f8);border-color:var(--dsw-alias-border-l1,#e2e4e8)}
.di-badge-blocking{color:var(--dsw-alias-state-warn-primary,#9a6700);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#9a6700) 9%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary,#9a6700) 24%,transparent)}
.di-badge-decided{color:var(--dsw-alias-state-success-primary,#1a7f37);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 9%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 24%,transparent)}
.di-badge-withdrawn{color:var(--dsw-alias-label-secondary,#5f6670);background:var(--dsw-alias-bg-layer-2,#f6f7f8);border-color:var(--dsw-alias-border-l1,#e2e4e8)}
.di-badge-archived{color:var(--dsw-alias-label-tertiary,#7b8491);background:var(--dsw-alias-bg-layer-2,#f6f7f8);border-color:var(--dsw-alias-border-l1,#e2e4e8)}
.di-delivery{margin-top:2px;padding:7px 9px;border-radius:8px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#5f6670);background:var(--dsw-alias-bg-layer-2,#f6f7f8);overflow-wrap:anywhere}
.di-delivery-ok{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.di-delivery-bad{color:var(--dsw-alias-state-error-primary,#b42318)}
.di-outcome{display:flex;flex-direction:column;gap:6px;padding-top:7px;border-top:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-outcome-links{display:flex;flex-wrap:wrap;gap:8px;font-size:12px;line-height:1.5}
.di-outcome-links a{color:var(--dsw-alias-brand-primary,#2f6f64);text-decoration:none}
.di-outcome-links a:hover{text-decoration:underline}
.di-outcome-history{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#5f6670)}
.di-withdraw{display:flex;flex-direction:column;gap:6px;padding-top:4px;border-top:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-reopen{display:flex;flex-direction:column;gap:6px;padding-top:4px;border-top:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-withdraw-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.di-withdraw-input{flex:1;min-width:120px;border:1px solid var(--dsw-alias-border-l1,#d9dde3);border-radius:8px;background:var(--dsw-alias-bg-base,#fbfbfa);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;line-height:1.4;padding:6px 8px}
.di-withdraw-input:focus{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:1px}
.di-withdraw-note{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-corrections{display:flex;flex-direction:column;gap:4px;padding-top:4px;border-top:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-corrections-title{font-size:11px;font-weight:600;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-correction{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary,#5f6670);overflow-wrap:anywhere}
.di-correct{display:flex;flex-direction:column;gap:6px;padding-top:4px;border-top:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-correct-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.di-select{min-width:130px;max-width:100%;border:1px solid var(--dsw-alias-border-l1,#d9dde3);border-radius:8px;background:var(--dsw-alias-bg-base,#fbfbfa);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;line-height:1.4;padding:6px 8px}
.di-select:focus{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:1px}
.di-correct-note{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-archive{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding-top:4px;border-top:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-check{display:inline-flex;align-items:center;gap:4px;font-size:11px;line-height:1.4;color:var(--dsw-alias-label-secondary,#5f6670);white-space:nowrap}
.di-check input{width:12px;height:12px;margin:0;accent-color:var(--dsw-alias-brand-primary,#2f6f64)}
.di-back{appearance:none;display:inline-flex;align-items:center;gap:4px;width:fit-content;border:0;background:transparent;color:var(--dsw-alias-label-secondary,#5f6670);font:inherit;font-size:12px;padding:2px 0 8px;cursor:pointer}
.di-back:hover{color:var(--dsw-alias-label-primary,#1f2328)}
.di-back:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:2px;border-radius:4px}
.di-detail{display:flex;flex-direction:column;gap:10px;min-width:0}
.di-detail-title{font-size:14px;font-weight:650;line-height:1.45;overflow-wrap:anywhere}
.di-detail-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-ed{display:flex;flex-direction:column;gap:18px;max-width:760px;padding:2px 2px 28px}
.di-ed-header{display:flex;flex-direction:column;gap:8px}
.di-ed-eyebrow{font-size:10px;line-height:1.4;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-ed-record-id{margin-left:7px;font-family:Consolas,"Cascadia Mono",monospace;font-size:9px;letter-spacing:0;font-weight:400;text-transform:none;overflow-wrap:anywhere}
.di-ed-title{margin:0;font-size:21px;line-height:1.32;font-weight:650;letter-spacing:-.015em;color:var(--dsw-alias-label-primary,#1f2328)}
.di-ed-question{margin:0;font-size:14px;line-height:1.7;color:var(--dsw-alias-label-secondary,#5f6670);overflow-wrap:anywhere}
.di-ed-meta{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:11px;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-ed-section-label{font-size:10px;line-height:1.4;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-ed-recommendation{display:flex;flex-direction:column;gap:7px;padding:14px 15px;border-left:2px solid var(--dsw-alias-brand-primary,#2f6f64);border-radius:0 10px 10px 0;background:color-mix(in srgb,var(--dsw-alias-brand-primary,#2f6f64) 5%,var(--dsw-alias-bg-layer-1,#fff))}
.di-ed-rec-option{font-size:15px;font-weight:650;line-height:1.4}
.di-ed-rec-text{margin:0;font-size:12px;line-height:1.65;color:var(--dsw-alias-label-secondary,#5f6670)}
.di-ed-reasons{margin:2px 0 0;padding-left:18px;display:flex;flex-direction:column;gap:3px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#5f6670)}
.di-ed-options{display:flex;flex-direction:column;gap:0;border-top:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-condition{display:flex;flex-direction:column;gap:5px}
.di-condition-label{font-size:10px;line-height:1.4;font-weight:600;letter-spacing:.09em;text-transform:uppercase;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-condition-input{width:100%;box-sizing:border-box;min-height:54px;resize:vertical;border:1px solid var(--dsw-alias-border-l1,#d9dde3);border-radius:8px;background:var(--dsw-alias-bg-base,#fbfbfa);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;line-height:1.55;padding:7px 9px}
.di-condition-input:focus{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:1px}
.di-condition-input:disabled{opacity:.6}
.di-inquiry-form{display:flex;flex-direction:column;gap:6px}
.di-inquiry-form .di-select{width:100%;box-sizing:border-box}
.di-inquiry-form .di-condition-input{min-height:60px}
.di-inquiry-history{display:flex;flex-direction:column;gap:7px;margin-bottom:9px}
.di-inquiry-item{padding:7px 8px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,#f6f7f8);font-size:12px;line-height:1.6;overflow-wrap:anywhere}
.di-inquiry-meta{margin-bottom:2px;font-size:10px;line-height:1.4;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-graph-line{display:flex;flex-wrap:wrap;gap:5px;font-size:12px;line-height:1.6}
.di-relation{display:inline-flex;gap:3px;align-items:baseline}
.di-linked-outcome{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-state-changes{display:flex;flex-direction:column;gap:9px;margin-top:8px}
.di-state-section-label{margin-top:8px}
.di-state-empty{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-linked-state-changes{display:flex;flex-direction:column;gap:7px;margin-top:10px;padding-top:8px;border-top:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-linked-decision-title{margin-bottom:2px;font-size:11px;line-height:1.5;font-weight:600;color:var(--dsw-alias-label-secondary,#5f6670)}
.di-state-change{padding:7px 8px;border-radius:8px;background:var(--dsw-alias-bg-layer-2,#f6f7f8);font-size:12px;line-height:1.6}
.di-state-change-summary{font-weight:500}
.di-state-change-meta{display:flex;flex-wrap:wrap;gap:8px;color:var(--dsw-alias-label-tertiary,#7b8491);font-size:10px;line-height:1.5}
.di-state-files{margin:4px 0 0;padding-left:16px;display:flex;flex-direction:column;gap:2px}
.di-file-change{display:inline-block;min-width:28px;margin-right:5px;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-parameter{display:flex;flex-direction:column;gap:8px;padding:13px 14px;border:1px solid var(--dsw-alias-border-l1,#e2e4e8);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff)}
.di-parameter-value{font-size:22px;line-height:1.2;font-weight:650;letter-spacing:-.01em;color:var(--dsw-alias-label-primary,#1f2328)}
.di-parameter-range{width:100%;accent-color:var(--dsw-alias-brand-primary,#2f6f64)}
.di-parameter-row{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
.di-parameter-number{width:100px;border:1px solid var(--dsw-alias-border-l1,#d9dde3);border-radius:8px;background:var(--dsw-alias-bg-base,#fbfbfa);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;line-height:1.4;padding:6px 8px}
.di-parameter-number:focus{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:1px}
.di-c1-summary{display:flex;flex-direction:column;gap:16px}
.di-c1-selection{padding:13px 14px;border:1px solid var(--dsw-alias-border-l1,#e2e4e8);border-radius:10px;background:color-mix(in srgb,var(--dsw-alias-brand-primary,#2f6f64) 4%,var(--dsw-alias-bg-layer-1,#fff))}
.di-c1-selection-value{margin-top:4px;font-size:16px;line-height:1.55;font-weight:600;overflow-wrap:anywhere}
.di-c1-selection-note{margin-top:6px;font-size:11px;line-height:1.65;color:var(--dsw-alias-label-secondary,#5f6670);overflow-wrap:anywhere}
.di-c1-state-grid{display:grid;grid-template-columns:1fr 1fr;gap:0;padding:0 0 14px;border-bottom:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-c1-state-cell{padding-right:13px;min-width:0}
.di-c1-state-cell + .di-c1-state-cell{padding-left:16px;border-left:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-c1-state-value{margin-top:5px;font-size:12px;line-height:1.5;font-weight:600}
.di-c1-tone-ok{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.di-c1-tone-warn{color:var(--dsw-alias-state-warn-primary,#9a6700)}
.di-c1-tone-bad{color:var(--dsw-alias-state-error-primary,#b42318)}
.di-c1-state-caption{margin-top:4px;font-size:10px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#7b8491);overflow-wrap:anywhere}
.di-c1-execution-note{margin:-6px 0 0;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary,#5f6670);overflow-wrap:anywhere}
.di-c1-own-changes,.di-c1-relations{display:flex;flex-direction:column;gap:8px}
.di-c1-section-heading{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.di-c1-section-heading h2{margin:0;font-size:12px;line-height:1.6;font-weight:650}
.di-c1-section-heading span{font-size:10px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491);white-space:nowrap}
.di-c1-empty-change{padding:12px 13px;border:1px dashed var(--dsw-alias-border-l1,#d9dde3);border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);font-size:12px;line-height:1.6}
.di-c1-empty-change p{margin:5px 0 0;font-size:11px;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-c1-change{padding:12px 13px;border:1px solid var(--dsw-alias-border-l1,#e2e4e8);border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff)}
.di-c1-change-summary{font-size:12px;line-height:1.7;font-weight:500;overflow-wrap:anywhere}
.di-c1-change-meta{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px;font-size:10px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-c1-inline-details{margin-top:9px}
.di-c1-change-entry + .di-c1-change-entry{margin-top:11px;padding-top:10px;border-top:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-c1-muted{font-size:11px;line-height:1.6;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-c1-relations-at{margin:0;font-size:11px;line-height:1.6;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-c1-relation{appearance:none;width:100%;display:flex;flex-direction:column;gap:3px;border:1px solid var(--dsw-alias-border-l1,#e2e4e8);border-radius:9px;background:var(--dsw-alias-bg-layer-1,#fff);color:inherit;font:inherit;text-align:left;padding:10px 11px;cursor:pointer}
.di-c1-relation:hover{border-color:var(--dsw-alias-border-l2,#b9bfc8);background:var(--dsw-alias-interactive-bg-hover,#f6f7f8)}
.di-c1-relation:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:2px}
.di-c1-relation-top{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:10px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-c1-relation-top > span:last-child{display:inline-flex;align-items:center;justify-content:flex-end;gap:7px;flex-wrap:wrap}
.di-c1-relation-scope{color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-c1-outside{color:var(--dsw-alias-state-warn-primary,#9a6700)}
.di-c1-relation-loading,.di-c1-relation-error{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-c1-relation-error{color:var(--dsw-alias-state-warn-primary,#9a6700)}
.di-c1-relation-title{font-size:12px;line-height:1.55;font-weight:600;overflow-wrap:anywhere}
.di-c1-relation-result{font-size:11px;line-height:1.55;color:var(--dsw-alias-label-secondary,#5f6670);overflow-wrap:anywhere}
.di-c1-relation-meta{font-size:10px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-c1-error-actions{display:flex;gap:7px;justify-content:center;margin-top:12px}
.di-readonly-scope{display:inline-flex;width:fit-content;padding:2px 7px;border:1px solid var(--dsw-alias-border-l1,#e2e4e8);border-radius:999px;font-size:10px;line-height:1.5;color:var(--dsw-alias-label-tertiary,#7b8491);background:var(--dsw-alias-bg-layer-2,#f6f7f8)}
.di-ed-options .di-ed-section-label{padding:10px 0 2px}
.di-ed-option{display:flex;align-items:flex-start;gap:11px;padding:13px 0;border-bottom:1px solid var(--dsw-alias-border-l1,#e2e4e8)}
.di-ed-option-recommended .di-ed-option-label{color:var(--dsw-alias-label-primary,#1f2328)}
.di-ed-option-selected{background:color-mix(in srgb,var(--dsw-alias-brand-primary,#2f6f64) 4%,transparent)}
.di-ed-option-marker{flex:none;display:inline-flex;align-items:center;justify-content:center;width:19px;height:19px;border-radius:50%;border:1px solid var(--dsw-alias-border-l1,#d9dde3);font-size:10px;font-weight:600;color:var(--dsw-alias-label-tertiary,#7b8491);margin-top:1px}
.di-ed-option-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.di-ed-option-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.di-ed-option-label{font-size:13px;font-weight:600;line-height:1.45}
.di-ed-option-desc{margin:0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#5f6670);overflow-wrap:anywhere}
.di-ed-option-facts{display:flex;flex-direction:column;gap:2px;font-size:11px;line-height:1.55;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-ed-fact-label{display:inline-block;margin-right:5px;font-weight:600;color:var(--dsw-alias-label-secondary,#5f6670)}
.di-pill{display:inline-flex;align-items:center;border-radius:999px;padding:1px 6px;font-size:9px;line-height:1.6;font-weight:500;white-space:nowrap;border:1px solid var(--dsw-alias-border-l1,#e2e4e8);color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-pill-selected{color:var(--dsw-alias-state-success-primary,#1a7f37);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 24%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 8%,transparent)}
.di-btn-primary{background:var(--dsw-alias-brand-primary,#2f6f64);border-color:var(--dsw-alias-brand-primary,#2f6f64);color:#fff}
.di-btn-primary:hover{background:var(--dsw-alias-brand-primary,#2f6f64);border-color:var(--dsw-alias-brand-primary,#2f6f64);opacity:.9}
.di-btn-primary:disabled{opacity:.55}
.di-disclosure{border-top:1px solid var(--dsw-alias-border-l1,#e2e4e8);padding-top:9px}
.di-disclosure summary{cursor:pointer;list-style:none;font-size:11px;line-height:1.5;font-weight:500;color:var(--dsw-alias-label-secondary,#5f6670)}
.di-disclosure summary::-webkit-details-marker{display:none}
.di-disclosure summary::before{content:'+';display:inline-block;width:12px;margin-right:5px;color:var(--dsw-alias-label-tertiary,#7b8491)}
.di-disclosure[open] summary::before{content:'−'}
.di-disclosure-body{padding:7px 0 2px 17px;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary,#5f6670);overflow-wrap:anywhere}
.di-disclosure-body p{margin:0}
.di-disclosure-body ul{margin:0;padding-left:16px;display:flex;flex-direction:column;gap:3px}
.di-evidence-group + .di-evidence-group{margin-top:10px}
.di-sources a{color:var(--dsw-alias-brand-primary,#2f6f64);text-decoration:none}
.di-sources a:hover{text-decoration:underline}
.di-ed-record{display:flex;flex-direction:column;gap:7px;padding:13px 14px;border:1px solid var(--dsw-alias-border-l1,#e2e4e8);border-radius:10px;background:var(--dsw-alias-bg-layer-1,#fff)}
.di-ed-record-line{font-size:13px;line-height:1.6;font-weight:500;overflow-wrap:anywhere}
.di-surface{display:flex;flex-direction:column;gap:10px;min-width:0;padding:14px;border:1px solid var(--dsw-alias-border-l1,#e2e4e8);border-radius:12px;background:var(--dsw-alias-bg-layer-1,#fff)}
.di-surface button{appearance:none;display:inline-flex;align-items:center;gap:6px;width:fit-content;max-width:100%;border:1px solid var(--dsw-alias-border-l1,#d9dde3);border-radius:8px;background:var(--dsw-alias-bg-layer-2,#f6f7f8);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13px;line-height:1.4;padding:7px 12px;cursor:pointer}
.di-surface button:hover{border-color:var(--dsw-alias-border-l2,#b9bfc8);background:var(--dsw-alias-bg-layer-1,#fff)}
.di-surface button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:2px}
.di-action{margin-top:2px;padding:8px 10px;border-radius:8px;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-success-primary,#1a7f37);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#1a7f37) 9%,transparent);overflow-wrap:anywhere}
.di-action-error{margin-top:2px;padding:8px 10px;border-radius:8px;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-error-primary,#b42318);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#b42318) 8%,transparent);overflow-wrap:anywhere}
.di-btn{appearance:none;border:1px solid var(--dsw-alias-border-l1,#d9dde3);border-radius:8px;background:var(--dsw-alias-bg-layer-2,#f6f7f8);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;line-height:1.4;padding:5px 9px;cursor:pointer}
.di-btn:hover{border-color:var(--dsw-alias-border-l2,#b9bfc8)}
.di-btn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#2f6f64);outline-offset:2px}
.di-btn:disabled{opacity:.55;cursor:default}
.di-page{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--dsw-alias-bg-base,#fbfbfa);color:var(--dsw-alias-label-primary,#1f2328);font-family:inherit}
.di-page-center{display:flex;align-items:center;justify-content:center;min-height:180px;padding:24px 16px;font-size:13px;line-height:1.7;color:var(--dsw-alias-label-secondary,#5f6670);text-align:center}
.di-panel{display:flex;flex-direction:column;gap:12px;height:100%;min-height:320px;box-sizing:border-box;overflow:auto;padding:14px 12px 24px;background:var(--dsw-alias-bg-base,#fbfbfa);color:var(--dsw-alias-label-primary,#1f2328);font-family:inherit}
.di-center{display:flex;align-items:center;justify-content:center;min-height:180px;padding:24px 16px;font-size:13px;line-height:1.7;color:var(--dsw-alias-label-secondary,#5f6670);text-align:center}
`;

let sidebarRight: ClientContext["sidebarRight"] | null = null;
let layout: ClientContext["layout"] | null = null;

function Style(): React.ReactElement {
  return <style>{CSS}</style>;
}

function openInboxTab(silent = false): boolean {
  if (!sidebarRight) return false;
  try {
    sidebarRight.openTab("decision-inbox", { revealIfOpened: true });
    return true;
  } catch (error) {
    if (!silent) console.warn("[decision-inbox] could not open the right sidebar tab", error);
    return false;
  }
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Accept", "application/json");
  if (init?.body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers,
  });
  const data = (await response.json().catch(() => null)) as {
    error?: { message?: string; code?: string };
  } | null;
  if (!response.ok) {
    throw new Error(data?.error?.message ?? `HTTP ${response.status}`);
  }
  return data as T;
}

function statusLabel(status: DecisionStatus): string {
  if (status === "pending") return "待决定";
  if (status === "decided") return "已决定";
  if (status === "withdrawn") return "已撤回";
  return "已关闭";
}

function deliveryLabel(delivery: DecisionDelivery | undefined): string | undefined {
  if (delivery === undefined) return undefined;
  if (delivery.status === "queued") return "等待 Agent 在安全边界取走，不会打断当前任务";
  if (delivery.status === "delivered") return "Agent 已取走";
  if (delivery.status === "offline") return "等待 Agent 取走（旧离线结果）";
  return `通知失败：${delivery.error ?? "unknown"}`;
}

function outcomeLabel(status: DecisionOutcome["status"]): string {
  if (status === "in_progress") return "执行中";
  if (status === "completed") return "已完成";
  if (status === "deviated") return "偏离原决策";
  return "执行失败";
}

function inquiryKindLabel(kind: DecisionInquiry["kind"]): string {
  if (kind === "evidence") return "证据/补充";
  if (kind === "question") return "追问";
  return "新增约束";
}

function relationLabel(type: DecisionRelation["type"]): string {
  if (type === "caused_by") return "由…引起";
  if (type === "depends_on") return "依赖";
  if (type === "supersedes") return "取代";
  return "相关";
}

function fileChangeLabel(change: "added" | "modified" | "deleted"): string {
  if (change === "added") return "新增";
  if (change === "modified") return "修改";
  return "删除";
}

function decisionOutcomeSummary(decision: DecisionRecord): string {
  if (decision.status === "pending") return "待决定";
  if (decision.status === "withdrawn") return "已撤回";
  if (decision.status === "dismissed") return "已关闭";
  if (decision.response?.value !== undefined) {
    return `已决定：${decision.response.value}${decision.parameter?.unit === undefined ? "" : ` ${decision.parameter.unit}`}`;
  }
  const option = decision.options.find((candidate) => candidate.id === decision.response?.optionId);
  return option === undefined ? "已决定" : `已决定：${option.label}`;
}

function selectedResult(decision: DecisionRecord): string {
  if (decision.response?.value !== undefined) {
    return `${decision.response.value}${decision.parameter?.unit === undefined ? "" : ` ${decision.parameter.unit}`}`;
  }
  const option = decision.options.find((candidate) => candidate.id === decision.response?.optionId);
  return option?.label ?? "未提供可读选择";
}

interface DeliveryReadout {
  label: string;
  detail: string;
  tone: "" | "ok" | "warn" | "bad";
}

function deliveryReadout(decision: DecisionRecord): DeliveryReadout {
  if (decision.status === "pending") {
    return { label: "决定后通知", detail: "当前尚未产生决定结果", tone: "" };
  }
  const delivery = decision.delivery;
  if (delivery === undefined) {
    return { label: "未记录投递状态", detail: "无法由此判断执行进度", tone: "" };
  }
  if (delivery.status === "queued") {
    return { label: "等待 Agent 取走", detail: "在安全边界读取，不打断当前任务", tone: "warn" };
  }
  if (delivery.status === "offline") {
    return { label: "等待会话恢复", detail: "决定已保留，尚未送达", tone: "warn" };
  }
  if (delivery.status === "failed") {
    return { label: "投递失败", detail: "决定已保留，需要核对投递原因", tone: "bad" };
  }
  if ((delivery.status as string) !== "delivered") {
    return { label: "未识别的投递状态", detail: "不推断执行进度", tone: "" };
  }
  if (delivery.pulledAt !== undefined) {
    return {
      label: "Agent 已取走",
      detail: `${delivery.pulledAt} · 会话已消费决定结果`,
      tone: "ok",
    };
  }
  return { label: "通知已送达", detail: `${delivery.at} · 不等于执行完成`, tone: "ok" };
}

interface ExecutionReadout {
  label: string;
  detail: string;
  tone: "" | "ok" | "warn" | "bad";
  outcome?: DecisionOutcome;
}

function executionReadout(decision: DecisionRecord): ExecutionReadout {
  if (decision.status === "pending") {
    return { label: "等待决定", detail: "尚未开始本项执行", tone: "" };
  }
  const outcome = (decision.outcomes ?? [])
    .filter((candidate) => candidate.decisionRevision === decision.revision)
    .at(-1);
  if (outcome === undefined) {
    return {
      label: "暂无当前版本反馈",
      detail: "不从送达状态推断执行完成",
      tone: "",
    };
  }
  const labels: Record<DecisionOutcome["status"], string> = {
    in_progress: "执行中",
    completed: "已完成",
    deviated: "有偏离",
    failed: "执行失败",
  };
  return {
    label: labels[outcome.status] ?? "未知执行反馈",
    detail: `${outcome.at} · 对应 r${outcome.decisionRevision}`,
    tone: outcome.status === "completed" ? "ok" : outcome.status === "failed" ? "bad" : "warn",
    outcome,
  };
}

function currentStateChanges(decision: DecisionRecord): DecisionStateChange[] {
  return (decision.stateChanges ?? []).filter(
    (change) => change.decisionRevision === decision.revision,
  );
}

function shortCommit(commit: string | undefined): string {
  return commit === undefined ? "" : commit.slice(0, 7);
}

function priorityLabel(priority: Priority, blocking: boolean): string {
  return `${priority}${blocking ? " · 阻塞" : ""}`;
}

function decisionMeta(decision: DecisionRecord): React.ReactElement {
  return (
    <div className="di-decision-meta">
      <span className={`di-badge di-priority-${decision.priority}`}>
        {priorityLabel(decision.priority, decision.blocking)}
      </span>
      <span
        className={`di-badge ${decision.status === "decided" ? "di-badge-decided" : decision.status === "withdrawn" ? "di-badge-withdrawn" : ""}`}
      >
        {statusLabel(decision.status)}
      </span>
      {decision.archivedAt !== undefined && (
        <span className="di-badge di-badge-archived">已归档</span>
      )}
      <span>
        {decision.parameter === undefined ? `${decision.options.length} 个选项` : "参数决策"}
      </span>
    </div>
  );
}

class TabErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("[decision-inbox] tab body crashed", error, info);
  }

  render(): React.ReactElement {
    if (this.state.error) {
      return (
        <div className="di-panel">
          <Style />
          <div className="di-center di-error">决策收件箱渲染失败：{this.state.error.message}</div>
        </div>
      );
    }
    return <>{this.props.children}</>;
  }
}

function InboxDetail({
  workspaceId,
  sessionId,
  decision,
  decisions,
  backLabel,
  onBack,
  onChanged,
  onOpenDecision,
}: {
  workspaceId: string;
  sessionId: string;
  decision: DecisionRecord;
  decisions: DecisionRecord[];
  backLabel: string;
  onBack: () => void;
  onChanged: () => void;
  onOpenDecision: (decisionId: string) => void;
}): React.ReactElement {
  const readOnly = decision.source?.sessionId !== sessionId;
  const readOnlyScope =
    decision.source?.sessionId === undefined ? "关联决策 · 来源会话未记录" : "关联决策 · 其他会话";
  const [saving, setSaving] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [condition, setCondition] = useState("");
  const [inquiryKind, setInquiryKind] = useState<DecisionInquiry["kind"]>("question");
  const [inquiryMessage, setInquiryMessage] = useState("");
  const [inquirySaving, setInquirySaving] = useState(false);
  const [inquiryError, setInquiryError] = useState<string | null>(null);
  const [parameterValue, setParameterValue] = useState(
    decision.response?.value ?? decision.parameter?.defaultValue ?? 0,
  );
  const [correctionValue, setCorrectionValue] = useState(
    decision.response?.value ?? decision.parameter?.defaultValue ?? 0,
  );
  const [withdrawing, setWithdrawing] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState("");
  const [withdrawSaving, setWithdrawSaving] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [correctionOption, setCorrectionOption] = useState("");
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctSaving, setCorrectSaving] = useState(false);
  const [correctError, setCorrectError] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [reopenSaving, setReopenSaving] = useState(false);
  const [reopenError, setReopenError] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [related, setRelated] = useState<
    Record<string, { status: "loading" | "loaded" | "error"; decision?: DecisionRecord }>
  >({});

  const pending = decision.status === "pending";
  const isParameter = decision.parameter !== undefined;
  const latestOutcome = decision.outcomes?.at(-1);
  const inquiries = decision.inquiries ?? [];
  const linkedDecision = (id: string): DecisionRecord | undefined =>
    decisions.find((candidate) => candidate.id === id);
  const linkedDecisionLabel = (id: string): string =>
    linkedDecision(id)?.title ?? "另一决策（不在当前视图）";
  const linkedDecisionOutcome = (id: string): string => {
    const linked = linkedDecision(id);
    return linked === undefined ? "" : decisionOutcomeSummary(linked);
  };
  const linkedStateChanges = [
    ...(decision.parentDecisionId === undefined ? [] : [decision.parentDecisionId]),
    ...(decision.relations?.map((relation) => relation.decisionId) ?? []),
  ]
    .filter((id, index, ids) => ids.indexOf(id) === index)
    .flatMap((id) => {
      const linked = linkedDecision(id);
      if (linked === undefined) return [];
      return (linked.stateChanges ?? []).map((change) => ({
        decisionTitle: linked.title,
        change,
      }));
    });

  const relationGroups = (() => {
    const groups = new Map<string, { id: string; roles: string[] }>();
    if (decision.parentDecisionId !== undefined) {
      groups.set(decision.parentDecisionId, {
        id: decision.parentDecisionId,
        roles: ["父决策"],
      });
    }
    for (const relation of decision.relations ?? []) {
      if (!groups.has(relation.decisionId)) {
        groups.set(relation.decisionId, { id: relation.decisionId, roles: [] });
      }
      const group = groups.get(relation.decisionId);
      if (group !== undefined) {
        const label = relationLabel(relation.type);
        if (!group.roles.includes(label)) group.roles.push(label);
      }
    }
    return [...groups.values()];
  })();
  const relationTargetsKey = relationGroups.map((group) => group.id).join("|");

  useEffect(() => {
    if (relationGroups.length === 0) {
      setRelated({});
      return;
    }
    const controller = new AbortController();
    setRelated(
      Object.fromEntries(relationGroups.map((group) => [group.id, { status: "loading" as const }])),
    );
    for (const group of relationGroups) {
      const params = new URLSearchParams({
        workspaceId,
        decisionId: group.id,
      });
      void fetchJson<{ decision: DecisionRecord }>(`api/decision-inbox.get?${params.toString()}`, {
        signal: controller.signal,
      })
        .then((data) => {
          if (controller.signal.aborted) return;
          if (data.decision?.workspaceId !== workspaceId) {
            throw new Error("关联决策不在当前 workspace");
          }
          setRelated((previous) => ({
            ...previous,
            [group.id]: { status: "loaded", decision: data.decision },
          }));
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setRelated((previous) => ({
            ...previous,
            [group.id]: { status: "error" },
          }));
        });
    }
    return () => controller.abort();
    // The key intentionally represents the ordered, deduplicated target set.
  }, [relationTargetsKey, workspaceId]);
  const selectedOptionId = decision.response?.optionId;
  const recommendedOption = decision.options.find(
    (option) => option.id === decision.recommendedOptionId,
  );
  const responseLabel =
    selectedOptionId === undefined
      ? undefined
      : decision.options.find((option) => option.id === selectedOptionId)?.label;
  const optionLabel = (optionId: string): string =>
    decision.options.find((option) => option.id === optionId)?.label ?? optionId;
  const describeDelivery = (delivery: DecisionDelivery | undefined): string => {
    const label = deliveryLabel(delivery);
    return label === undefined ? "" : `；${label}`;
  };

  useEffect(() => {
    const next = decision.response?.value ?? decision.parameter?.defaultValue ?? 0;
    setParameterValue(next);
    setCorrectionValue(next);
  }, [
    decision.id,
    decision.revision,
    decision.status,
    decision.response?.value,
    decision.parameter?.defaultValue,
  ]);

  const respond = useCallback(
    async (optionId: string, submittedCondition?: string): Promise<void> => {
      if (decision.status !== "pending" || saving) return;
      setSaving(true);
      setActionError(null);
      setActionMessage(null);
      try {
        const comment = submittedCondition?.trim();
        const data = await fetchJson<{ decision: DecisionRecord; delivery?: DecisionDelivery }>(
          "api/decision-inbox.respond",
          {
            method: "POST",
            body: JSON.stringify({
              workspaceId,
              decisionId: decision.id,
              optionId,
              ...(comment === undefined || comment === "" ? {} : { comment }),
              expectedRevision: decision.revision,
            }),
          },
        );
        const label =
          data.decision.options.find((option) => option.id === optionId)?.label ?? optionId;
        setActionMessage(`已提交：${label}${describeDelivery(data.delivery)}`);
        setCondition("");
        onChanged();
      } catch (error) {
        setActionError(error instanceof Error ? error.message : String(error));
      } finally {
        setSaving(false);
      }
    },
    [decision, onChanged, saving, workspaceId],
  );

  const respondParameter = useCallback(async (): Promise<void> => {
    if (decision.status !== "pending" || saving || decision.parameter === undefined) return;
    setSaving(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const data = await fetchJson<{ decision: DecisionRecord; delivery?: DecisionDelivery }>(
        "api/decision-inbox.respond",
        {
          method: "POST",
          body: JSON.stringify({
            workspaceId,
            decisionId: decision.id,
            value: parameterValue,
            expectedRevision: decision.revision,
          }),
        },
      );
      setActionMessage(
        `已提交参数值：${parameterValue}${decision.parameter.unit === undefined ? "" : ` ${decision.parameter.unit}`}${describeDelivery(data.delivery)}`,
      );
      onChanged();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }, [decision, onChanged, parameterValue, saving, workspaceId]);

  const sendInquiry = useCallback(async (): Promise<void> => {
    const message = inquiryMessage.trim();
    if (message === "" || inquirySaving) return;
    setInquirySaving(true);
    setInquiryError(null);
    setActionMessage(null);
    try {
      const data = await fetchJson<{
        decision: DecisionRecord;
        delivery: "queued" | "delivered";
      }>("api/decision-inbox.inquire", {
        method: "POST",
        body: JSON.stringify({
          workspaceId,
          decisionId: decision.id,
          kind: inquiryKind,
          message,
        }),
      });
      setInquiryMessage("");
      setActionMessage(
        data.delivery === "delivered"
          ? "已发送给 Agent，并作为即时 followup 送达。"
          : "已记录，等待 Agent 在安全边界取走。",
      );
      onChanged();
    } catch (error) {
      setInquiryError(error instanceof Error ? error.message : String(error));
    } finally {
      setInquirySaving(false);
    }
  }, [decision.id, inquiryKind, inquiryMessage, inquirySaving, onChanged, workspaceId]);

  const correctParameter = useCallback(async (): Promise<void> => {
    if (decision.status !== "decided" || correctSaving || decision.parameter === undefined) return;
    setCorrectSaving(true);
    setCorrectError(null);
    setActionError(null);
    setActionMessage(null);
    try {
      const reason = correctionReason.trim();
      const data = await fetchJson<{ decision: DecisionRecord; delivery?: DecisionDelivery }>(
        "api/decision-inbox.correct",
        {
          method: "POST",
          body: JSON.stringify({
            workspaceId,
            decisionId: decision.id,
            value: correctionValue,
            ...(reason === "" ? {} : { reason }),
            expectedRevision: decision.revision,
          }),
        },
      );
      setCorrecting(false);
      setCorrectionReason("");
      setActionMessage(
        `已更正参数值为：${correctionValue}${decision.parameter.unit === undefined ? "" : ` ${decision.parameter.unit}`}${describeDelivery(data.delivery)}`,
      );
      onChanged();
    } catch (error) {
      setCorrectError(error instanceof Error ? error.message : String(error));
    } finally {
      setCorrectSaving(false);
    }
  }, [correctSaving, correctionReason, correctionValue, decision, onChanged, workspaceId]);

  const reopenDecision = useCallback(async (): Promise<void> => {
    if (decision.status !== "decided" || reopenSaving) return;
    setReopenSaving(true);
    setReopenError(null);
    setActionMessage(null);
    try {
      const reason = reopenReason.trim();
      const data = await fetchJson<{
        decision: DecisionRecord;
        delivery: DecisionDelivery;
      }>("api/decision-inbox.reopen", {
        method: "POST",
        body: JSON.stringify({
          workspaceId,
          decisionId: decision.id,
          ...(reason === "" ? {} : { reason }),
          expectedRevision: decision.revision,
        }),
      });
      setReopening(false);
      setReopenReason("");
      setActionMessage(
        data.delivery.status === "delivered"
          ? "已重新打开，并已通知 Agent 重新评估。"
          : "已重新打开，等待 Agent 在安全边界取走。",
      );
      onChanged();
    } catch (error) {
      setReopenError(error instanceof Error ? error.message : String(error));
    } finally {
      setReopenSaving(false);
    }
  }, [decision, onChanged, reopenReason, reopenSaving, workspaceId]);

  const withdraw = useCallback(async (): Promise<void> => {
    if (decision.status !== "pending" || withdrawSaving) return;
    setWithdrawSaving(true);
    setWithdrawError(null);
    setActionError(null);
    setActionMessage(null);
    try {
      const reason = withdrawReason.trim();
      const data = await fetchJson<{ decision: DecisionRecord; delivery?: DecisionDelivery }>(
        "api/decision-inbox.withdraw",
        {
          method: "POST",
          body: JSON.stringify({
            workspaceId,
            decisionId: decision.id,
            ...(reason === "" ? {} : { reason }),
            expectedRevision: decision.revision,
          }),
        },
      );
      setWithdrawing(false);
      setWithdrawReason("");
      setActionMessage(`已撤回${describeDelivery(data.delivery)}`);
      onChanged();
    } catch (error) {
      setWithdrawError(error instanceof Error ? error.message : String(error));
    } finally {
      setWithdrawSaving(false);
    }
  }, [decision, onChanged, withdrawReason, withdrawSaving, workspaceId]);

  const correct = useCallback(async (): Promise<void> => {
    if (decision.status !== "decided" || correctSaving) return;
    if (correctionOption === "") {
      setCorrectError("请选择更正后的选项。");
      return;
    }
    setCorrectSaving(true);
    setCorrectError(null);
    setActionError(null);
    setActionMessage(null);
    try {
      const reason = correctionReason.trim();
      const data = await fetchJson<{ decision: DecisionRecord; delivery?: DecisionDelivery }>(
        "api/decision-inbox.correct",
        {
          method: "POST",
          body: JSON.stringify({
            workspaceId,
            decisionId: decision.id,
            optionId: correctionOption,
            ...(reason === "" ? {} : { reason }),
            expectedRevision: decision.revision,
          }),
        },
      );
      setCorrecting(false);
      setCorrectionOption("");
      setCorrectionReason("");
      setActionMessage(
        `已更正为：${optionLabel(correctionOption)}${describeDelivery(data.delivery)}`,
      );
      onChanged();
    } catch (error) {
      setCorrectError(error instanceof Error ? error.message : String(error));
    } finally {
      setCorrectSaving(false);
    }
  }, [
    correctionOption,
    correctionReason,
    correctSaving,
    decision,
    onChanged,
    optionLabel,
    workspaceId,
  ]);

  const setArchived = useCallback(
    async (archived: boolean): Promise<void> => {
      if (decision.status === "pending" || archiving) return;
      setArchiving(true);
      setArchiveError(null);
      setActionError(null);
      setActionMessage(null);
      try {
        await fetchJson<{ decision: DecisionRecord }>("api/decision-inbox.archive", {
          method: "POST",
          body: JSON.stringify({
            workspaceId,
            decisionId: decision.id,
            archived,
          }),
        });
        setActionMessage(archived ? "已归档" : "已取消归档");
        onChanged();
      } catch (error) {
        setArchiveError(error instanceof Error ? error.message : String(error));
      } finally {
        setArchiving(false);
      }
    },
    [archiving, decision, onChanged, workspaceId],
  );

  const evidence = decision.evidence;
  const hasEvidence =
    evidence !== undefined &&
    ((evidence.verified?.length ?? 0) > 0 ||
      (evidence.assumptions?.length ?? 0) > 0 ||
      (evidence.openQuestions?.length ?? 0) > 0);
  const sources = decision.sources ?? [];
  const corrections = decision.corrections ?? [];
  const selectedText = selectedResult(decision);
  const deliveryState = deliveryReadout(decision);
  const executionState = executionReadout(decision);
  const ownChanges = currentStateChanges(decision);
  const latestOwnChange = ownChanges.at(-1);
  const oldOutcomes = (decision.outcomes ?? []).filter(
    (outcome) => outcome.decisionRevision !== decision.revision,
  );
  const oldChanges = (decision.stateChanges ?? []).filter(
    (change) => change.decisionRevision !== decision.revision,
  );
  const visibleIds = new Set(decisions.map((candidate) => candidate.id));

  return (
    <div className="di-inbox-body">
      <button type="button" className="di-back" onClick={onBack}>
        ← {backLabel}
      </button>
      <article className="di-ed">
        <header className="di-ed-header">
          <div className="di-ed-eyebrow">
            {decision.kind ?? "choice"} · decision
            <span className="di-ed-record-id" title={decision.id}>
              {decision.id}
            </span>
          </div>
          <h1 className="di-ed-title" id="di-record-title" tabIndex={-1}>
            {decision.title}
          </h1>
          <p className="di-ed-question">{decision.question}</p>
          <div className="di-ed-meta">{decisionMeta(decision)}</div>
          {readOnly && <div className="di-readonly-scope">{readOnlyScope}</div>}
        </header>

        {decision.status === "decided" && (
          <section className="di-c1-summary" aria-label="决策摘要">
            <div className="di-c1-selection">
              <div className="di-ed-section-label">已选择</div>
              <div className="di-c1-selection-value">{selectedText}</div>
              {decision.response?.comment !== undefined && (
                <div className="di-c1-selection-note">条件 / 备注：{decision.response.comment}</div>
              )}
            </div>

            <div className="di-c1-state-grid">
              <div className="di-c1-state-cell">
                <div className="di-ed-section-label">Agent 投递</div>
                <div className={`di-c1-state-value di-c1-tone-${deliveryState.tone}`}>
                  {deliveryState.label}
                </div>
                <div className="di-c1-state-caption">{deliveryState.detail}</div>
              </div>
              <div className="di-c1-state-cell">
                <div className="di-ed-section-label">当前版本执行 · r{decision.revision}</div>
                <div className={`di-c1-state-value di-c1-tone-${executionState.tone}`}>
                  {executionState.label}
                </div>
                <div className="di-c1-state-caption">{executionState.detail}</div>
              </div>
            </div>

            {executionState.outcome !== undefined && (
              <p className="di-c1-execution-note">{executionState.outcome.summary}</p>
            )}

            <section className="di-c1-own-changes" aria-label="本决策的仓库变化">
              <div className="di-c1-section-heading">
                <h2>本决策的仓库变化</h2>
                <span>
                  {ownChanges.length} 次登记 · r{decision.revision}
                </span>
              </div>
              {latestOwnChange === undefined ? (
                <div className="di-c1-empty-change">
                  <div>尚未登记当前版本的仓库变化</div>
                  <p>这是记录状态，不代表执行失败，也不证明没有发生改动。</p>
                </div>
              ) : (
                <div className="di-c1-change">
                  <div className="di-c1-change-summary">{latestOwnChange.summary}</div>
                  <div className="di-c1-change-meta">
                    {latestOwnChange.commit === undefined ? (
                      <span>未提供 commit</span>
                    ) : (
                      <code>{shortCommit(latestOwnChange.commit)}</code>
                    )}
                    <span>属于本卡 · {latestOwnChange.at}</span>
                    <span>
                      {latestOwnChange.files === undefined || latestOwnChange.files.length === 0
                        ? "文件清单未提供或为空"
                        : `${latestOwnChange.files.length} 个文件`}
                    </span>
                  </div>
                  <details className="di-disclosure di-c1-inline-details">
                    <summary>查看当前版本全部登记</summary>
                    <div className="di-disclosure-body">
                      {ownChanges.map((change) => (
                        <div key={change.id} className="di-c1-change-entry">
                          <div>{change.summary}</div>
                          <div className="di-c1-change-meta">
                            {change.commit === undefined ? (
                              <span>未提供 commit</span>
                            ) : (
                              <code>{change.commit}</code>
                            )}
                            <span>{change.at}</span>
                          </div>
                          {change.files === undefined || change.files.length === 0 ? (
                            <div className="di-c1-muted">
                              未提供有效文件清单；不能推断为零个文件变化。
                            </div>
                          ) : (
                            <ul className="di-state-files">
                              {change.files.map((file) => (
                                <li key={`${change.id}:${file.path}`}>
                                  <span className="di-file-change">
                                    {fileChangeLabel(file.change)}
                                  </span>
                                  <code>{file.path}</code>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  </details>
                </div>
              )}
            </section>

            {(oldOutcomes.length > 0 || oldChanges.length > 0) && (
              <details className="di-disclosure">
                <summary>历史版本记录（{oldOutcomes.length + oldChanges.length}）</summary>
                <div className="di-disclosure-body">
                  {oldOutcomes.map((outcome, index) => (
                    <div key={`${outcome.at}:${index}`} className="di-c1-change-entry">
                      <div className="di-c1-muted">
                        历史执行反馈 · r{outcome.decisionRevision}，当前 r{decision.revision}
                      </div>
                      <div>{outcome.summary}</div>
                    </div>
                  ))}
                  {oldChanges.map((change) => (
                    <div key={change.id} className="di-c1-change-entry">
                      <div className="di-c1-muted">
                        历史仓库变化 · r{change.decisionRevision}，当前 r{decision.revision}
                      </div>
                      <div>{change.summary}</div>
                      {change.commit !== undefined && <code>{change.commit}</code>}
                    </div>
                  ))}
                </div>
              </details>
            )}

            {relationGroups.length > 0 && (
              <section className="di-c1-relations" aria-label="关联依据">
                <div className="di-c1-section-heading">
                  <h2>关联依据</h2>
                  <span>{relationGroups.length} 项</span>
                </div>
                <p className="di-c1-relations-at">查看它们的决定与变化；不会改变当前决定。</p>
                {relationGroups.map((group) => {
                  const target = related[group.id];
                  const loaded = target?.status === "loaded" ? target.decision : undefined;
                  const outside = loaded !== undefined && !visibleIds.has(group.id);
                  const targetExecution =
                    loaded === undefined ? undefined : executionReadout(loaded);
                  const targetChanges =
                    loaded === undefined ? 0 : currentStateChanges(loaded).length;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      className="di-c1-relation"
                      data-related-id={group.id}
                      onClick={() => onOpenDecision(group.id)}
                      aria-label={`查看关联决策：${loaded?.title ?? "读取中"}`}
                    >
                      <div className="di-c1-relation-top">
                        <span>{group.roles.join(" · ")}</span>
                        <span>
                          {outside && <span className="di-c1-outside">列表未显示</span>}
                          {loaded !== undefined && loaded.source?.sessionId !== sessionId && (
                            <span className="di-c1-relation-scope">
                              {loaded.source?.sessionId === undefined
                                ? "关联决策 · 来源会话未记录"
                                : "关联决策 · 其他会话"}
                            </span>
                          )}
                        </span>
                      </div>
                      {target?.status === "loading" && (
                        <div className="di-c1-relation-loading">读取中…</div>
                      )}
                      {target?.status === "error" && (
                        <div className="di-c1-relation-error">读取未完成，可打开查看</div>
                      )}
                      {loaded !== undefined && (
                        <>
                          <div className="di-c1-relation-title">{loaded.title}</div>
                          <div className="di-c1-relation-result">
                            {decisionOutcomeSummary(loaded)}
                          </div>
                          <div className="di-c1-relation-meta">
                            {targetExecution?.label}
                            {` · ${targetChanges} 次本卡变化`}
                          </div>
                        </>
                      )}
                    </button>
                  );
                })}
              </section>
            )}
          </section>
        )}

        {recommendedOption === undefined &&
          (decision.recommendation !== undefined || (decision.rationale?.length ?? 0) > 0) && (
            <section className="di-ed-recommendation">
              <div className="di-ed-eyebrow">Agent recommendation</div>
              {decision.recommendation !== undefined && (
                <p className="di-ed-rec-text">{decision.recommendation}</p>
              )}
              {(decision.rationale?.length ?? 0) > 0 && (
                <ul className="di-ed-reasons">
                  {decision.rationale?.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              )}
            </section>
          )}

        {pending && !readOnly && decision.kind === "confirm" && (
          <div className="di-condition">
            <label className="di-condition-label" htmlFor="di-condition-input">
              条件 / 备注（可选）
            </label>
            <textarea
              id="di-condition-input"
              className="di-condition-input"
              value={condition}
              maxLength={2000}
              placeholder="例如：批准，但需先完成回滚演练；或补充说明。"
              onChange={(event) => setCondition(event.target.value)}
              disabled={saving}
            />
          </div>
        )}

        {pending && !readOnly && isParameter && decision.parameter !== undefined && (
          <section className="di-parameter">
            <div className="di-ed-section-label">{decision.parameter.label ?? "参数值"}</div>
            <div className="di-parameter-value">
              {parameterValue}
              {decision.parameter.unit === undefined ? "" : ` ${decision.parameter.unit}`}
            </div>
            <input
              className="di-parameter-range"
              type="range"
              min={decision.parameter.min}
              max={decision.parameter.max}
              step={decision.parameter.step}
              value={parameterValue}
              disabled={saving}
              aria-label={decision.parameter.label ?? "参数值"}
              onChange={(event) => setParameterValue(Number(event.target.value))}
            />
            <div className="di-parameter-row">
              <input
                className="di-parameter-number"
                type="number"
                min={decision.parameter.min}
                max={decision.parameter.max}
                step={decision.parameter.step}
                value={parameterValue}
                disabled={saving}
                onChange={(event) => setParameterValue(Number(event.target.value))}
              />
              <button
                type="button"
                className="di-btn di-btn-primary"
                disabled={saving}
                onClick={() => void respondParameter()}
              >
                提交数值
              </button>
            </div>
            <div className="di-correct-note">
              范围 {decision.parameter.min}–{decision.parameter.max}
              {decision.parameter.step === 1 ? "" : `，步长 ${decision.parameter.step}`}
              {decision.parameter.unit === undefined ? "" : `，单位 ${decision.parameter.unit}`}。
            </div>
          </section>
        )}

        {!isParameter && (
          <details className="di-disclosure" open={pending}>
            <summary>{pending ? "选项" : `原始问题与选项（${decision.options.length}）`}</summary>
            <div className="di-disclosure-body">
              <section className="di-ed-options" aria-label="决策选项">
                <div className="di-ed-section-label">选项</div>
                {decision.options.map((option, index) => {
                  const isRecommended = option.id === decision.recommendedOptionId;
                  const isSelected = option.id === selectedOptionId;
                  return (
                    <div
                      key={option.id}
                      className={`di-ed-option${isRecommended ? " di-ed-option-recommended" : ""}${isSelected ? " di-ed-option-selected" : ""}`}
                    >
                      <div className="di-ed-option-marker" aria-hidden="true">
                        {String.fromCharCode(65 + index)}
                      </div>
                      <div className="di-ed-option-main">
                        <div className="di-ed-option-head">
                          <span className="di-ed-option-label">{option.label}</span>
                          {isRecommended && <span className="di-ed-pill">推荐</span>}
                          {isSelected && (
                            <span className="di-ed-pill di-ed-pill-selected">已选择</span>
                          )}
                        </div>
                        {option.description !== undefined && (
                          <p className="di-ed-option-desc">{option.description}</p>
                        )}
                        {(option.impact !== undefined || option.risk !== undefined) && (
                          <div className="di-ed-option-facts">
                            {option.impact !== undefined && (
                              <div>
                                <span className="di-ed-fact-label">影响</span>
                                {option.impact}
                              </div>
                            )}
                            {option.risk !== undefined && (
                              <div>
                                <span className="di-ed-fact-label">风险</span>
                                {option.risk}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      {pending && !readOnly && (
                        <button
                          type="button"
                          className={`di-btn${isRecommended ? " di-btn-primary" : ""}`}
                          disabled={saving}
                          onClick={() =>
                            void respond(
                              option.id,
                              decision.kind === "confirm" ? condition : undefined,
                            )
                          }
                        >
                          {isRecommended ? "采纳建议" : "选择"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </section>
            </div>
          </details>
        )}

        {recommendedOption !== undefined &&
          (decision.recommendation !== undefined || (decision.rationale?.length ?? 0) > 0) && (
            <details className="di-disclosure">
              <summary>推荐理由</summary>
              <div className="di-disclosure-body">
                {decision.recommendation !== undefined && <p>{decision.recommendation}</p>}
                {(decision.rationale?.length ?? 0) > 0 && (
                  <ul>
                    {decision.rationale?.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                )}
              </div>
            </details>
          )}

        {(pending || decision.status === "decided") && (
          <details className="di-disclosure">
            <summary>
              补充证据 / 追问{inquiries.length === 0 ? "" : `（${inquiries.length}）`}
            </summary>
            <div className="di-disclosure-body">
              {inquiries.length > 0 && (
                <div className="di-inquiry-history">
                  {inquiries.map((inquiry) => (
                    <div key={inquiry.id} className="di-inquiry-item">
                      <div className="di-inquiry-meta">
                        {inquiryKindLabel(inquiry.kind)} ·{" "}
                        {inquiry.deliveryStatus === "delivered" ? "已送达" : "等待 Agent 取走"}
                      </div>
                      <div>{inquiry.message}</div>
                    </div>
                  ))}
                </div>
              )}
              {!readOnly && (
                <div className="di-inquiry-form">
                  <select
                    className="di-select"
                    value={inquiryKind}
                    onChange={(event) =>
                      setInquiryKind(event.target.value as DecisionInquiry["kind"])
                    }
                    disabled={inquirySaving}
                    aria-label="补充类型"
                  >
                    <option value="question">追问</option>
                    <option value="evidence">证据/补充</option>
                    <option value="constraint">新增约束</option>
                  </select>
                  <textarea
                    className="di-condition-input"
                    value={inquiryMessage}
                    maxLength={4000}
                    placeholder="补充约束、证据，或向 Agent 追问…"
                    onChange={(event) => setInquiryMessage(event.target.value)}
                    disabled={inquirySaving}
                  />
                  <button
                    type="button"
                    className="di-btn"
                    disabled={inquirySaving || inquiryMessage.trim() === ""}
                    onClick={() => void sendInquiry()}
                  >
                    {inquirySaving ? "发送中…" : "发送给 Agent"}
                  </button>
                </div>
              )}
              {inquiryError !== null && <div className="di-action-error">{inquiryError}</div>}
            </div>
          </details>
        )}

        {pending &&
          (decision.parentDecisionId !== undefined ||
            (decision.relations?.length ?? 0) > 0 ||
            (decision.stateChanges?.length ?? 0) > 0) && (
            <details className="di-disclosure" open>
              <summary>决策关系与仓库变化</summary>
              <div className="di-disclosure-body">
                {decision.parentDecisionId !== undefined && (
                  <div className="di-graph-line">
                    父决策：{linkedDecisionLabel(decision.parentDecisionId)}
                    <span className="di-linked-outcome">
                      {linkedDecisionOutcome(decision.parentDecisionId)}
                    </span>
                  </div>
                )}
                {(decision.relations?.length ?? 0) > 0 && (
                  <div className="di-graph-line">
                    关联：
                    {decision.relations?.map((relation) => (
                      <span key={`${relation.type}:${relation.decisionId}`} className="di-relation">
                        {relationLabel(relation.type)} {linkedDecisionLabel(relation.decisionId)}
                        <span className="di-linked-outcome">
                          {linkedDecisionOutcome(relation.decisionId)}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
                <div className="di-ed-section-label di-state-section-label">本决策仓库变化</div>
                {(decision.stateChanges?.length ?? 0) === 0 && (
                  <div className="di-state-empty">尚未记录仓库变化</div>
                )}
                {(decision.stateChanges?.length ?? 0) > 0 && (
                  <div className="di-state-changes">
                    {decision.stateChanges?.map((change) => (
                      <div key={change.id} className="di-state-change">
                        <div className="di-state-change-summary">{change.summary}</div>
                        <div className="di-state-change-meta">
                          {change.commit === undefined ? null : (
                            <span>
                              commit <code>{change.commit}</code>
                            </span>
                          )}
                          <span>revision {change.decisionRevision}</span>
                        </div>
                        {change.files !== undefined && change.files.length > 0 && (
                          <ul className="di-state-files">
                            {change.files.map((file) => (
                              <li key={`${change.id}:${file.path}`}>
                                <span className="di-file-change">
                                  {fileChangeLabel(file.change)}
                                </span>
                                <code>{file.path}</code>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                {linkedStateChanges.length > 0 && (
                  <div className="di-linked-state-changes">
                    <div className="di-ed-section-label di-state-section-label">
                      关联决策的仓库变化
                    </div>
                    {linkedStateChanges.map(({ decisionTitle, change }) => (
                      <div key={`${decisionTitle}:${change.id}`} className="di-state-change">
                        <div className="di-linked-decision-title">{decisionTitle}</div>
                        <div className="di-state-change-summary">{change.summary}</div>
                        <div className="di-state-change-meta">
                          {change.commit === undefined ? null : (
                            <span>
                              commit <code>{change.commit}</code>
                            </span>
                          )}
                          <span>revision {change.decisionRevision}</span>
                        </div>
                        {change.files !== undefined && change.files.length > 0 && (
                          <ul className="di-state-files">
                            {change.files.map((file) => (
                              <li key={`${change.id}:${file.path}`}>
                                <span className="di-file-change">
                                  {fileChangeLabel(file.change)}
                                </span>
                                <code>{file.path}</code>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </details>
          )}

        {decision.context !== undefined && (
          <details className="di-disclosure">
            <summary>背景与上下文</summary>
            <div className="di-disclosure-body">
              <p>{decision.context}</p>
            </div>
          </details>
        )}

        {hasEvidence && (
          <details className="di-disclosure">
            <summary>证据与假设</summary>
            <div className="di-disclosure-body">
              {(evidence?.verified?.length ?? 0) > 0 && (
                <div className="di-evidence-group">
                  <div className="di-ed-section-label">已验证事实</div>
                  <ul>
                    {evidence?.verified?.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {(evidence?.assumptions?.length ?? 0) > 0 && (
                <div className="di-evidence-group">
                  <div className="di-ed-section-label">Agent 推断</div>
                  <ul>
                    {evidence?.assumptions?.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {(evidence?.openQuestions?.length ?? 0) > 0 && (
                <div className="di-evidence-group">
                  <div className="di-ed-section-label">待验证问题</div>
                  <ul>
                    {evidence?.openQuestions?.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </details>
        )}

        {sources.length > 0 && (
          <details className="di-disclosure">
            <summary>来源</summary>
            <div className="di-disclosure-body">
              <ul className="di-sources">
                {sources.map((source, index) => (
                  <li key={`${source.label}-${index}`}>
                    {source.url === undefined ? (
                      <span>{source.label}</span>
                    ) : (
                      <a href={source.url} target="_blank" rel="noreferrer">
                        {source.label}
                      </a>
                    )}
                    {source.detail === undefined ? "" : ` — ${source.detail}`}
                  </li>
                ))}
              </ul>
            </div>
          </details>
        )}

        {corrections.length > 0 && (
          <details className="di-disclosure">
            <summary>决策历史（{corrections.length} 次更正）</summary>
            <div className="di-disclosure-body">
              {corrections.map((correction, index) => (
                <div
                  className="di-correction"
                  key={`${correction.revision}-${correction.at}-${index}`}
                >
                  {correction.value !== undefined
                    ? `${correction.previousValue} → ${correction.value}${decision.parameter?.unit === undefined ? "" : ` ${decision.parameter.unit}`}`
                    : `${optionLabel(correction.previousOptionId ?? "")} → ${optionLabel(correction.optionId ?? "")}`}
                  {correction.reason === undefined ? "" : ` · ${correction.reason}`}
                </div>
              ))}
            </div>
          </details>
        )}

        {(decision.reopenings?.length ?? 0) > 0 && (
          <details className="di-disclosure">
            <summary>重新打开历史（{decision.reopenings?.length} 次）</summary>
            <div className="di-disclosure-body">
              {decision.reopenings?.map((reopening, index) => (
                <div key={`${reopening.at}-${index}`} className="di-correction">
                  原选择：
                  {reopening.previousValue !== undefined
                    ? `${reopening.previousValue}${decision.parameter?.unit === undefined ? "" : ` ${decision.parameter.unit}`}`
                    : optionLabel(reopening.previousOptionId ?? "")}
                  {reopening.reason === undefined ? "" : ` · ${reopening.reason}`}
                  {` · revision ${reopening.revision}`}
                </div>
              ))}
            </div>
          </details>
        )}

        {decision.status !== "decided" && !pending && (
          <section className="di-ed-record">
            <div className="di-ed-eyebrow">Decision record</div>
            <div className="di-ed-record-line">
              {decision.status === "withdrawn"
                ? `已撤回${decision.withdrawal?.reason === undefined ? "" : `：${decision.withdrawal.reason}`}`
                : "已关闭"}
            </div>
            {decision.response?.comment !== undefined && (
              <div className="di-ed-record-line">条件 / 备注：{decision.response.comment}</div>
            )}
            {decision.delivery !== undefined && (
              <div
                className={`di-delivery ${
                  decision.delivery.status === "delivered"
                    ? "di-delivery-ok"
                    : decision.delivery.status === "failed"
                      ? "di-delivery-bad"
                      : ""
                }`}
              >
                {deliveryLabel(decision.delivery)}
              </div>
            )}
          </section>
        )}

        {actionMessage !== null && <div className="di-action">{actionMessage}</div>}
        {actionError !== null && <div className="di-action-error">{actionError}</div>}
        {saving && <div className="di-inbox-center">正在提交…</div>}

        {pending && !readOnly && (
          <div className="di-withdraw">
            {!withdrawing ? (
              <div className="di-withdraw-row">
                <button
                  type="button"
                  className="di-btn"
                  disabled={saving || withdrawSaving}
                  onClick={() => setWithdrawing(true)}
                >
                  撤回决策
                </button>
                <span className="di-withdraw-note">
                  撤回后 Agent 会收到“已撤回”，不会产生用户选择。
                </span>
              </div>
            ) : (
              <>
                <div className="di-withdraw-row">
                  <input
                    className="di-withdraw-input"
                    value={withdrawReason}
                    maxLength={2000}
                    placeholder="撤回原因（可选）"
                    onChange={(event) => setWithdrawReason(event.target.value)}
                    disabled={withdrawSaving}
                  />
                  <button
                    type="button"
                    className="di-btn"
                    disabled={withdrawSaving}
                    onClick={() => void withdraw()}
                  >
                    {withdrawSaving ? "撤回中…" : "确认撤回"}
                  </button>
                  <button
                    type="button"
                    className="di-btn"
                    disabled={withdrawSaving}
                    onClick={() => {
                      setWithdrawing(false);
                      setWithdrawError(null);
                    }}
                  >
                    取消
                  </button>
                </div>
                <div className="di-withdraw-note">
                  只允许撤回 pending 决策；已决定的决策不会被静默撤销。
                </div>
              </>
            )}
            {withdrawError !== null && <div className="di-action-error">{withdrawError}</div>}
          </div>
        )}

        {decision.status === "decided" && !readOnly && (
          <div className="di-correct">
            {isParameter ? (
              !correcting ? (
                <div className="di-correct-row">
                  <button
                    type="button"
                    className="di-btn"
                    disabled={saving || withdrawSaving || correctSaving}
                    onClick={() => setCorrecting(true)}
                  >
                    更正数值
                  </button>
                  <span className="di-correct-note">
                    保留旧值历史，并通知 Agent 以最新参数值为准。
                  </span>
                </div>
              ) : (
                <>
                  <div className="di-parameter-row">
                    <input
                      className="di-parameter-number"
                      type="number"
                      min={decision.parameter?.min}
                      max={decision.parameter?.max}
                      step={decision.parameter?.step}
                      value={correctionValue}
                      disabled={correctSaving}
                      onChange={(event) => setCorrectionValue(Number(event.target.value))}
                    />
                    <button
                      type="button"
                      className="di-btn"
                      disabled={correctSaving}
                      onClick={() => void correctParameter()}
                    >
                      {correctSaving ? "更正提交中…" : "确认更正"}
                    </button>
                    <button
                      type="button"
                      className="di-btn"
                      disabled={correctSaving}
                      onClick={() => {
                        setCorrecting(false);
                        setCorrectionReason("");
                        setCorrectError(null);
                      }}
                    >
                      取消
                    </button>
                  </div>
                  <input
                    className="di-withdraw-input"
                    value={correctionReason}
                    maxLength={2000}
                    placeholder="更正原因（可选）"
                    onChange={(event) => setCorrectionReason(event.target.value)}
                    disabled={correctSaving}
                  />
                </>
              )
            ) : !correcting ? (
              <div className="di-correct-row">
                <button
                  type="button"
                  className="di-btn"
                  disabled={saving || withdrawSaving || correctSaving}
                  onClick={() => setCorrecting(true)}
                >
                  更正选择
                </button>
                <span className="di-correct-note">
                  保留旧选择历史，并通知 Agent 以最新结果为准。
                </span>
              </div>
            ) : (
              <>
                <div className="di-correct-row">
                  <select
                    className="di-select"
                    value={correctionOption}
                    onChange={(event) => setCorrectionOption(event.target.value)}
                    disabled={correctSaving}
                  >
                    <option value="">选择新选项…</option>
                    {decision.options
                      .filter((option) => option.id !== decision.response?.optionId)
                      .map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                  </select>
                  <button
                    type="button"
                    className="di-btn"
                    disabled={correctSaving}
                    onClick={() => void correct()}
                  >
                    {correctSaving ? "更正提交中…" : "确认更正"}
                  </button>
                  <button
                    type="button"
                    className="di-btn"
                    disabled={correctSaving}
                    onClick={() => {
                      setCorrecting(false);
                      setCorrectionOption("");
                      setCorrectionReason("");
                      setCorrectError(null);
                    }}
                  >
                    取消
                  </button>
                </div>
                <input
                  className="di-withdraw-input"
                  value={correctionReason}
                  maxLength={2000}
                  placeholder="更正原因（可选）"
                  onChange={(event) => setCorrectionReason(event.target.value)}
                  disabled={correctSaving}
                />
              </>
            )}
            {correctError !== null && <div className="di-action-error">{correctError}</div>}
          </div>
        )}

        {decision.status === "decided" && !readOnly && (
          <div className="di-reopen">
            {!reopening ? (
              <div className="di-correct-row">
                <button
                  type="button"
                  className="di-btn"
                  disabled={saving || correctSaving || reopenSaving}
                  onClick={() => setReopening(true)}
                >
                  重新打开决策
                </button>
                <span className="di-correct-note">
                  回到 pending，保留原选择和执行历史，让 Agent 重新评估。
                </span>
              </div>
            ) : (
              <>
                <div className="di-correct-row">
                  <input
                    className="di-withdraw-input"
                    value={reopenReason}
                    maxLength={2000}
                    placeholder="重新打开原因（可选）"
                    onChange={(event) => setReopenReason(event.target.value)}
                    disabled={reopenSaving}
                  />
                  <button
                    type="button"
                    className="di-btn"
                    disabled={reopenSaving}
                    onClick={() => void reopenDecision()}
                  >
                    {reopenSaving ? "处理中…" : "确认重新打开"}
                  </button>
                  <button
                    type="button"
                    className="di-btn"
                    disabled={reopenSaving}
                    onClick={() => {
                      setReopening(false);
                      setReopenReason("");
                      setReopenError(null);
                    }}
                  >
                    取消
                  </button>
                </div>
              </>
            )}
            {reopenError !== null && <div className="di-action-error">{reopenError}</div>}
          </div>
        )}

        {decision.status !== "pending" && !readOnly && (
          <div className="di-archive">
            <button
              type="button"
              className="di-btn"
              disabled={archiving}
              onClick={() => void setArchived(decision.archivedAt === undefined)}
            >
              {archiving ? "处理中…" : decision.archivedAt === undefined ? "归档" : "取消归档"}
            </button>
            <span className="di-correct-note">
              归档后默认列表隐藏；审计和更正历史保留，不改变 Agent 已收到的决定。
            </span>
            {archiveError !== null && <div className="di-action-error">{archiveError}</div>}
          </div>
        )}
      </article>
    </div>
  );
}

function InboxPanel({
  workspaceId,
  workspaceTitle,
  sessionId,
}: {
  workspaceId: string;
  workspaceTitle: string;
  sessionId: string;
}): React.ReactElement {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DecisionRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailHistory, setDetailHistory] = useState<
    Array<{ id: string; scrollTop: number; openSummaries: string[]; focusSelector?: string }>
  >([]);
  const [pendingDetailRestore, setPendingDetailRestore] = useState<{
    id: string;
    scrollTop: number;
    openSummaries: string[];
    focusSelector?: string;
  } | null>(null);
  const [pendingListRestore, setPendingListRestore] = useState<{
    scrollTop: number;
    focusSelector?: string;
  } | null>(null);
  const [detailNonce, setDetailNonce] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);
  const detailRequest = useRef(0);
  const focusTitle = useRef(true);
  const listScrollTop = useRef(0);
  const listTriggerSelector = useRef<string | undefined>(undefined);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [blockingFilter, setBlockingFilter] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const workspaceEpoch = useRef(0);
  const listRequest = useRef(0);
  const listAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(searchInput.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const hasFilters =
    search !== "" || statusFilter !== "" || priorityFilter !== "" || blockingFilter !== "";

  const reload = useCallback(
    async (signal?: AbortSignal, silent = false): Promise<void> => {
      const generation = workspaceEpoch.current;
      const request = ++listRequest.current;
      listAbort.current?.abort();
      const controller = new AbortController();
      listAbort.current = controller;
      const onAbort = (): void => controller.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      if (!silent) setLoading(true);
      setError(null);
      const params = new URLSearchParams({ workspaceId, sourceSessionId: sessionId });
      if (search !== "") params.set("q", search);
      if (statusFilter !== "") params.set("status", statusFilter);
      if (priorityFilter !== "") params.set("priority", priorityFilter);
      if (blockingFilter !== "") params.set("blocking", blockingFilter);
      if (includeArchived) params.set("includeArchived", "true");
      try {
        const data = await fetchJson<{
          workspaceId?: string;
          decisions: DecisionRecord[];
        }>(`api/decision-inbox.list?${params.toString()}`, { signal: controller.signal });
        if (
          controller.signal.aborted ||
          generation !== workspaceEpoch.current ||
          request !== listRequest.current
        ) {
          return;
        }
        const rows = Array.isArray(data.decisions) ? data.decisions : [];
        if (
          data.workspaceId !== workspaceId ||
          rows.some((row) => row.workspaceId !== workspaceId || row.source?.sessionId !== sessionId)
        ) {
          setDecisions([]);
          setError("Inbox 范围与返回结果不一致，已停止显示。");
          return;
        }
        setDecisions(rows);
      } catch (loadError) {
        if (
          controller.signal.aborted ||
          generation !== workspaceEpoch.current ||
          request !== listRequest.current
        ) {
          return;
        }
        setDecisions([]);
        setError(loadError instanceof Error ? loadError.message : String(loadError));
      } finally {
        signal?.removeEventListener("abort", onAbort);
        if (
          !controller.signal.aborted &&
          generation === workspaceEpoch.current &&
          request === listRequest.current
        ) {
          setLoading(false);
        }
      }
    },
    [blockingFilter, includeArchived, priorityFilter, search, sessionId, statusFilter, workspaceId],
  );

  // A workspace change must invalidate both the rendered rows and every in-flight
  // list response before the next workspace's request starts.
  useEffect(() => {
    workspaceEpoch.current += 1;
    listRequest.current += 1;
    listAbort.current?.abort();
    setDecisions([]);
    setError(null);
    setLoading(true);
    setSelectedId(null);
    setDetail(null);
    setDetailHistory([]);
    setPendingDetailRestore(null);
    setPendingListRestore(null);
    detailRequest.current += 1;
  }, [workspaceId]);

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  // The Host creates decisions outside this tab (agent tools, other clients), so
  // poll silently while visible and refresh immediately when the window regains
  // focus. This keeps the list current without replacing the loading state.
  useEffect(() => {
    let disposed = false;
    const refresh = (): void => {
      if (disposed || document.visibilityState !== "visible") return;
      void reload(undefined, true);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = window.setInterval(refresh, 4000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [reload]);

  const changed = useCallback((): void => {
    void reload();
    setDetailNonce((value) => value + 1);
  }, [reload]);

  const bodyElement = (): HTMLElement | null =>
    panelRef.current?.querySelector<HTMLElement>(".di-inbox-body") ?? null;

  const captureOpenSummaries = (): string[] =>
    Array.from(bodyElement()?.querySelectorAll<HTMLDetailsElement>("details[open]") ?? []).map(
      (element) => element.querySelector("summary")?.textContent?.trim() ?? "",
    );

  const restoreDetailFrame = (frame: {
    scrollTop: number;
    openSummaries: string[];
    focusSelector?: string;
  }): void => {
    requestAnimationFrame(() => {
      const body = bodyElement();
      if (body === null) return;
      // Expand first: restoring scrollTop before this would be clamped by the
      // collapsed content height, then never re-applied after layout grows.
      for (const summary of frame.openSummaries) {
        const details = Array.from(body.querySelectorAll<HTMLDetailsElement>("details")).find(
          (element) => element.querySelector("summary")?.textContent?.trim() === summary,
        );
        if (details !== undefined) details.open = true;
      }
      // Force a layout read before assigning the saved reading position.
      void body.offsetHeight;
      body.scrollTop = frame.scrollTop;
      requestAnimationFrame(() => {
        // Re-assert after the frame paints; related rows may finish their async
        // read between the first frame and this one.
        body.scrollTop = frame.scrollTop;
        frame.focusSelector === undefined
          ? undefined
          : document.querySelector<HTMLElement>(frame.focusSelector)?.focus({
              preventScroll: true,
            });
      });
    });
  };

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null);
      setDetailLoading(false);
      setDetailError(null);
      return;
    }
    const request = ++detailRequest.current;
    const controller = new AbortController();
    setDetail(null);
    setDetailLoading(true);
    setDetailError(null);
    const params = new URLSearchParams({ workspaceId, decisionId: selectedId });
    void fetchJson<{ decision: DecisionRecord }>(`api/decision-inbox.get?${params.toString()}`, {
      signal: controller.signal,
    })
      .then((data) => {
        if (controller.signal.aborted || request !== detailRequest.current) return;
        if (data.decision?.workspaceId !== workspaceId) {
          throw new Error("决策不在当前 workspace");
        }
        setDetail(data.decision);
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted || request !== detailRequest.current) return;
        setDetailError(loadError instanceof Error ? loadError.message : String(loadError));
      })
      .finally(() => {
        if (!controller.signal.aborted && request === detailRequest.current) {
          setDetailLoading(false);
        }
      });
    return () => controller.abort();
  }, [detailNonce, selectedId, sessionId, workspaceId]);

  useEffect(() => {
    if (detail !== null && pendingDetailRestore?.id === detail.id) {
      restoreDetailFrame(pendingDetailRestore);
      setPendingDetailRestore(null);
    }
  }, [detail, pendingDetailRestore]);

  useEffect(() => {
    if (selectedId !== null || pendingListRestore === null) return;
    requestAnimationFrame(() => {
      const body = bodyElement();
      if (body !== null) body.scrollTop = pendingListRestore.scrollTop;
      pendingListRestore.focusSelector === undefined
        ? undefined
        : document
            .querySelector<HTMLElement>(pendingListRestore.focusSelector)
            ?.focus({ preventScroll: true });
      setPendingListRestore(null);
    });
  }, [pendingListRestore, selectedId, decisions]);

  useEffect(() => {
    if (selectedId === null || detail === null || pendingDetailRestore !== null) return;
    if (!focusTitle.current) return;
    focusTitle.current = false;
    requestAnimationFrame(() => {
      document.getElementById("di-record-title")?.focus({ preventScroll: true });
    });
  }, [detail, pendingDetailRestore, selectedId]);

  const openDecisionFromList = (id: string): void => {
    listScrollTop.current = bodyElement()?.scrollTop ?? 0;
    listTriggerSelector.current = `[data-decision-id="${id}"]`;
    focusTitle.current = true;
    setDetailHistory([]);
    setPendingListRestore(null);
    setSelectedId(id);
  };

  const openRelatedDecision = (id: string): void => {
    if (selectedId !== null) {
      setDetailHistory((history) => [
        ...history,
        {
          id: selectedId,
          scrollTop: bodyElement()?.scrollTop ?? 0,
          openSummaries: captureOpenSummaries(),
          focusSelector: `[data-related-id="${id}"]`,
        },
      ]);
    }
    focusTitle.current = true;
    setPendingDetailRestore(null);
    setSelectedId(id);
  };

  const backFromDetail = (): void => {
    focusTitle.current = false;
    if (detailHistory.length > 0) {
      const frame = detailHistory[detailHistory.length - 1];
      setDetailHistory((history) => history.slice(0, -1));
      setPendingDetailRestore(frame);
      setSelectedId(frame.id);
      return;
    }
    setPendingListRestore({
      scrollTop: listScrollTop.current,
      focusSelector: listTriggerSelector.current,
    });
    setSelectedId(null);
  };

  const clearFilters = (): void => {
    setSearchInput("");
    setSearch("");
    setStatusFilter("");
    setPriorityFilter("");
    setBlockingFilter("");
    setIncludeArchived(false);
  };

  return (
    <div className="di-inbox" ref={panelRef}>
      <Style />
      <div className="di-inbox-head">
        <div>
          <div className="di-inbox-title">决策收件箱</div>
          <div className="di-inbox-sub">
            {workspaceTitle} · <span className="di-scope-badge">当前会话</span>
          </div>
        </div>
        <div className="di-inbox-actions">
          <button
            type="button"
            className="di-btn"
            onClick={() => void reload()}
            disabled={loading}
            title="刷新"
          >
            刷新
          </button>
        </div>
      </div>
      {selectedId === null ? (
        <div className="di-inbox-body">
          <div className="di-filters">
            <input
              className="di-search"
              type="search"
              value={searchInput}
              placeholder="搜索决策…"
              aria-label="搜索决策"
              onChange={(event) => setSearchInput(event.target.value)}
            />
            <div className="di-filter-row">
              <select
                className="di-filter-select"
                value={statusFilter}
                aria-label="按状态过滤"
                onChange={(event) => setStatusFilter(event.target.value)}
              >
                <option value="">全部状态</option>
                <option value="pending">待决定</option>
                <option value="decided">已决定</option>
                <option value="withdrawn">已撤回</option>
                <option value="dismissed">已关闭</option>
              </select>
              <select
                className="di-filter-select"
                value={priorityFilter}
                aria-label="按优先级过滤"
                onChange={(event) => setPriorityFilter(event.target.value)}
              >
                <option value="">全部优先级</option>
                <option value="P0">P0</option>
                <option value="P1">P1</option>
                <option value="P2">P2</option>
                <option value="P3">P3</option>
              </select>
              <select
                className="di-filter-select"
                value={blockingFilter}
                aria-label="按阻塞状态过滤"
                onChange={(event) => setBlockingFilter(event.target.value)}
              >
                <option value="">全部阻塞状态</option>
                <option value="true">阻塞</option>
                <option value="false">非阻塞</option>
              </select>
              {hasFilters && (
                <button type="button" className="di-btn" onClick={clearFilters}>
                  清除
                </button>
              )}
              <label className="di-check">
                <input
                  type="checkbox"
                  checked={includeArchived}
                  onChange={(event) => setIncludeArchived(event.target.checked)}
                />
                显示已归档
              </label>
              {!loading && error === null && (
                <span className="di-filter-count">{decisions.length} 条</span>
              )}
            </div>
          </div>
          {loading && <div className="di-inbox-center">正在载入决策…</div>}
          {error !== null && <div className="di-action-error">载入失败：{error}</div>}
          {!loading && error === null && decisions.length === 0 && (
            <div className="di-inbox-center">
              {hasFilters ? "当前会话没有匹配的决策。" : "当前会话暂无决策。"}
            </div>
          )}
          {!loading &&
            error === null &&
            decisions.map((decision) => (
              <button
                key={decision.id}
                type="button"
                className="di-decision"
                data-decision-id={decision.id}
                onClick={() => openDecisionFromList(decision.id)}
              >
                <div className="di-decision-top">
                  <span className="di-decision-title">{decision.title}</span>
                </div>
                <div className="di-decision-question">{decision.question}</div>
                {decisionMeta(decision)}
              </button>
            ))}
        </div>
      ) : detailLoading ? (
        <div className="di-inbox-body" aria-busy="true">
          <button type="button" className="di-back" onClick={backFromDetail}>
            ← {detailHistory.length > 0 ? "返回来源" : "返回列表"}
          </button>
          <div className="di-inbox-center">
            <div>
              <div>正在读取关联决策…</div>
              <div className="di-c1-muted">读取完成前不显示上一张卡的结果。</div>
            </div>
          </div>
        </div>
      ) : detailError !== null ? (
        <div className="di-inbox-body">
          <button type="button" className="di-back" onClick={backFromDetail}>
            ← {detailHistory.length > 0 ? "返回来源" : "返回列表"}
          </button>
          <div className="di-inbox-center di-error">
            <div>
              <div>无法读取这条决策</div>
              <div className="di-c1-muted">
                读取未完成；不能据此判断记录已删除，也不会切换 workspace。
              </div>
              <div className="di-c1-error-actions">
                <button
                  type="button"
                  className="di-btn"
                  onClick={() => setDetailNonce((value) => value + 1)}
                >
                  重试读取
                </button>
                <button type="button" className="di-btn" onClick={backFromDetail}>
                  返回
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : detail !== null ? (
        <InboxDetail
          workspaceId={workspaceId}
          sessionId={sessionId}
          decision={detail}
          decisions={decisions}
          backLabel={detailHistory.length > 0 ? "返回来源" : "返回列表"}
          onBack={backFromDetail}
          onChanged={changed}
          onOpenDecision={openRelatedDecision}
        />
      ) : null}
    </div>
  );
}

function InboxWorkspaceView({
  sessionId,
  useWorkspaces,
}: {
  sessionId: string;
  useWorkspaces: UseWorkspaces;
}): React.ReactElement {
  const snapshot = useWorkspaces((value) => value);
  const workspace = snapshot.items.find((candidate) => candidate.sessionIds.includes(sessionId));
  if (workspace !== undefined) {
    return (
      <InboxPanel
        key={`${workspace.workspaceId}:${sessionId}`}
        workspaceId={workspace.workspaceId}
        workspaceTitle={workspace.title}
        sessionId={sessionId}
      />
    );
  }
  if (snapshot.state === "loading" || snapshot.phase === "pending") {
    return (
      <div className="di-inbox">
        <Style />
        <div className="di-inbox-center">正在确定当前会话的 workspace…</div>
      </div>
    );
  }
  return (
    <div className="di-inbox">
      <Style />
      <div className="di-inbox-center di-error">当前会话范围不可用，无法打开决策收件箱。</div>
    </div>
  );
}

function InboxTabBody(props: InboxTabProps): React.ReactElement {
  if (props.sessionId === undefined || props.useWorkspaces === undefined) {
    return (
      <TabErrorBoundary>
        <div className="di-panel">
          <Style />
          <div className="di-center di-error">
            当前会话范围不可用；决策收件箱需要绑定的会话与 workspace 数据。
          </div>
        </div>
      </TabErrorBoundary>
    );
  }
  return (
    <TabErrorBoundary>
      <InboxWorkspaceView sessionId={props.sessionId} useWorkspaces={props.useWorkspaces} />
    </TabErrorBoundary>
  );
}

function DecisionPanelIcon({ size }: { size: number }): React.ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 3.5h11v9h-11z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M5 7h6M5 9.5h3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path
        d="M9.25 10.2l1.1 1.1 1.8-2.2"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DecisionLauncher(): React.ReactElement {
  React.useEffect(() => {
    // The sidebar row selects a main panel by design. Return the main column to
    // the conversation first, then open the right Sidebar once its session
    // surface has been minted. A short bounded retry covers that transition.
    layout?.selectPanel(null);
    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      const opened = openInboxTab(true);
      if (opened || attempts >= 20) {
        window.clearInterval(timer);
        if (!opened) {
          console.warn(
            "[decision-inbox] right Sidebar did not become available after returning to the conversation",
          );
        }
      }
    }, 100);
  }, []);
  return (
    <div className="di-page">
      <Style />
      <div className="di-page-center">正在右侧栏打开决策收件箱…</div>
    </div>
  );
}

export function createClient(_require: RequireFn): ClientDefinition {
  return {
    inject: ["slots", "sidebarRight", "sidebarRightTabs", "layout"],
    apply(ctx) {
      sidebarRight = ctx.sidebarRight;
      layout = ctx.layout;
      const definition = {
        id: "@vellens/decision-inbox",
        kind: "decision-inbox",
        keepMounted: true,
        title: () => "决策收件箱",
        guide: [
          {
            id: "open",
            order: 20,
            title: () => "决策收件箱",
            description: () => "查看当前 workspace 的决策",
          },
        ],
      };
      ctx.effect(() => ctx.sidebarRightTabs.register(definition));
      ctx.slots.inject("sidebar.right.pane.tab", () =>
        ctx.slots.register({ name: "sidebar.right.pane.tab", key: definition.id }, InboxTabBody),
      );
      ctx.slots.inject("sidebar.panellist", () =>
        ctx.slots.register(
          {
            name: "sidebar.panellist",
            id: "decision-inbox",
            order: 20,
            label: "决策收件箱",
          },
          DecisionPanelIcon,
        ),
      );
      ctx.slots.inject("main", () =>
        ctx.slots.register({ name: "main", key: "decision-inbox" }, DecisionLauncher),
      );
    },
  };
}
