import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type RefObject,
} from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  FileText,
  Package,
  PackagePlus,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
  Zap,
} from "lucide-react";
import {
  complianceApi,
  type RuleEvaluationResult,
  type RuleVersion,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import type { OverviewMetrics } from "./OverviewCorridor";
import {
  BTN_ACCENT_SOFT,
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SUBTLE,
  CodeEditorField,
  FieldGroup,
  INPUT_CLS,
  SELECT_CLS,
  SectionEmpty,
  SplitPaneLayout,
  TEXTAREA_CLS,
  TableSkeleton,
  TraceDisclosure,
  UnderlineTabs,
  VerdictPill,
  ViewToolbar,
  WorkbenchPane,
  type TabId,
} from "./ui";

interface Props {
  onError: (msg: string) => void;
  onDataChanged?: () => void;
  overview: OverviewMetrics;
  backendOnline: boolean;
  onNavigate: (tab: TabId) => void;
}

type WorkspaceMode = "compile" | "manual" | "evaluate";

const DEFAULT_PACKS = [
  { label: "RBI KFS 2025", path: "rule-packs/central/rbi_kfs_2025.yaml" },
  { label: "MH Lending Act", path: "rule-packs/states/mh_mla_2014.yaml" },
  { label: "MH Shops Act", path: "rule-packs/states/mh_shops_2017.yaml" },
];

const STARTER_APPLICABILITY_AST = JSON.stringify(
  {
    op: "IN_SET",
    nodeId: "app-state-match",
    fieldPath: "target_state",
    allowedValues: ["MH"],
    negate: false,
  },
  null,
  2
);

const STARTER_RULE_AST = JSON.stringify(
  {
    op: "DECIMAL_CMP",
    nodeId: "apr-cap-check",
    leftFieldPath: "stated_apr_pct",
    operator: "LTE",
    rightLiteral: 18.0,
    tolerance: 0.01,
  },
  null,
  2
);

const STARTER_FIXTURES_JSON = JSON.stringify(
  [
    {
      name: "boundary_pass_18",
      facts: { stated_apr_pct: 18.0 },
      expectedVerdict: "PASS",
    },
    {
      name: "boundary_fail_18_5",
      facts: { stated_apr_pct: 18.5 },
      expectedVerdict: "FAIL",
    },
  ],
  null,
  2
);

const STARTER_COMPILE_METRICS_JSON = JSON.stringify(
  {
    totalClauses: 1,
    schemaValidRate: 1,
    boundaryFixturePassRate: 1,
    astRoundTripRate: 1,
    citationGroundednessRate: 1,
  },
  null,
  2
);

const STARTER_EVAL_FACTS_JSON = JSON.stringify(
  {
    stated_apr_pct: 17.5,
    mh_licence_valid: "true",
    compound_interest_charged: "false",
  },
  null,
  2
);

function buildRuleCodeSlug(title: string): string {
  const stem = title
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 28);
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return `${stem || "CUSTOM_RULE"}_${stamp}`;
}

function parseCompileMetrics(rawJson: string): Array<[string, string]> | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as Record<string, number>;
    const entries: Array<[string, string]> = [];
    if (typeof parsed.totalClauses === "number")
      entries.push(["Conditions", String(parsed.totalClauses)]);
    if (typeof parsed.schemaValidRate === "number")
      entries.push(["Format", `${Math.round(parsed.schemaValidRate * 100)}%`]);
    if (typeof parsed.boundaryFixturePassRate === "number")
      entries.push(["Edge Cases", `${Math.round(parsed.boundaryFixturePassRate * 100)}%`]);
    if (typeof parsed.astRoundTripRate === "number")
      entries.push(["Consistency", `${Math.round(parsed.astRoundTripRate * 100)}%`]);
    if (typeof parsed.citationGroundednessRate === "number")
      entries.push(["Source Match", `${Math.round(parsed.citationGroundednessRate * 100)}%`]);
    return entries.length > 0 ? entries : null;
  } catch {
    return null;
  }
}

function getJsonStatus(
  raw: string,
  options?: { allowBlank?: boolean; requireObject?: boolean }
): { statusText: string; statusTone: "neutral" | "valid" | "error" } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return options?.allowBlank
      ? { statusText: "Optional", statusTone: "neutral" }
      : { statusText: "Required", statusTone: "error" };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (options?.requireObject && (!parsed || typeof parsed !== "object" || Array.isArray(parsed))) {
      return { statusText: "Expected JSON object", statusTone: "error" };
    }
    return { statusText: "Valid JSON", statusTone: "valid" };
  } catch {
    return { statusText: "Invalid JSON", statusTone: "error" };
  }
}

interface CompileFormPaneProps {
  title: string;
  setTitle: (v: string) => void;
  issuer: string;
  setIssuer: (v: string) => void;
  jurisdiction: string;
  setJurisdiction: (v: string) => void;
  validFrom: string;
  setValidFrom: (v: string) => void;
  rawContent: string;
  setRawContent: (v: string) => void;
  ruleId: string;
  setRuleId: (v: string) => void;
  domainPack: string;
  setDomainPack: (v: string) => void;
  citationRef: string;
  setCitationRef: (v: string) => void;
  submitting: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  onFileUpload: (e: ChangeEvent<HTMLInputElement>) => void;
  onFillExample: () => void;
  onSubmit: (e: FormEvent) => void;
}

