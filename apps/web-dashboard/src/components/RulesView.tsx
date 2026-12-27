import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Code2,
  FileText,
  Package,
  PackagePlus,
  Play,
  ShieldCheck,
  Sparkles,
  Upload,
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
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  SurfaceCard,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  WorkspaceSplit,
  type TabId,
} from "./ui";

interface Props {
  onError: (msg: string) => void;
  onDataChanged?: () => void;
  overview: OverviewMetrics;
  backendOnline: boolean;
  onNavigate: (tab: TabId) => void;
}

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
  const [queue, setQueue] = useState<RuleVersion[]>([]);
  const [active, setActive] = useState<RuleVersion[]>([]);
  const [activeAsOfDate, setActiveAsOfDate] = useState(todayIso);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [addMode, setAddMode] = useState<"ai" | "manual">("ai");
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

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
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
      setNotice(`Loaded text from "${file.name}". Review the details below and click Add Rule or Regulation.`);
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
      setNotice(`Added "${label}" (${loaded.length} ${loaded.length === 1 ? "rule" : "rules"} active).`);
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleIngest(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim() || !rawContent.trim()) {
      onError("Please enter both a rule name and the rule or regulation text.");
      return;
    }
    setSubmitting(true);
    setNotice(null);
    try {
      const effectiveRuleId = ruleId.trim() || buildRuleCodeSlug(title);
      const effectiveCitation = citationRef.trim() || `${issuer} (${validFrom})`;
      const created = await complianceApi.ingestRegulation({
        ruleId: effectiveRuleId,
        issuer,
        jurisdiction,
        domainPack,
        title: title.trim(),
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
        `Added "${title.trim()}" (${created.length} ${created.length === 1 ? "rule" : "rules"} compiled) to Waiting Approval on the right.`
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
      return allowBlank ? "" : `${label} cannot be empty.`;
    }
    try {
      JSON.parse(trimmed);
      return null;
    } catch (err) {
      return `${label} is invalid JSON: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  async function handleManualDraft(e: React.FormEvent) {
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

  async function handleQuickEvaluate(e: React.FormEvent) {
    e.preventDefault();
    let parsedFacts: Record<string, unknown>;
    try {
      const val: unknown = JSON.parse(evalFactsJson.trim() || "{}");
      if (!val || typeof val !== "object" || Array.isArray(val)) {
        onError("Facts JSON must be a JSON object (e.g. {\"stated_apr_pct\": 17.5}).");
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
            : "Rule removed from Active Rules."
      );
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="wb-view-enter space-y-5">
      {notice && (
        <div
          role="status"
          className="wb-item-enter flex items-center justify-between gap-3 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-bold text-[#065F46]"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="cursor-pointer rounded-full border border-[#A7F3D0] bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#065F46] hover:bg-emerald-50"
          >
            Dismiss
          </button>
        </div>
      )}

      <WorkspaceSplit
        ratio="6/6"
        primary={
          <>
            <SurfaceCard
              title="Add Custom Rule or Regulation"
              highlightWord="Rule or Regulation"
              subtitle="Write, paste, or upload any circular, RBI guideline, or internal policy."
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="tablist"
                    aria-label="Rule authoring mode"
                    className="inline-flex rounded-full border border-slate-200 bg-slate-100 p-0.5 text-xs font-bold"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={addMode === "ai"}
                      onClick={() => setAddMode("ai")}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 transition ${
                        addMode === "ai"
                          ? "bg-white text-[#1D4ED8] shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      <span>AI Compile Circular</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={addMode === "manual"}
                      onClick={() => setAddMode("manual")}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-3 py-1 transition ${
                        addMode === "manual"
                          ? "bg-white text-[#1D4ED8] shadow-xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <Code2 className="h-3 w-3" aria-hidden="true" />
                      <span>Manual AST Draft</span>
                    </button>
                  </div>
                  {addMode === "ai" && (
                    <>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".txt,.md,.csv,.text"
                        className="hidden"
                        onChange={(e) => void handleFileUpload(e)}
                      />
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => fileInputRef.current?.click()}
                        className={SOFT_PILL_BTN_CLS}
                      >
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Upload Text File</span>
                      </button>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={handleFillExample}
                        className={SOFT_PILL_BTN_CLS}
                      >
                        <Sparkles className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                        <span>Try Example</span>
                      </button>
                    </>
                  )}
                </div>
              }
            >
              {addMode === "ai" ? (
                <form onSubmit={handleIngest} className="space-y-3.5">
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
                        className={INPUT_CLS}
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
                        className={INPUT_CLS}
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
                      className={INPUT_CLS}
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
                          className={`${INPUT_CLS} text-xs`}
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

                  <div className="flex items-center justify-end pt-1">
                    <button type="submit" disabled={submitting} className={DARK_PILL_BTN_CLS}>
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      {submitting ? "Adding Rule…" : "Add Rule or Regulation"}
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleManualDraft} className="space-y-3.5">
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
                      className={INPUT_CLS}
                    />
                  </FieldGroup>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <FieldGroup label="Applicability AST JSON" htmlFor="manual-app-ast">
                      <textarea
                        id="manual-app-ast"
                        rows={6}
                        value={applicabilityAstJson}
                        onChange={(e) => setApplicabilityAstJson(e.target.value)}
                        className={`${INPUT_CLS} font-mono text-[11px]`}
                      />
                    </FieldGroup>
                    <FieldGroup label="Rule AST JSON" htmlFor="manual-rule-ast">
                      <textarea
                        id="manual-rule-ast"
                        rows={6}
                        value={ruleAstJson}
                        onChange={(e) => setRuleAstJson(e.target.value)}
                        className={`${INPUT_CLS} font-mono text-[11px]`}
                      />
                    </FieldGroup>
                  </div>

                  <TraceDisclosure label="Boundary fixtures & compile metrics JSON (optional)">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <FieldGroup label="Fixtures JSON" htmlFor="manual-fixtures-json">
                        <textarea
                          id="manual-fixtures-json"
                          rows={5}
                          value={deoGenFixturesJson}
                          onChange={(e) => setDeoGenFixturesJson(e.target.value)}
                          className={`${INPUT_CLS} font-mono text-[11px]`}
                        />
                      </FieldGroup>
                      <FieldGroup label="Compile Metrics JSON" htmlFor="manual-metrics-json">
                        <textarea
                          id="manual-metrics-json"
                          rows={5}
                          value={compileMetricsJson}
                          onChange={(e) => setCompileMetricsJson(e.target.value)}
                          className={`${INPUT_CLS} font-mono text-[11px]`}
                        />
                      </FieldGroup>
                    </div>
                  </TraceDisclosure>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] font-medium text-slate-500">
                      Stages directly as <strong className="font-mono">REVIEW_PENDING</strong> (requires 4-eyes approval).
                    </span>
                    <button type="submit" disabled={submitting} className={DARK_PILL_BTN_CLS}>
                      <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {submitting ? "Staging Draft…" : "Stage Manual AST Draft"}
                    </button>
                  </div>
                </form>
              )}
            </SurfaceCard>

            <SurfaceCard
              title="Built-in Rule Packs"
              highlightWord="Rule Packs"
              titleIcon={<PackagePlus className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />}
              subtitle="One click adds ready-made official regulations directly into Active Rules."
              actions={
                <button
                  type="button"
                  onClick={() => onNavigate("packs")}
                  className={MOSS_PILL_BTN_CLS}
                >
                  <Package className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Manage Signed Jurisdiction Packs</span>
                </button>
              }
            >
              <div className="flex flex-wrap items-center gap-2">
                {DEFAULT_PACKS.map((p) => (
                  <button
                    key={p.path}
                    type="button"
                    disabled={submitting}
                    onClick={() => handleLoadPack(p.label, p.path)}
                    className={SOFT_PILL_BTN_CLS}
                  >
                    + {p.label}
                  </button>
                ))}
              </div>
            </SurfaceCard>

            <SurfaceCard
              title={`Active Rules (${backendOnline ? active.length : "—"})`}
              highlightWord="Active Rules"
              titleIcon={<CheckCircle2 className="h-4 w-4 text-[#059669]" aria-hidden="true" />}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1">
                    <label
                      htmlFor="active-rules-asof"
                      className="text-[11px] font-bold text-slate-600"
                    >
                      As of
                    </label>
                    <input
                      id="active-rules-asof"
                      type="date"
                      value={activeAsOfDate}
                      onChange={(e) => setActiveAsOfDate(e.target.value)}
                      className="bg-transparent font-mono text-[11px] font-semibold text-slate-900 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setActiveAsOfDate(new Date().toISOString().slice(0, 10))}
                      className="cursor-pointer rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-[#1D4ED8] hover:bg-blue-50"
                    >
                      Today
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate("docs")}
                    className="cursor-pointer rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-bold text-slate-700 hover:border-blue-300 hover:text-[#1D4ED8]"
                  >
                    {backendOnline ? overview.docExceptionCount : "—"} Doc Flags
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate("batches")}
                    className="cursor-pointer rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-bold text-slate-700 hover:border-blue-300 hover:text-[#1D4ED8]"
                  >
                    {backendOnline ? overview.batchRunCount : "—"} Batches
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
                  onAction={
                    backendOnline
                      ? () => handleLoadPack(DEFAULT_PACKS[0].label, DEFAULT_PACKS[0].path)
                      : undefined
                  }
                />
              ) : (
                <ul className="scroll-thin max-h-[290px] divide-y divide-slate-100 overflow-y-auto pr-1 text-xs">
                  {active.map((r) => (
                    <li
                      key={r.ruleVersionId}
                      className="wb-item-enter flex items-center justify-between gap-2 py-2.5"
                    >
                      <div className="min-w-0">
                        <span className="block truncate font-bold text-slate-900">
                          {r.title || r.ruleId}
                        </span>
                        <span className="text-slate-500">
                          <span className="font-mono text-[11px]">{r.ruleId} v{r.versionNum}</span> ·{" "}
                          {r.jurisdiction} · {r.validFrom ?? "—"}
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleTransition(r.ruleVersionId, "repeal")}
                        className="min-h-[36px] shrink-0 cursor-pointer rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-1 text-xs font-bold text-[#991B1B] hover:bg-red-100 disabled:opacity-45"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </SurfaceCard>
          </>
        }
        secondary={
          <SurfaceCard
            title={`Waiting Approval (${backendOnline ? queue.length : "—"})`}
            highlightWord="Approval"
            titleIcon={<ShieldCheck className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />}
            subtitle="New custom rules appear here for one-click review before going live."
            actions={
              !backendOnline ? (
                <VerdictPill status="Offline" />
              ) : queue.length === 0 ? (
                <VerdictPill status="Clear" />
              ) : undefined
            }
            bodyClassName="space-y-4 p-5"
          >
            <div
              aria-label="Verified reviewer identity"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700"
            >
              <span className="font-medium">
                Signed in as <strong className="font-bold text-slate-900">{actorDisplay}</strong>{" "}
                <span className="font-mono text-[11px] text-slate-600">({actorRole})</span> ·{" "}
                <span className="font-mono text-[11px] font-semibold text-slate-800">
                  {actorTenant}
                </span>
              </span>
              <span className="rounded-full bg-[#EFF6FF] px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#1D4ED8] ring-1 ring-blue-200">
                Verified Identity
              </span>
            </div>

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
              <ul className="scroll-thin max-h-[540px] space-y-3 overflow-y-auto pr-1">
                {queue.map((r) => {
                  const metricPairs = parseCompileMetrics(r.compileMetricsJson);
                  const isSelfAuthored = Boolean(
                    r.createdBy && session?.subject && r.createdBy === session.subject
                  );
                  return (
                    <li
                      key={r.ruleVersionId}
                      className="wb-item-enter ft-well rounded-xl p-4 text-xs text-slate-900"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-slate-900">
                          {r.title || r.ruleId}
                        </span>
                        <VerdictPill status={r.status} />
                      </div>
                      <p className="mt-1 font-medium text-slate-600">
                        <FileText className="mr-1 inline h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                        {r.citationRef} ·{" "}
                        <span className="font-mono text-[11px] text-slate-500">
                          {r.ruleId} v{r.versionNum} ({r.jurisdiction})
                        </span>
                      </p>
                      {r.createdBy && (
                        <p className="mt-1 font-mono text-[11px] text-slate-500">
                          Drafted by: {r.createdBy}
                        </p>
                      )}

                      {isSelfAuthored && (
                        <p
                          role="note"
                          className="mt-2.5 rounded-lg border border-amber-200 bg-[#FFFBEB] px-3 py-1.5 text-[11px] font-semibold text-amber-900"
                        >
                          Switch to an Approver account to approve your own draft.
                        </p>
                      )}

                      <div className="mt-3">
                        <TraceDisclosure
                          label="Quality checks"
                          badge={metricPairs ? `${metricPairs.length} checks` : "Details"}
                        >
                          {metricPairs ? (
                            <dl className="grid grid-cols-3 gap-2">
                              {metricPairs.map(([label, val]) => (
                                <div key={label} className="rounded-lg border border-slate-200 bg-white p-2">
                                  <dt className="text-[10px] font-bold uppercase text-slate-500">
                                    {label}
                                  </dt>
                                  <dd className="font-mono text-xs font-extrabold text-slate-900">
                                    {val}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          ) : (
                            <pre className="overflow-x-auto font-mono text-[11px] text-slate-800">
                              {r.compileMetricsJson || "{}"}
                            </pre>
                          )}
                        </TraceDisclosure>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handleTransition(r.ruleVersionId, "approve")}
                          className={SOFT_PILL_BTN_CLS}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => handleTransition(r.ruleVersionId, "activate")}
                          className={MOSS_PILL_BTN_CLS}
                        >
                          Approve &amp; Go Live
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SurfaceCard>
        }
      />

      <SurfaceCard
        title="Quick Evaluate Active Rules"
        highlightWord="Quick Evaluate"
        titleIcon={<Zap className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />}
        subtitle="Dry-run deterministic active rules against a JSON facts snapshot without opening a case."
      >
        <TraceDisclosure
          label="Open bitemporal rule evaluator"
          badge={evalResults ? `${evalResults.length} rules evaluated` : "POST /api/v1/rules/evaluate"}
        >
          <form onSubmit={handleQuickEvaluate} className="space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <FieldGroup label="Company ID" htmlFor="eval-company-id">
                <input
                  id="eval-company-id"
                  value={evalCompanyId}
                  onChange={(e) => setEvalCompanyId(e.target.value)}
                  className={`${INPUT_CLS} text-xs`}
                />
              </FieldGroup>
              <FieldGroup label="Company Type" htmlFor="eval-company-type">
                <select
                  id="eval-company-type"
                  value={evalCompanyType}
                  onChange={(e) => setEvalCompanyType(e.target.value)}
                  className={`${INPUT_CLS} text-xs`}
                >
                  <option value="STATE_LENDER">STATE_LENDER</option>
                  <option value="RBI_NBFC">RBI_NBFC</option>
                  <option value="SCHEDULED_BANK">SCHEDULED_BANK</option>
                </select>
              </FieldGroup>
              <FieldGroup label="Target State" htmlFor="eval-target-state">
                <input
                  id="eval-target-state"
                  value={evalTargetState}
                  onChange={(e) => setEvalTargetState(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </FieldGroup>
              <FieldGroup label="Operating States" htmlFor="eval-op-states">
                <input
                  id="eval-op-states"
                  value={evalOperatingStates}
                  onChange={(e) => setEvalOperatingStates(e.target.value)}
                  placeholder="MH,KA"
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </FieldGroup>
              <FieldGroup label="As-Of Date" htmlFor="eval-asof-date">
                <input
                  id="eval-asof-date"
                  type="date"
                  value={evalAsOfDate}
                  onChange={(e) => setEvalAsOfDate(e.target.value)}
                  className={`${INPUT_CLS} font-mono text-xs`}
                />
              </FieldGroup>
            </div>

            <FieldGroup label="Facts JSON" htmlFor="eval-facts-json">
              <textarea
                id="eval-facts-json"
                rows={4}
                value={evalFactsJson}
                onChange={(e) => setEvalFactsJson(e.target.value)}
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </FieldGroup>

            <div className="flex items-center justify-end">
              <button type="submit" disabled={evalBusy} className={DARK_PILL_BTN_CLS}>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                {evalBusy ? "Evaluating…" : "Evaluate Active Rules"}
              </button>
            </div>
          </form>

          {evalResults && (
            <div className="mt-4 space-y-2.5 border-t border-slate-200 pt-4">
              {evalResults.length === 0 ? (
                <SectionEmpty message="No active rules matched this as-of date." />
              ) : (
                <ul className="space-y-2.5">
                  {evalResults.map((res) => {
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
                        className="ft-well rounded-xl p-3.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-bold text-slate-900">
                            {res.ruleId} v{res.versionNum} ({res.jurisdiction})
                          </span>
                          <VerdictPill status={verdict} />
                        </div>
                        <p className="mt-1 font-medium text-slate-600">{detail}</p>
                        <div className="mt-2">
                          <TraceDisclosure label="Full evaluation trace JSON">
                            <pre className="max-h-48 overflow-auto font-mono text-[11px] text-slate-800">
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
        </TraceDisclosure>
      </SurfaceCard>
    </div>
  );
}