function CompileFormPane({
  title,
  setTitle,
  issuer,
  setIssuer,
  jurisdiction,
  setJurisdiction,
  validFrom,
  setValidFrom,
  rawContent,
  setRawContent,
  ruleId,
  setRuleId,
  domainPack,
  setDomainPack,
  citationRef,
  setCitationRef,
  submitting,
  fileInputRef,
  onFileUpload,
  onFillExample,
  onSubmit,
}: CompileFormPaneProps) {
  return (
    <WorkbenchPane
      title="Add Custom Rule or Regulation"
      subtitle="Write, paste, or upload any circular, RBI guideline, or internal policy."
      icon={<Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
      actions={
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept=".txt,.md,.csv,.text"
            className="hidden"
            onChange={onFileUpload}
          />
          <button
            type="button"
            disabled={submitting}
            onClick={() => fileInputRef.current?.click()}
            className={BTN_SECONDARY}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Upload Text File</span>
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={onFillExample}
            className={BTN_SECONDARY}
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--wb-accent-hover)]" aria-hidden="true" />
            <span>Try Example</span>
          </button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-3.5">
        <FieldGroup label="Rule or Regulation Name" htmlFor="rule-title-in">
          <input
            id="rule-title-in"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Maximum Penal Interest & Late Fee Cap"
            className={INPUT_CLS}
          />
        </FieldGroup>

        <div className="grid gap-3 sm:grid-cols-3">
          <FieldGroup label="Issued By" htmlFor="rule-issuer-in">
            <select
              id="rule-issuer-in"
              value={issuer}
              onChange={(e) => setIssuer(e.target.value)}
              className={SELECT_CLS}
            >
              <option value="RBI">RBI (Reserve Bank)</option>
              <option value="STATE_GOVT">State Government</option>
              <option value="COMPANY_POLICY">Company Policy</option>
              <option value="SEBI">SEBI / Sectoral</option>
            </select>
          </FieldGroup>

          <FieldGroup label="Applies To" htmlFor="rule-state-in">
            <select
              id="rule-state-in"
              value={jurisdiction}
              onChange={(e) => setJurisdiction(e.target.value)}
              className={SELECT_CLS}
            >
              <option value="ALL">All States (Central)</option>
              <option value="MH">Maharashtra (MH)</option>
              <option value="KA">Karnataka (KA)</option>
              <option value="DL">Delhi (DL)</option>
              <option value="TN">Tamil Nadu (TN)</option>
              <option value="GJ">Gujarat (GJ)</option>
            </select>
          </FieldGroup>

          <FieldGroup label="Effective Date" htmlFor="rule-date-in">
            <input
              id="rule-date-in"
              type="date"
              value={validFrom}
              onChange={(e) => setValidFrom(e.target.value)}
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>
        </div>

        <FieldGroup label="Rule or Regulation Text" htmlFor="rule-text-in">
          <textarea
            id="rule-text-in"
            rows={4}
            value={rawContent}
            onChange={(e) => setRawContent(e.target.value)}
            placeholder="Paste or type the full rule clause here (e.g. For retail lenders in MH, stated APR shall not exceed 18% simple interest per annum)..."
            className={TEXTAREA_CLS}
          />
        </FieldGroup>

        <TraceDisclosure label="Rule code & source reference (optional)">
          <div className="grid gap-3 sm:grid-cols-3">
            <FieldGroup label="Rule Code" htmlFor="rule-id-in">
              <input
                id="rule-id-in"
                value={ruleId}
                onChange={(e) => setRuleId(e.target.value)}
                placeholder="Auto-generated if blank"
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </FieldGroup>
            <FieldGroup label="Category" htmlFor="rule-pack-in">
              <select
                id="rule-pack-in"
                value={domainPack}
                onChange={(e) => setDomainPack(e.target.value)}
                className={`${SELECT_CLS} text-xs`}
              >
                <option value="LENDING_CAP">Interest &amp; Fee Caps</option>
                <option value="KFS_DISCLOSURE">Key Fact Disclosure</option>
                <option value="FAIR_PRACTICE">Fair Practice</option>
                <option value="INTERNAL_POLICY">Company Policy</option>
              </select>
            </FieldGroup>
            <FieldGroup label="Source Reference" htmlFor="rule-cit-in">
              <input
                id="rule-cit-in"
                value={citationRef}
                onChange={(e) => setCitationRef(e.target.value)}
                placeholder="e.g. Circular 2026/Sec 4"
                className={`${INPUT_CLS} text-xs`}
              />
            </FieldGroup>
          </div>
        </TraceDisclosure>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wb-border-subtle)] pt-3">
          <span className="text-[11px] text-[var(--wb-ink-2)]">
            Compiles into <strong className="font-mono text-[var(--wb-ink)]">REVIEW_PENDING</strong>{" "}
            for 4-eyes approval.
          </span>
          <button type="submit" disabled={submitting} className={BTN_PRIMARY}>
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{submitting ? "Adding Rule…" : "Add Rule or Regulation"}</span>
          </button>
        </div>
      </form>
    </WorkbenchPane>
  );
}

interface ManualAstFormPaneProps {
  title: string;
  setTitle: (v: string) => void;
  ruleId: string;
  setRuleId: (v: string) => void;
  issuer: string;
  setIssuer: (v: string) => void;
  jurisdiction: string;
  setJurisdiction: (v: string) => void;
  domainPack: string;
  setDomainPack: (v: string) => void;
  citationRef: string;
  setCitationRef: (v: string) => void;
  validFrom: string;
  setValidFrom: (v: string) => void;
  validTo: string;
  setValidTo: (v: string) => void;
  rawContent: string;
  setRawContent: (v: string) => void;
  applicabilityAstJson: string;
  setApplicabilityAstJson: (v: string) => void;
  ruleAstJson: string;
  setRuleAstJson: (v: string) => void;
  deoGenFixturesJson: string;
  setDeoGenFixturesJson: (v: string) => void;
  compileMetricsJson: string;
  setCompileMetricsJson: (v: string) => void;
  submitting: boolean;
  onResetStarters: () => void;
  onFillExample: () => void;
  onSubmit: (e: FormEvent) => void;
}

function ManualAstFormPane({
  title,
  setTitle,
  ruleId,
  setRuleId,
  issuer,
  setIssuer,
  jurisdiction,
  setJurisdiction,
  domainPack,
  setDomainPack,
  citationRef,
  setCitationRef,
  validFrom,
  setValidFrom,
  validTo,
  setValidTo,
  rawContent,
  setRawContent,
  applicabilityAstJson,
  setApplicabilityAstJson,
  ruleAstJson,
  setRuleAstJson,
  deoGenFixturesJson,
  setDeoGenFixturesJson,
  compileMetricsJson,
  setCompileMetricsJson,
  submitting,
  onResetStarters,
  onFillExample,
  onSubmit,
}: ManualAstFormPaneProps) {
  const appStatus = getJsonStatus(applicabilityAstJson);
  const ruleStatus = getJsonStatus(ruleAstJson);
  const fixturesStatus = getJsonStatus(deoGenFixturesJson, { allowBlank: true });
  const metricsStatus = getJsonStatus(compileMetricsJson, { allowBlank: true });

  return (
    <WorkbenchPane
      title="Manual AST Draft"
      subtitle="Author deterministic AST payloads, boundary fixtures, and compile metrics directly."
      icon={<Code2 className="h-3.5 w-3.5" aria-hidden="true" />}
      actions={
        <>
          <button
            type="button"
            disabled={submitting}
            onClick={onResetStarters}
            className={BTN_SUBTLE}
          >
            Reset JSON
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={onFillExample}
            className={BTN_SECONDARY}
          >
            <Sparkles className="h-3.5 w-3.5 text-[var(--wb-accent-hover)]" aria-hidden="true" />
            <span>Try Example</span>
          </button>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-3.5">
        <div className="grid gap-3 sm:grid-cols-2">
          <FieldGroup label="Rule or Regulation Name" htmlFor="manual-title-in">
            <input
              id="manual-title-in"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. MH APR Ceiling Manual AST"
              className={INPUT_CLS}
            />
          </FieldGroup>
          <FieldGroup label="Rule Code (optional)" htmlFor="manual-rule-id-in">
            <input
              id="manual-rule-id-in"
              value={ruleId}
              onChange={(e) => setRuleId(e.target.value)}
              placeholder="Auto-generated if blank"
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <FieldGroup label="Issuer" htmlFor="manual-issuer-in">
            <input
              id="manual-issuer-in"
              value={issuer}
              onChange={(e) => setIssuer(e.target.value)}
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>
          <FieldGroup label="Jurisdiction" htmlFor="manual-jurisdiction-in">
            <input
              id="manual-jurisdiction-in"
              value={jurisdiction}
              onChange={(e) => setJurisdiction(e.target.value)}
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>
          <FieldGroup label="Domain Pack" htmlFor="manual-pack-in">
            <input
              id="manual-pack-in"
              value={domainPack}
              onChange={(e) => setDomainPack(e.target.value)}
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <FieldGroup label="Citation Ref" htmlFor="manual-citation-in">
            <input
              id="manual-citation-in"
              value={citationRef}
              onChange={(e) => setCitationRef(e.target.value)}
              placeholder="e.g. Circular 2026/Sec 4"
              className={`${INPUT_CLS} text-xs`}
            />
          </FieldGroup>
          <FieldGroup label="Valid From" htmlFor="manual-valid-from">
            <input
              id="manual-valid-from"
              type="date"
              value={validFrom}
              onChange={(e) => setValidFrom(e.target.value)}
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>
          <FieldGroup label="Valid To (optional)" htmlFor="manual-valid-to">
            <input
              id="manual-valid-to"
              type="date"
              value={validTo}
              onChange={(e) => setValidTo(e.target.value)}
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>
        </div>

        <FieldGroup label="Source Regulation Text" htmlFor="manual-source-text">
          <textarea
            id="manual-source-text"
            rows={2}
            value={rawContent}
            onChange={(e) => setRawContent(e.target.value)}
            placeholder="Verbatim statutory clause backing this AST..."
            className={TEXTAREA_CLS}
          />
        </FieldGroup>

        <div className="grid gap-3 xl:grid-cols-2">
          <CodeEditorField
            id="manual-app-ast"
            label="Applicability AST JSON"
            language="json"
            rows={7}
            value={applicabilityAstJson}
            onChange={setApplicabilityAstJson}
            statusText={appStatus.statusText}
            statusTone={appStatus.statusTone}
          />
          <CodeEditorField
            id="manual-rule-ast"
            label="Rule AST JSON"
            language="json"
            rows={7}
            value={ruleAstJson}
            onChange={setRuleAstJson}
            statusText={ruleStatus.statusText}
            statusTone={ruleStatus.statusTone}
          />
        </div>

        <TraceDisclosure label="Boundary fixtures & compile metrics JSON (optional)">
          <div className="grid gap-3 xl:grid-cols-2">
            <CodeEditorField
              id="manual-fixtures-json"
              label="Fixtures JSON"
              language="json"
              rows={6}
              value={deoGenFixturesJson}
              onChange={setDeoGenFixturesJson}
              statusText={fixturesStatus.statusText}
              statusTone={fixturesStatus.statusTone}
            />
            <CodeEditorField
              id="manual-metrics-json"
              label="Compile Metrics JSON"
              language="json"
              rows={6}
              value={compileMetricsJson}
              onChange={setCompileMetricsJson}
              statusText={metricsStatus.statusText}
              statusTone={metricsStatus.statusTone}
            />
          </div>
        </TraceDisclosure>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--wb-border-subtle)] pt-3">
          <span className="text-[11px] text-[var(--wb-ink-2)]">
            Stages directly as <strong className="font-mono text-[var(--wb-ink)]">REVIEW_PENDING</strong>{" "}
            (requires 4-eyes approval).
          </span>
          <button type="submit" disabled={submitting} className={BTN_PRIMARY}>
            <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{submitting ? "Staging Draft…" : "Stage Manual AST Draft"}</span>
          </button>
        </div>
      </form>
    </WorkbenchPane>
  );
}

interface EvaluateRulesPaneProps {
  companyId: string;
  setCompanyId: (v: string) => void;
  companyType: string;
  setCompanyType: (v: string) => void;
  targetState: string;
  setTargetState: (v: string) => void;
  operatingStates: string;
  setOperatingStates: (v: string) => void;
  asOfDate: string;
  setAsOfDate: (v: string) => void;
  factsJson: string;
  setFactsJson: (v: string) => void;
  busy: boolean;
  results: RuleEvaluationResult[] | null;
  onClearResults: () => void;
  onFormatFacts: () => void;
  onSubmit: (e: FormEvent) => void;
}

function EvaluateRulesPane({
  companyId,
  setCompanyId,
  companyType,
  setCompanyType,
  targetState,
  setTargetState,
  operatingStates,
  setOperatingStates,
  asOfDate,
  setAsOfDate,
  factsJson,
  setFactsJson,
  busy,
  results,
  onClearResults,
  onFormatFacts,
  onSubmit,
}: EvaluateRulesPaneProps) {
  const factsStatus = getJsonStatus(factsJson, { requireObject: true });

  return (
    <WorkbenchPane
      title="Evaluate Active Rules"
      subtitle="Dry-run deterministic active rules against a JSON facts snapshot without opening a case."
      icon={<Zap className="h-3.5 w-3.5" aria-hidden="true" />}
      count={results ? results.length : undefined}
      actions={
        <div className="flex items-center gap-1.5">
          <span className="hidden rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--wb-ink-2)] sm:inline-block">
            POST /api/v1/rules/evaluate
          </span>
          {results && (
            <button type="button" onClick={onClearResults} className={BTN_SUBTLE}>
              Clear
            </button>
          )}
        </div>
      }
    >
      <form onSubmit={onSubmit} className="space-y-3.5">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <FieldGroup label="Company ID" htmlFor="eval-company-id">
            <input
              id="eval-company-id"
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              className={`${INPUT_CLS} text-xs`}
            />
          </FieldGroup>
          <FieldGroup label="Company Type" htmlFor="eval-company-type">
            <select
              id="eval-company-type"
              value={companyType}
              onChange={(e) => setCompanyType(e.target.value)}
              className={`${SELECT_CLS} text-xs`}
            >
              <option value="STATE_LENDER">STATE_LENDER</option>
              <option value="RBI_NBFC">RBI_NBFC</option>
              <option value="SCHEDULED_BANK">SCHEDULED_BANK</option>
            </select>
          </FieldGroup>
          <FieldGroup label="Target State" htmlFor="eval-target-state">
            <input
              id="eval-target-state"
              value={targetState}
              onChange={(e) => setTargetState(e.target.value)}
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>
          <FieldGroup label="Operating States" htmlFor="eval-op-states">
            <input
              id="eval-op-states"
              value={operatingStates}
              onChange={(e) => setOperatingStates(e.target.value)}
              placeholder="MH,KA"
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>
          <FieldGroup label="As-Of Date" htmlFor="eval-asof-date">
            <input
              id="eval-asof-date"
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value)}
              className={`${INPUT_CLS} font-mono text-xs`}
            />
          </FieldGroup>
        </div>

        <CodeEditorField
          id="eval-facts-json"
          label="Facts JSON"
          language="json"
          rows={6}
          value={factsJson}
          onChange={setFactsJson}
          statusText={factsStatus.statusText}
          statusTone={factsStatus.statusTone}
          actions={
            <button
              type="button"
              onClick={onFormatFacts}
              className="inline-flex h-6 cursor-pointer items-center rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2 font-mono text-[10px] font-medium text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]"
            >
              Format JSON
            </button>
          }
        />

        <div className="flex items-center justify-end border-t border-[var(--wb-border-subtle)] pt-3">
          <button type="submit" disabled={busy} className={BTN_PRIMARY}>
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{busy ? "Evaluating…" : "Evaluate Active Rules"}</span>
          </button>
        </div>
      </form>

      {results && (
        <div className="mt-4 space-y-2.5 border-t border-[var(--wb-border)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[var(--wb-ink)]">Evaluation Trace</span>
            <span className="font-mono text-[11px] text-[var(--wb-ink-2)] tabular-nums">
              {results.length} {results.length === 1 ? "rule" : "rules"} evaluated
            </span>
          </div>
          {results.length === 0 ? (
            <SectionEmpty message="No active rules matched this as-of date." />
          ) : (
            <ul className="space-y-2">
              {results.map((res) => {
                const verdict = res.applicability?.applicable
                  ? res.trace?.verdict ?? "PASS"
                  : res.applicability?.status ?? "INDETERMINATE";
                const detail =
                  res.trace?.detail ??
                  res.applicability?.trace?.detail ??
                  res.citationRef ??
                  "—";
                return (
                  <li
                    key={`${res.ruleVersionId}-v${res.versionNum}`}
                    className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[var(--wb-ink)]">
                        {res.ruleId} v{res.versionNum}{" "}
                        <span className="text-[var(--wb-ink-2)]">({res.jurisdiction})</span>
                      </span>
                      <VerdictPill status={verdict} />
                    </div>
                    <p className="mt-1 text-[var(--wb-ink-2)]">{detail}</p>
                    <div className="mt-2">
                      <TraceDisclosure label="Full evaluation trace JSON">
                        <pre className="scroll-thin max-h-48 overflow-auto font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                          {JSON.stringify(res, null, 2)}
                        </pre>
                      </TraceDisclosure>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </WorkbenchPane>
  );
}

interface ActiveRulesPaneProps {
  active: RuleVersion[];
  loading: boolean;
  submitting: boolean;
  backendOnline: boolean;
  activeAsOfDate: string;
  setActiveAsOfDate: (v: string) => void;
  overview: OverviewMetrics;
  onNavigate: (tab: TabId) => void;
  onLoadDefaultPack: () => void;
  onRepeal: (versionId: string) => void;
}

function ActiveRulesPane({
  active,
  loading,
  submitting,
  backendOnline,
  activeAsOfDate,
  setActiveAsOfDate,
  overview,
  onNavigate,
  onLoadDefaultPack,
  onRepeal,
}: ActiveRulesPaneProps) {
  return (
    <WorkbenchPane
      title="Active Rules"
      count={backendOnline ? active.length : "—"}
      icon={<CheckCircle2 className="h-3.5 w-3.5 text-[var(--wb-pass-ink)]" aria-hidden="true" />}
      bodyClassName={loading || active.length === 0 ? "p-3.5" : "p-0"}
      actions={
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex h-8 items-center gap-1.5 rounded-md border border-[var(--wb-input-border)] bg-[var(--wb-input-bg)] px-2">
            <label
              htmlFor="active-rules-asof"
              className="text-[11px] font-medium text-[var(--wb-ink-2)]"
            >
              As of
            </label>
            <input
              id="active-rules-asof"
              type="date"
              value={activeAsOfDate}
              onChange={(e) => setActiveAsOfDate(e.target.value)}
              className="bg-transparent font-mono text-[11px] font-medium text-[var(--wb-ink)] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setActiveAsOfDate(new Date().toISOString().slice(0, 10))}
              className="cursor-pointer rounded border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--wb-accent-hover)] hover:border-[var(--wb-accent)]"
            >
              Today
            </button>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("docs")}
            className={BTN_SUBTLE}
          >
            <span className="font-mono tabular-nums">
              {backendOnline ? overview.docExceptionCount : "—"}
            </span>
            <span>Doc Flags</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate("batches")}
            className={BTN_SUBTLE}
          >
            <span className="font-mono tabular-nums">
              {backendOnline ? overview.batchRunCount : "—"}
            </span>
            <span>Batches</span>
          </button>
        </div>
      }
    >
      {loading ? (
        <TableSkeleton rows={3} />
      ) : active.length === 0 ? (
        <SectionEmpty
          message={
            backendOnline
              ? "No active rules yet. Load a built-in pack or add a custom rule above."
              : "Connect to the service to view active rules."
          }
          actionLabel={backendOnline ? "Load RBI KFS 2025" : undefined}
          onAction={backendOnline ? onLoadDefaultPack : undefined}
        />
      ) : (
        <div className="scroll-thin max-h-[320px] overflow-auto">
          <table className="ft-table">
            <thead>
              <tr>
                <th scope="col">Rule</th>
                <th scope="col">Jurisdiction</th>
                <th scope="col">Effective</th>
                <th scope="col" className="text-right">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {active.map((r) => (
                <tr key={r.ruleVersionId} className="wb-item-enter">
                  <td className="max-w-[260px]">
                    <span className="block truncate font-semibold text-[var(--wb-ink)]">
                      {r.title || r.ruleId}
                    </span>
                    <span className="block truncate font-mono text-[11px] text-[var(--wb-ink-2)]">
                      {r.ruleId} v{r.versionNum}
                    </span>
                  </td>
                  <td>
                    <span className="inline-block rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-ink-2)]">
                      {r.jurisdiction}
                    </span>
                  </td>
                  <td className="whitespace-nowrap font-mono text-[11px] text-[var(--wb-ink-2)]">
                    {r.validFrom ?? "—"}
                  </td>
                  <td className="text-right">
                    <button
                      type="button"
                      disabled={submitting}
                      aria-label={`Repeal ${r.title || r.ruleId}`}
                      onClick={() => onRepeal(r.ruleVersionId)}
                      className={BTN_DANGER}
                    >
                      Repeal
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </WorkbenchPane>
  );
}

interface ReviewQueuePaneProps {
  queue: RuleVersion[];
  loading: boolean;
  submitting: boolean;
  backendOnline: boolean;
  sessionSubject?: string;
  onTransition: (versionId: string, action: "approve" | "activate") => void;
}

function ReviewQueuePane({
  queue,
  loading,
  submitting,
  backendOnline,
  sessionSubject,
  onTransition,
}: ReviewQueuePaneProps) {
  return (
    <WorkbenchPane
      title="Waiting Approval"
      subtitle="New custom rules and AST drafts appear here for 4-eyes review before going live."
      count={backendOnline ? queue.length : "—"}
      icon={<ShieldCheck className="h-3.5 w-3.5 text-[var(--wb-accent-hover)]" aria-hidden="true" />}
      className="lg:sticky lg:top-4"
      bodyClassName="p-3.5"
      actions={
        !backendOnline ? (
          <VerdictPill status="Offline" />
        ) : queue.length === 0 ? (
          <VerdictPill status="Clear" />
        ) : (
          <VerdictPill status="REVIEW_PENDING" />
        )
      }
    >
      {loading ? (
        <TableSkeleton rows={3} />
      ) : queue.length === 0 ? (
        <SectionEmpty
          message={
            backendOnline
              ? "No rules waiting for approval. Add a custom rule on the left to review it here."
              : "Review queue unavailable while offline."
          }
        />
      ) : (
        <ul className="scroll-thin max-h-[680px] space-y-2.5 overflow-y-auto pr-0.5">
          {queue.map((r) => {
            const metricPairs = parseCompileMetrics(r.compileMetricsJson);
            const isSelfAuthored = Boolean(
              r.createdBy && sessionSubject && r.createdBy === sessionSubject
            );
            return (
              <li
                key={r.ruleVersionId}
                className="wb-item-enter rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3.5 text-xs text-[var(--wb-ink)]"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="truncate text-[13px] font-semibold text-[var(--wb-ink)]">
                      {r.title || r.ruleId}
                    </h3>
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[var(--wb-ink-2)]">
                      <FileText
                        className="h-3.5 w-3.5 shrink-0 text-[var(--wb-accent-hover)]"
                        aria-hidden="true"
                      />
                      <span>{r.citationRef}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] text-[var(--wb-ink-3)]">
                        {r.ruleId} v{r.versionNum} ({r.jurisdiction})
                      </span>
                    </p>
                  </div>
                  <VerdictPill status={r.status} />
                </div>

                {r.createdBy && (
                  <p className="mt-1.5 font-mono text-[11px] text-[var(--wb-ink-3)]">
                    Drafted by: <span className="text-[var(--wb-ink-2)]">{r.createdBy}</span>
                  </p>
                )}

                {isSelfAuthored && (
                  <p
                    role="note"
                    className="mt-2.5 flex items-center gap-1.5 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--wb-warn-ink)]"
                  >
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Switch to an Approver account to approve your own draft.</span>
                  </p>
                )}

                <div className="mt-3">
                  <TraceDisclosure
                    label="Quality checks"
                    badge={metricPairs ? `${metricPairs.length} checks` : "Details"}
                  >
                    {metricPairs ? (
                      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {metricPairs.map(([label, val]) => (
                          <div
                            key={label}
                            className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)] px-2.5 py-1.5"
                          >
                            <dt className="text-[10px] font-semibold uppercase tracking-wide text-[var(--wb-ink-3)]">
                              {label}
                            </dt>
                            <dd className="mt-0.5 font-mono text-xs font-semibold text-[var(--wb-ink)] tabular-nums">
                              {val}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <pre className="scroll-thin overflow-x-auto font-mono text-[11px] text-[var(--wb-ink)]">
                        {r.compileMetricsJson || "{}"}
                      </pre>
                    )}
                  </TraceDisclosure>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--wb-border-subtle)] pt-2.5">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => onTransition(r.ruleVersionId, "approve")}
                    className={BTN_SECONDARY}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => onTransition(r.ruleVersionId, "activate")}
                    className={BTN_PRIMARY}
                  >
                    Approve &amp; Go Live
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </WorkbenchPane>
  );
}

export function RulesView({
  onError,
  onDataChanged,
  overview,
  backendOnline,
  onNavigate,
}: Props) {
  const { session } = useAuth();
  const actorSubject = session?.subject ?? "compliance-officer-1";
  const actorDisplay = session?.displayName ?? actorSubject;
  const actorRole = session?.primaryRole ?? "COMPLIANCE_OFFICER";
  const actorTenant = session?.tenantId ?? "TENANT_ALPHA";

  const todayIso = new Date().toISOString().slice(0, 10);
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("compile");
  const [queue, setQueue] = useState<RuleVersion[]>([]);
  const [active, setActive] = useState<RuleVersion[]>([]);
  const [activeAsOfDate, setActiveAsOfDate] = useState(todayIso);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [title, setTitle] = useState("");
  const [issuer, setIssuer] = useState("RBI");
  const [jurisdiction, setJurisdiction] = useState("MH");
  const [validFrom, setValidFrom] = useState(todayIso);
  const [validTo, setValidTo] = useState("");
  const [rawContent, setRawContent] = useState("");
  const [ruleId, setRuleId] = useState("");
  const [citationRef, setCitationRef] = useState("");
  const [domainPack, setDomainPack] = useState("LENDING_CAP");

  // Manual AST Draft JSON fields
  const [applicabilityAstJson, setApplicabilityAstJson] = useState(STARTER_APPLICABILITY_AST);
  const [ruleAstJson, setRuleAstJson] = useState(STARTER_RULE_AST);
  const [deoGenFixturesJson, setDeoGenFixturesJson] = useState(STARTER_FIXTURES_JSON);
  const [compileMetricsJson, setCompileMetricsJson] = useState(STARTER_COMPILE_METRICS_JSON);

  // Quick Evaluate Active Rules state
  const [evalCompanyId, setEvalCompanyId] = useState("NBFC-QUICK-EVAL");
  const [evalCompanyType, setEvalCompanyType] = useState("STATE_LENDER");
  const [evalTargetState, setEvalTargetState] = useState("MH");
  const [evalOperatingStates, setEvalOperatingStates] = useState("MH,KA");
  const [evalAsOfDate, setEvalAsOfDate] = useState(todayIso);
  const [evalFactsJson, setEvalFactsJson] = useState(STARTER_EVAL_FACTS_JSON);
  const [evalBusy, setEvalBusy] = useState(false);
  const [evalResults, setEvalResults] = useState<RuleEvaluationResult[] | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function refresh(asOfOverride?: string) {
    const effectiveAsOf = asOfOverride !== undefined ? asOfOverride : activeAsOfDate;
    setLoading(true);
    try {
      const [q, a] = await Promise.all([
        complianceApi.listReviewQueue(),
        complianceApi.listActiveRules(effectiveAsOf || undefined),
      ]);
      setQueue(q);
      setActive(a);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh(activeAsOfDate);
  }, [activeAsOfDate]);

  function handleFillExample() {
    setNotice(null);
    setTitle("State Retail Lending Cap Amendment");
    setIssuer("STATE_GOVT");
    setJurisdiction("MH");
    setValidFrom("2026-01-01");
    setDomainPack("LENDING_CAP");
    setCitationRef("Circular 2026/Sec 4");
    setRuleId("");
    setRawContent(
      "For retail lenders operating in MH, the maximum stated APR shall not exceed 18.0% simple interest per annum."
    );
  }

  function handleResetManualStarters() {
    setApplicabilityAstJson(STARTER_APPLICABILITY_AST);
    setRuleAstJson(STARTER_RULE_AST);
    setDeoGenFixturesJson(STARTER_FIXTURES_JSON);
    setCompileMetricsJson(STARTER_COMPILE_METRICS_JSON);
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      if (!text.trim()) {
        onError("The uploaded regulation file is empty.");
        return;
      }
      setRawContent(text.trim());
      if (!title.trim()) {
        setTitle(file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "));
      }
      if (!citationRef.trim()) {
        setCitationRef(file.name);
      }
      setNotice(
        `Loaded text from "${file.name}". Review the details below and click Add Rule or Regulation.`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not read uploaded file.");
    }
  }

  async function handleLoadPack(label: string, path: string) {
    setSubmitting(true);
    setNotice(null);
    try {
      const loaded = await complianceApi.loadPack(path, true, actorSubject);
      await refresh();
      onDataChanged?.();
      setNotice(
        `Added "${label}" (${loaded.length} ${loaded.length === 1 ? "rule" : "rules"} active).`
      );
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleIngest(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !rawContent.trim()) {
      onError("Please enter both a rule name and the rule or regulation text.");
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const submittedTitle = title.trim();
      const effectiveRuleId = ruleId.trim() || buildRuleCodeSlug(submittedTitle);
      const effectiveCitation = citationRef.trim() || `${issuer} (${validFrom})`;
      const created = await complianceApi.ingestRegulation({
        ruleId: effectiveRuleId,
        issuer,
        jurisdiction,
        domainPack,
        title: submittedTitle,
        citationRef: effectiveCitation,
        rawContent: rawContent.trim(),
        validFrom: validFrom || new Date().toISOString().slice(0, 10),
      });
      setTitle("");
      setRawContent("");
      setRuleId("");
      setCitationRef("");
      await refresh();
      onDataChanged?.();
      setNotice(
        `Added "${submittedTitle}" (${created.length} ${created.length === 1 ? "rule" : "rules"} compiled) to Waiting Approval on the right.`
      );
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  function validateJsonField(label: string, raw: string, allowBlank = false): string | null {
    const trimmed = raw.trim();
    if (!trimmed) {
      return allowBlank ? null : `${label} cannot be empty.`;
    }
    try {
      JSON.parse(trimmed);
      return null;
    } catch (err) {
      return `${label} is invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  async function handleManualDraft(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !rawContent.trim()) {
      onError("Please enter both a rule name and the source regulation text.");
      return;
    }
    const validationErr =
      validateJsonField("Applicability AST JSON", applicabilityAstJson) ??
      validateJsonField("Rule AST JSON", ruleAstJson) ??
      validateJsonField("Boundary Fixtures JSON", deoGenFixturesJson, true) ??
      validateJsonField("Compile Metrics JSON", compileMetricsJson, true);
    if (validationErr) {
      onError(validationErr);
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const effectiveRuleId = ruleId.trim() || buildRuleCodeSlug(title);
      const effectiveCitation = citationRef.trim() || `${issuer} (${validFrom})`;
      const created = await complianceApi.submitManualRuleDraft({
        ruleId: effectiveRuleId,
        issuer,
        jurisdiction,
        domainPack,
        title: title.trim(),
        citationRef: effectiveCitation,
        validFrom: validFrom || todayIso,
        validTo: validTo.trim() || null,
        amendmentType: "ORIGINAL",
        sourceText: rawContent.trim(),
        applicabilityAstJson: applicabilityAstJson.trim(),
        ruleAstJson: ruleAstJson.trim(),
        deoGenFixturesJson: deoGenFixturesJson.trim() || undefined,
        compileMetricsJson: compileMetricsJson.trim() || undefined,
      });
      await refresh();
      onDataChanged?.();
      setNotice(
        `Staged manual AST draft "${created.title || created.ruleId}" (v${created.versionNum}) as REVIEW_PENDING in Waiting Approval.`
      );
      setTitle("");
      setRawContent("");
      setRuleId("");
      setCitationRef("");
      setValidTo("");
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormatEvalFacts() {
    try {
      const parsed: unknown = JSON.parse(evalFactsJson.trim() || "{}");
      setEvalFactsJson(JSON.stringify(parsed, null, 2));
    } catch (err) {
      onError(`Invalid Facts JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleQuickEvaluate(e: FormEvent) {
    e.preventDefault();
    let parsedFacts: Record<string, unknown>;
    try {
      const val: unknown = JSON.parse(evalFactsJson.trim() || "{}");
      if (!val || typeof val !== "object" || Array.isArray(val)) {
        onError('Facts JSON must be a JSON object (e.g. {"stated_apr_pct": 17.5}).');
        return;
      }
      parsedFacts = val as Record<string, unknown>;
    } catch (err) {
      onError(`Invalid Facts JSON: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    setEvalBusy(true);
    try {
      const operatingStates = evalOperatingStates
        .split(",")
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const res = await complianceApi.evaluateActiveRules({
        companyId: evalCompanyId.trim() || undefined,
        companyType: evalCompanyType,
        targetState: evalTargetState.trim().toUpperCase() || undefined,
        operatingStates: operatingStates.length > 0 ? operatingStates : undefined,
        asOfDate: evalAsOfDate || undefined,
        facts: parsedFacts,
      });
      setEvalResults(res);
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setEvalBusy(false);
    }
  }

  async function handleTransition(
    versionId: string,
    action: "approve" | "activate" | "repeal"
  ) {
    setSubmitting(true);
    setNotice(null);
    try {
      if (action === "approve") await complianceApi.approveVersion(versionId, actorSubject);
      if (action === "activate") await complianceApi.activateVersion(versionId, actorSubject);
      if (action === "repeal") {
        await complianceApi.repealVersion(
          versionId,
          actorSubject,
          new Date().toISOString().slice(0, 10)
        );
      }
      await refresh();
      onDataChanged?.();
      setNotice(
        action === "activate"
          ? "Rule approved and moved to Active Rules."
          : action === "approve"
            ? "Rule marked approved."
            : "Rule repealed from Active Rules."
      );
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="wb-view-enter space-y-4">
      <ViewToolbar
        className="rounded-md border border-[var(--wb-border)]"
        left={
          <UnderlineTabs
            ariaLabel="Rule workspace mode"
            activeTab={workspaceMode}
            onChange={setWorkspaceMode}
            tabs={[
              {
                id: "compile",
                label: "Author & Compile",
                icon: <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />,
              },
              {
                id: "manual",
                label: "Manual AST Draft",
                icon: <Code2 className="h-3.5 w-3.5" aria-hidden="true" />,
              },
              {
                id: "evaluate",
                label: "Evaluate Active Rules",
                count: evalResults?.length,
                icon: <Zap className="h-3.5 w-3.5" aria-hidden="true" />,
              },
            ]}
          />
        }
        right={
          <>
            <div
              aria-label="Verified reviewer identity"
              className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2.5 py-1 text-[11px] text-[var(--wb-ink-2)]"
            >
              <ShieldCheck
                className="h-3.5 w-3.5 shrink-0 text-[var(--wb-accent-hover)]"
                aria-hidden="true"
              />
              <span className="truncate">
                Signed in as{" "}
                <strong className="font-semibold text-[var(--wb-ink)]">{actorDisplay}</strong>{" "}
                <span className="font-mono text-[10px]">({actorRole})</span> ·{" "}
                <span className="font-mono text-[10px] font-semibold text-[var(--wb-ink)]">
                  {actorTenant}
                </span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("packs")}
              className={BTN_ACCENT_SOFT}
            >
              <Package className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Manage Signed Jurisdiction Packs</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => void refresh()}
              className={BTN_SECONDARY}
              aria-label="Refresh rules and review queue"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          </>
        }
      />

      {notice && (
        <div
          role="status"
          className="wb-item-enter flex flex-wrap items-center justify-between gap-3 rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] px-3.5 py-2 text-xs font-medium text-[var(--wb-pass-ink)]"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{notice}</span>
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-surface)] px-2 text-[11px] font-semibold text-[var(--wb-pass-ink)] hover:bg-[var(--wb-bg)]"
          >
            <X className="h-3 w-3" aria-hidden="true" />
            <span>Dismiss</span>
          </button>
        </div>
      )}

      <SplitPaneLayout
        ratio="6/6"
        left={
          <>
            {workspaceMode === "compile" && (
              <CompileFormPane
                title={title}
                setTitle={setTitle}
                issuer={issuer}
                setIssuer={setIssuer}
                jurisdiction={jurisdiction}
                setJurisdiction={setJurisdiction}
                validFrom={validFrom}
                setValidFrom={setValidFrom}
                rawContent={rawContent}
                setRawContent={setRawContent}
                ruleId={ruleId}
                setRuleId={setRuleId}
                domainPack={domainPack}
                setDomainPack={setDomainPack}
                citationRef={citationRef}
                setCitationRef={setCitationRef}
                submitting={submitting}
                fileInputRef={fileInputRef}
                onFileUpload={(e) => void handleFileUpload(e)}
                onFillExample={handleFillExample}
                onSubmit={handleIngest}
              />
            )}

            {workspaceMode === "manual" && (
              <ManualAstFormPane
                title={title}
                setTitle={setTitle}
                ruleId={ruleId}
                setRuleId={setRuleId}
                issuer={issuer}
                setIssuer={setIssuer}
                jurisdiction={jurisdiction}
                setJurisdiction={setJurisdiction}
                domainPack={domainPack}
                setDomainPack={setDomainPack}
                citationRef={citationRef}
                setCitationRef={setCitationRef}
                validFrom={validFrom}
                setValidFrom={setValidFrom}
                validTo={validTo}
                setValidTo={setValidTo}
                rawContent={rawContent}
                setRawContent={setRawContent}
                applicabilityAstJson={applicabilityAstJson}
                setApplicabilityAstJson={setApplicabilityAstJson}
                ruleAstJson={ruleAstJson}
                setRuleAstJson={setRuleAstJson}
                deoGenFixturesJson={deoGenFixturesJson}
                setDeoGenFixturesJson={setDeoGenFixturesJson}
                compileMetricsJson={compileMetricsJson}
                setCompileMetricsJson={setCompileMetricsJson}
                submitting={submitting}
                onResetStarters={handleResetManualStarters}
                onFillExample={handleFillExample}
                onSubmit={handleManualDraft}
              />
            )}

            {workspaceMode === "evaluate" && (
              <EvaluateRulesPane
                companyId={evalCompanyId}
                setCompanyId={setEvalCompanyId}
                companyType={evalCompanyType}
                setCompanyType={setEvalCompanyType}
                targetState={evalTargetState}
                setTargetState={setEvalTargetState}
                operatingStates={evalOperatingStates}
                setOperatingStates={setEvalOperatingStates}
                asOfDate={evalAsOfDate}
                setAsOfDate={setEvalAsOfDate}
                factsJson={evalFactsJson}
                setFactsJson={setEvalFactsJson}
                busy={evalBusy}
                results={evalResults}
                onClearResults={() => setEvalResults(null)}
                onFormatFacts={handleFormatEvalFacts}
                onSubmit={handleQuickEvaluate}
              />
            )}

            <WorkbenchPane
              title="Built-in Rule Packs"
              subtitle="One click loads official statutory packs directly into Active Rules."
              icon={<PackagePlus className="h-3.5 w-3.5" aria-hidden="true" />}
              bodyClassName="p-3"
              actions={
                <button
                  type="button"
                  onClick={() => onNavigate("packs")}
                  className={BTN_SUBTLE}
                >
                  <Package className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Signed Packs Catalog</span>
                </button>
              }
            >
              <div className="flex flex-wrap items-center gap-2">
                {DEFAULT_PACKS.map((p) => (
                  <button
                    key={p.path}
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleLoadPack(p.label, p.path)}
                    className={BTN_SECONDARY}
                  >
                    + {p.label}
                  </button>
                ))}
              </div>
            </WorkbenchPane>

            <ActiveRulesPane
              active={active}
              loading={loading}
              submitting={submitting}
              backendOnline={backendOnline}
              activeAsOfDate={activeAsOfDate}
              setActiveAsOfDate={setActiveAsOfDate}
              overview={overview}
              onNavigate={onNavigate}
              onLoadDefaultPack={() =>
                void handleLoadPack(DEFAULT_PACKS[0].label, DEFAULT_PACKS[0].path)
              }
              onRepeal={(versionId) => void handleTransition(versionId, "repeal")}
            />
          </>
        }
        right={
          <ReviewQueuePane
            queue={queue}
            loading={loading}
            submitting={submitting}
            backendOnline={backendOnline}
            sessionSubject={session?.subject}
            onTransition={(versionId, action) => void handleTransition(versionId, action)}
          />
        }
      />
    </div>
  );
}
