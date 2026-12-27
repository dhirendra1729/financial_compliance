export type AuthMode = "dev" | "oidc" | "offline";

export interface DevPersona {
  personaId: string;
  subject: string;
  tenantId: string;
  role: string;
  roles: string[];
  displayName: string;
  description: string;
}

export interface AuthModeResponse {
  mode: string;
  oidcConfigured: boolean;
  oidcIssuerUri: string;
  personas: DevPersona[];
}

export interface DevTokenResponse {
  token: string;
  subject: string;
  tenantId: string;
  roles: string[];
  displayName: string;
  expiresAt: string;
}

export interface AuthenticatedUser {
  subject: string;
  tenantId: string;
  primaryRole: string;
  roles: string[];
  displayName: string;
}

export interface SystemHealth {
  service?: string;
  status?: string;
  springCore?: string;
  postgres: string;
  pythonLlm: Record<string, string>;
}

export interface ExceptionCaseDto {
  caseId: string;
  tenantId: string;
  originType: string;
  originRefId: string;
  dedupKey: string;
  companyId: string | null;
  ruleId: string;
  ruleVersionNum: number | null;
  verdictOutcome: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW" | string;
  waivable: boolean;
  status: string;
  slaDueAt: string;
  slaBreachedAt: string | null;
  assigneeSubject: string | null;
  occurrenceCount: number;
  summaryText: string | null;
  z3RemediationJson: string | null;
  remediationEvidenceJson: string;
  externalTicketRefsJson: string;
  verifiedReAuditRefId: string | null;
  closedBy: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastSeenAt: string;
}

export interface CaseActivityEventDto {
  activityId: string;
  tenantId: string;
  caseId: string;
  eventType: string;
  actorSubject: string;
  detailsJson: string;
  createdAt: string;
}

export interface WaiverRequestDto {
  waiverId: string;
  tenantId: string;
  caseId: string;
  ruleId: string;
  scopeKey: string;
  justification: string;
  compensatingControl: string;
  requestedBy: string;
  approverSubject: string | null;
  reviewNotes: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED" | "REVOKED" | string;
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string;
}

export interface CaseDetailDto {
  exceptionCase: ExceptionCaseDto;
  activity: CaseActivityEventDto[];
  waivers: WaiverRequestDto[];
}

export interface RuleVersion {
  ruleVersionId: string;
  ruleId: string;
  issuer: string;
  jurisdiction: string;
  domainPack: string;
  title: string;
  versionNum: number;
  status: string;
  validFrom: string | null;
  validTo: string | null;
  citationRef: string;
  sourceText: string;
  astSha256: string;
  compileMetricsJson: string;
  approvedBy: string | null;
  tenantId?: string | null;
  createdBy?: string | null;
  activatedBy?: string | null;
}

export interface DocumentAuditRecord {
  auditRunId: string;
  companyId: string;
  companyType: string;
  targetState: string;
  asOfDate: string;
  overallVerdict: string;
  docSha256: string;
  ipiFlagsJson: string;
  missingFieldsJson: string;
  factsJson: string;
  traceJson: string;
  parentRunId: string | null;
  createdAt: string;
}

export interface TraceNodeDto {
  nodeId: string;
  op: string;
  verdict: string;
  detail?: string;
  quotedSourceText?: string;
  missingFields?: string[];
}

export interface DocumentRuleResult {
  ruleId: string;
  versionNum: number;
  jurisdiction: string;
  citationRef: string;
  applicability: { applicable: boolean; status: string; trace?: TraceNodeDto | null };
  trace?: TraceNodeDto | null;
}

export interface DocumentAuditResult {
  auditRunId: string;
  companyId: string;
  companyType: string;
  targetState: string;
  asOfDate: string;
  overallVerdict: string;
  docSha256: string;
  ipiFlags: string[];
  unverifiedFields: string[];
  missingFields: string[];
  ruleResults?: DocumentRuleResult[];
  results?: DocumentRuleResult[];
}

export interface BatchRunRecord {
  batchId: string;
  companyId: string;
  companyType: string;
  sourceType: string;
  asOfDate: string;
  status: string;
  totalRows: number;
  validRows: number;
  quarantinedRows: number;
  verdictCountsJson: string;
  createdAt: string;
}

export interface QuarantineRow {
  quarantineId?: string;
  rowNumber: number;
  reason: string;
  rawLine: string;
}

export interface ChangeDiffRun {
  diffId: string;
  ruleId: string;
  fromVersion: number;
  toVersion: number;
  asOfDate: string;
  totalDocDiffs: number;
  totalBatchDiffs: number;
  changedCount: number;
  createdAt: string;
}

export interface ChangeDiffItem {
  itemId: string;
  surface: string;
  sourceRefId: string;
  newRefId: string;
  ruleId: string;
  oldVerdict: string;
  newVerdict: string;
  changed: boolean;
  deltaSummary: string;
}

export interface KnowledgeChunk {
  chunkId: string;
  sourceKind: string;
  tenantId: string;
  roleAcl: string[];
  ruleId: string | null;
  ruleStatus: string;
  validFrom: string | null;
  validTo: string | null;
  sectionTitle: string;
  content: string;
  rrfScore: number;
}

export interface AssistantCitation {
  chunkId: string;
  ruleId: string | null;
  sectionTitle: string;
  ruleStatus: string;
  validFrom: string | null;
  excerpt: string;
}

export interface AssistantChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AssistantQueryResponse {
  question: string;
  tenantId: string;
  role: string;
  asOfDate: string;
  includeHistory: boolean;
  answer: string;
  grounded: boolean;
  refusalReason: string | null;
  modelUsed: string;
  citations: AssistantCitation[];
  retrievedChunks: KnowledgeChunk[];
}

export interface ChainSummary {
  chainId: string;
  eventCount: number;
  latestSeq: number;
  latestEntryHash: string;
  lastOccurredAt: string;
}

export interface ChainVerificationResult {
  chainId: string;
  valid: boolean;
  totalEvents: number;
  brokenSeq: number | null;
  detail: string;
}

export interface TesseraCheckpoint {
  origin: string;
  treeSize: number;
  rootHashHex: string;
  checkpointText: string;
  verifierKey: string;
}

export interface TesseraInclusionProof {
  verified: boolean;
  leafIndex: number;
  treeSize: number;
  rootHashHex: string;
  leafHashHex: string;
  proofHashesHex: string[];
  checkpointText: string;
}

export type LlmRuntimeMode = "LOCAL_OLLAMA" | "BYOK_API";
export type ProviderDialect = "openai" | "anthropic" | "gemini" | "openai_compatible";

export interface SavedApiKeyDto {
  keyId: string;
  label: string;
  providerDialect: ProviderDialect;
  baseUrl: string;
  modelId: string;
  keyHint: string;
  kekVersion: string;
  lastProbeStatus: string;
  lastProbeError: string | null;
  lastProbedAt: string | null;
  updatedAt: string;
}

export interface LlmSettingsViewDto {
  activeMode: LlmRuntimeMode;
  activeKeyId: string | null;
  consentAccepted: boolean;
  consentAcceptedAt: string | null;
  defaultLocalModel: string;
  keys: SavedApiKeyDto[];
}

export interface SaveKeyCommand {
  label: string;
  providerDialect: ProviderDialect;
  baseUrl: string | null;
  modelId: string;
  apiKey: string;
}

export interface ConnectionProbeResult {
  ok: boolean;
  status: string;
  message: string;
  availableModels: string[];
}

export type DemoInputMode = "PLAIN_ENGLISH" | "STRUCTURED";

export interface DemoPreset {
  presetId: string;
  title: string;
  category: string;
  plainRuleText: string;
  plainScenarioText: string;
  ruleAst: Record<string, unknown>;
  facts: Record<string, unknown>;
  expectedSummary: string;
}

export interface FailingClauseDiagnostic {
  nodeId: string;
  op: string;
  verdict: string;
  title: string;
  detail: string;
  observedSummary: string;
  expectedSummary: string;
  missingFields: string[];
  hint: string;
}

export interface DemoEvaluationResponse {
  supported: boolean;
  unsupportedReason: string | null;
  verdict: string;
  reasoningSummary: string;
  backTranslation: string;
  ruleAst: Record<string, unknown> | null;
  evaluatedFacts: Record<string, unknown>;
  failingClauses: FailingClauseDiagnostic[];
  missingFields: string[];
  trace: TraceNodeDto & { observedValues?: Record<string, unknown>; children?: unknown[] } | null;
  activeLlmMode: string;
  modelUsed: string;
}

export class ApiHttpError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiHttpError";
    this.status = status;
    this.code = code;
  }
}

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "";

let activeAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  activeAuthToken = token && token.trim() ? token.trim() : null;
}

export function getAuthToken(): string | null {
  return activeAuthToken;
}

function buildRequestHeaders(
  initHeaders?: HeadersInit,
  includeJsonContentType = true,
  includeAuth = true
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }
  if (includeAuth && activeAuthToken) {
    headers.Authorization = `Bearer ${activeAuthToken}`;
  }
  if (initHeaders) {
    if (initHeaders instanceof Headers) {
      initHeaders.forEach((value, key) => {
        headers[key] = value;
      });
    } else if (Array.isArray(initHeaders)) {
      for (const [key, value] of initHeaders) {
        headers[key] = value;
      }
    } else {
      Object.assign(headers, initHeaders);
    }
  }
  return headers;
}

function formatApiErrorMessage(
  status: number,
  statusText: string,
  parsed: { message?: string; error?: string; code?: string } | null,
  rawBody: string
): { message: string; code?: string } {
  if (parsed?.code === "MAKER_CHECKER_VIOLATION") {
    const base = parsed.message?.trim() || "You cannot approve or activate a rule version you authored.";
    return {
      code: "MAKER_CHECKER_VIOLATION",
      message: `${base} Switch to an Approver account to approve or activate this rule.`,
    };
  }
  if (status === 401) {
    return {
      code: parsed?.code ?? "UNAUTHORIZED",
      message:
        parsed?.message?.trim()
          ? `Sign-in required (401): ${parsed.message.trim()}`
          : "Sign-in required (401). Select a demo account or sign in with an Enterprise SSO token.",
    };
  }
  if (status === 403) {
    const detail =
      parsed?.message?.trim() ||
      "Your current role does not have permission for this action. Switch to an authorized account.";
    return {
      code: parsed?.code ?? "FORBIDDEN",
      message: `Access denied (403): ${detail}`,
    };
  }
  if (parsed?.message) {
    return {
      code: parsed.code,
      message: `${status} ${parsed.error ?? statusText}: ${parsed.message}`,
    };
  }
  return {
    code: parsed?.code,
    message: rawBody ? `${status} ${statusText}: ${rawBody}` : `${status} ${statusText}`,
  };
}

async function apiJson<T>(
  path: string,
  init?: RequestInit & { skipAuth?: boolean }
): Promise<T> {
  const { skipAuth, ...fetchInit } = init ?? {};
  const headers = buildRequestHeaders(fetchInit.headers, true, !skipAuth);
  const res = await fetch(`${API_BASE}${path}`, {
    ...fetchInit,
    headers,
  });
  if (!res.ok) {
    const body = (await res.text()).trim();
    if (!body && (res.status === 500 || res.status === 502 || res.status === 504)) {
      throw new ApiHttpError(
        res.status,
        "Spring Core service (:8080) is not running. Start backend services to run live checks."
      );
    }
    let parsed: { message?: string; error?: string; code?: string } | null = null;
    if (body.startsWith("{")) {
      try {
        parsed = JSON.parse(body) as { message?: string; error?: string; code?: string };
      } catch {
        parsed = null;
      }
    }
    const formatted = formatApiErrorMessage(res.status, res.statusText, parsed, body);
    throw new ApiHttpError(res.status, formatted.message, formatted.code);
  }
  return res.json() as Promise<T>;
}

export const complianceApi = {
  // Authentication & Session Introspection
  getAuthMode: () => apiJson<AuthModeResponse>("/api/v1/auth/mode", { skipAuth: true }),
  issueDevToken: (personaId: string) =>
    apiJson<DevTokenResponse>("/api/v1/auth/dev-token", {
      method: "POST",
      body: JSON.stringify({ personaId }),
      skipAuth: true,
    }),
  getCurrentUser: (tokenOverride?: string) =>
    apiJson<AuthenticatedUser>(
      "/api/v1/auth/me",
      tokenOverride ? { headers: { Authorization: `Bearer ${tokenOverride}` } } : undefined
    ),

  getHealth: () => apiJson<SystemHealth>("/api/v1/system/health", { skipAuth: true }),

  // Ruleset Lifecycle
  listReviewQueue: () => apiJson<RuleVersion[]>("/api/v1/rules/review-queue"),
  listActiveRules: (asOfDate?: string) =>
    apiJson<RuleVersion[]>(
      `/api/v1/rules/active${asOfDate ? `?asOfDate=${encodeURIComponent(asOfDate)}` : ""}`
    ),
  loadPack: (yamlPath: string, activateWithApproval: boolean, approvedBy: string) =>
    apiJson<RuleVersion[]>("/api/v1/rules/packs/load", {
      method: "POST",
      body: JSON.stringify({ yamlPath, activateWithApproval, approvedBy, reviewNotes: "Loaded from workbench" }),
    }),
  ingestRegulation: (payload: {
    ruleId: string;
    issuer: string;
    jurisdiction: string;
    domainPack: string;
    title: string;
    citationRef: string;
    rawContent: string;
    validFrom: string;
  }) =>
    apiJson<RuleVersion[]>("/api/v1/rules/ingest", {
      method: "POST",
      body: JSON.stringify({ ...payload, sourceType: "text", amendmentType: "ORIGINAL" }),
    }),
  approveVersion: (versionId: string, approvedBy: string) =>
    apiJson<RuleVersion>(`/api/v1/rules/versions/${versionId}/approve`, {
      method: "POST",
      body: JSON.stringify({ approvedBy, reviewNotes: "Approved in workbench" }),
    }),
  activateVersion: (versionId: string, approvedBy: string) =>
    apiJson<RuleVersion>(`/api/v1/rules/versions/${versionId}/activate`, {
      method: "POST",
      body: JSON.stringify({ approvedBy, reviewNotes: "Activated in workbench" }),
    }),
  repealVersion: (versionId: string, approvedBy: string, repealDate: string) =>
    apiJson<RuleVersion>(`/api/v1/rules/versions/${versionId}/repeal`, {
      method: "POST",
      body: JSON.stringify({ approvedBy, repealDate, reviewNotes: "Repealed in workbench" }),
    }),

  // Document Audits
  listDocumentAudits: () => apiJson<DocumentAuditRecord[]>("/api/v1/audits/documents"),
  runDocumentAudit: (payload: {
    companyId: string;
    companyType: string;
    targetState: string;
    asOfDate: string;
    rawContent: string;
  }) =>
    apiJson<DocumentAuditResult>("/api/v1/audits/documents", {
      method: "POST",
      body: JSON.stringify({
        companyId: payload.companyId,
        companyType: payload.companyType,
        operatingStates: [payload.targetState],
        targetState: payload.targetState,
        asOfDate: payload.asOfDate,
        documents: [{ docKind: "KFS_PACKET", sourceType: "text", rawContent: payload.rawContent }],
      }),
    }),
  uploadAuditDocuments: async (payload: {
    companyId: string;
    companyType: string;
    targetState: string;
    asOfDate: string;
    kfs: File;
    loanAgreement?: File | null;
  }): Promise<DocumentAuditResult> => {
    const formData = new FormData();
    formData.append("companyId", payload.companyId);
    formData.append("companyType", payload.companyType);
    formData.append("targetState", payload.targetState);
    if (payload.asOfDate) {
      formData.append("asOfDate", payload.asOfDate);
    }
    formData.append("kfs", payload.kfs);
    if (payload.loanAgreement) {
      formData.append("loanAgreement", payload.loanAgreement);
    }
    // Omit Content-Type so the browser sets multipart/form-data with boundary automatically.
    const headers = buildRequestHeaders(undefined, false, true);
    const res = await fetch(`${API_BASE}/api/v1/audits/documents/upload`, {
      method: "POST",
      headers,
      body: formData,
    });
    if (!res.ok) {
      const body = (await res.text()).trim();
      let parsed: { message?: string; error?: string; code?: string } | null = null;
      if (body.startsWith("{")) {
        try {
          parsed = JSON.parse(body) as { message?: string; error?: string; code?: string };
        } catch {
          parsed = null;
        }
      }
      const formatted = formatApiErrorMessage(res.status, res.statusText, parsed, body);
      throw new ApiHttpError(res.status, formatted.message, formatted.code);
    }
    return res.json() as Promise<DocumentAuditResult>;
  },

  // Customers & Batch
  listBatches: () => apiJson<BatchRunRecord[]>("/api/v1/audits/batches"),
  getQuarantineRows: (batchId: string) =>
    apiJson<QuarantineRow[]>(`/api/v1/customers/mappings/batches/${encodeURIComponent(batchId)}/quarantine`),
  registerMapping: (payload: {
    companyId: string;
    sourceType: "CSV" | "JSON_API";
    headerAllowlistMap: Record<string, string> | null;
    dateFormat: string;
    jsonataExpr: string | null;
  }) =>
    apiJson<Record<string, unknown>>("/api/v1/customers/mappings", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  ingestCsv: (companyId: string, companyType: string, asOfDate: string, csvContent: string) =>
    apiJson<{ batchId: string; totalRows: number; validRows: number; quarantinedRows: number }>(
      `/api/v1/customers/mappings/${encodeURIComponent(companyId)}/ingest-csv`,
      {
        method: "POST",
        body: JSON.stringify({ companyType, asOfDate, csvContent }),
      }
    ),
  runBatch: (batchId: string) =>
    apiJson<Record<string, unknown>>(`/api/v1/audits/batches/${batchId}/run`, { method: "POST" }),
  exportBatchCsvUrl: (batchId: string) =>
    `${API_BASE}/api/v1/audits/batches/${encodeURIComponent(batchId)}/export.csv`,
  downloadBatchCsv: async (batchId: string): Promise<void> => {
    const headers = buildRequestHeaders(undefined, false);
    const res = await fetch(
      `${API_BASE}/api/v1/audits/batches/${encodeURIComponent(batchId)}/export.csv`,
      { headers }
    );
    if (!res.ok) {
      const body = (await res.text()).trim();
      let parsed: { message?: string; error?: string; code?: string } | null = null;
      if (body.startsWith("{")) {
        try {
          parsed = JSON.parse(body) as { message?: string; error?: string; code?: string };
        } catch {
          parsed = null;
        }
      }
      const formatted = formatApiErrorMessage(res.status, res.statusText, parsed, body);
      throw new ApiHttpError(res.status, formatted.message, formatted.code);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = `batch-${batchId}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
  },

  // Change-Diff & Z3 Solver
  listDiffs: () => apiJson<ChangeDiffRun[]>("/api/v1/diff"),
  getDiffDetail: (diffId: string) =>
    apiJson<{ run: ChangeDiffRun; items: ChangeDiffItem[] }>(`/api/v1/diff/${diffId}`),
  runDiff: (payload: {
    ruleId: string;
    fromVersion: number;
    toVersion: number;
    asOfDate: string;
    companyId?: string;
  }) =>
    apiJson<{ diffId: string; changedCount: number; totalDocDiffs: number; totalBatchDiffs: number; items: ChangeDiffItem[] }>(
      "/api/v1/diff",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  analyzeRuleZ3: (ruleId: string, fromVersion: number, toVersion: number) =>
    apiJson<{
      status: string;
      satisfiable: boolean;
      conflictingRuleIds: string[];
      witnessModel: Record<string, unknown>;
      regressionWitness: Record<string, unknown> | null;
      detail: string;
    }>("/api/v1/diff/analyze-rule", {
      method: "POST",
      body: JSON.stringify({ ruleId, fromVersion, toVersion }),
    }),
  remediateFactsZ3: (ruleVersionId: string, currentFacts: Record<string, unknown>, immutableFields: string[]) =>
    apiJson<{
      status: string;
      recommendedChanges: Record<string, { from: unknown; to: unknown }>;
      remediatedFacts: Record<string, unknown>;
      detail: string;
    }>("/api/v1/diff/remediate", {
      method: "POST",
      body: JSON.stringify({ ruleVersionId, currentFacts, immutableFields }),
    }),

  // Employee Bitemporal RLS Q&A
  queryAssistant: (payload: {
    question: string;
    tenantId: string;
    role: string;
    asOfDate?: string;
    includeHistory?: boolean;
    topK?: number;
    history?: AssistantChatTurn[];
  }) =>
    apiJson<AssistantQueryResponse>("/api/v1/assistant/query", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  ingestPolicyChunk: (payload: {
    tenantId: string;
    roleAcl: string[];
    validFrom: string;
    sectionTitle: string;
    content: string;
  }) =>
    apiJson<{ chunkId: string; tenantId: string; sourceKind: string }>(
      "/api/v1/assistant/chunks/policy",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  listAssistantChunks: (tenantId: string, includeHistory = false) =>
    apiJson<KnowledgeChunk[]>(
      `/api/v1/assistant/chunks?tenantId=${encodeURIComponent(tenantId)}&includeHistory=${includeHistory}`
    ),

  // Privacy Vault, Audit Chains & Tessera
  listAuditChains: () => apiJson<ChainSummary[]>("/api/v1/audit/chains"),
  listChainEvents: (chainId: string) =>
    apiJson<Array<{ seq: number; eventId: string; eventType: string; verdict: string; entryHash: string; occurredAt: string }>>(
      `/api/v1/audit/chains/${encodeURIComponent(chainId)}/events`
    ),
  verifyAuditChain: (chainId: string) =>
    apiJson<ChainVerificationResult>(`/api/v1/audit/chains/${encodeURIComponent(chainId)}/verify`),
  vaultIdentity: (payload: {
    companyId: string;
    rawCustomerId: string;
    rawPiiJson: string;
    legalRetentionUntil: string;
    provenanceFields: Record<string, string>;
  }) =>
    apiJson<{ customerPseudonymToken: string; legalRetentionUntil: string; fieldHmacs: Record<string, string> }>(
      "/api/v1/privacy/vault",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  eraseVaultToken: (token: string, asOfDate: string) =>
    apiJson<{ status: string }>(`/api/v1/privacy/vault/${encodeURIComponent(token)}/erase`, {
      method: "POST",
      body: JSON.stringify({ asOfDate }),
    }),
  tesseraHealth: () => apiJson<Record<string, unknown>>("/api/v1/privacy/tessera/health"),
  anchorChainToTessera: (chainId: string) =>
    apiJson<Array<{ eventId: string; leafIndex: number; treeSize: number; rootHash: string }>>(
      `/api/v1/privacy/tessera/anchor/${encodeURIComponent(chainId)}`,
      { method: "POST" }
    ),
  getTesseraCheckpoint: () => apiJson<TesseraCheckpoint>("/api/v1/privacy/tessera/checkpoint"),
  verifyTesseraProof: (eventId: string) =>
    apiJson<TesseraInclusionProof>(`/api/v1/privacy/tessera/proof/${encodeURIComponent(eventId)}`),

  // Runtime LLM Toggle & Encrypted Settings Key Vault
  getLlmSettings: () => apiJson<LlmSettingsViewDto>("/api/v1/settings/llm"),
  createLlmKey: (payload: SaveKeyCommand) =>
    apiJson<SavedApiKeyDto>("/api/v1/settings/llm/keys", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateLlmKey: (keyId: string, payload: SaveKeyCommand) =>
    apiJson<SavedApiKeyDto>(`/api/v1/settings/llm/keys/${encodeURIComponent(keyId)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  testLlmKey: (keyId: string, runFallbackChat = false) =>
    apiJson<ConnectionProbeResult>(
      `/api/v1/settings/llm/keys/${encodeURIComponent(keyId)}/test?runFallbackChat=${runFallbackChat}`,
      { method: "POST" }
    ),
  setLlmMode: (payload: {
    mode: LlmRuntimeMode;
    activeKeyId?: string | null;
    ackExternalRetention?: boolean;
  }) =>
    apiJson<LlmSettingsViewDto>("/api/v1/settings/llm/mode", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  deleteLlmKey: (keyId: string) =>
    apiJson<LlmSettingsViewDto>(`/api/v1/settings/llm/keys/${encodeURIComponent(keyId)}`, {
      method: "DELETE",
    }),
  revokeAllLlmKeys: () =>
    apiJson<LlmSettingsViewDto>("/api/v1/settings/llm/keys", {
      method: "DELETE",
    }),

  // Interactive Ephemeral Rule & Condition Demo
  getDemoPresets: () => apiJson<DemoPreset[]>("/api/v1/demo/presets"),
  evaluateDemo: (payload: {
    inputMode: DemoInputMode;
    plainRuleText?: string | null;
    plainScenarioText?: string | null;
    ruleAst?: Record<string, unknown> | null;
    facts?: Record<string, unknown>;
    companyType?: string;
  }) =>
    apiJson<DemoEvaluationResponse>("/api/v1/demo/evaluate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // BC7 Exception Cases & Dual-Control Waivers
  listCases: (filters?: { status?: string; severity?: string; ruleId?: string; slaBreached?: boolean }) => {
    const qs = new URLSearchParams();
    if (filters?.status) qs.set("status", filters.status);
    if (filters?.severity) qs.set("severity", filters.severity);
    if (filters?.ruleId) qs.set("ruleId", filters.ruleId);
    if (filters?.slaBreached) qs.set("slaBreached", "true");
    const q = qs.toString();
    return apiJson<ExceptionCaseDto[]>(`/api/v2/cases${q ? `?${q}` : ""}`);
  },
  getCaseDetail: (caseId: string) =>
    apiJson<CaseDetailDto>(`/api/v2/cases/${encodeURIComponent(caseId)}`),
  updateCase: (
    caseId: string,
    payload: { assigneeSubject?: string; status?: string; externalTicketRefs?: string[]; notes?: string }
  ) =>
    apiJson<ExceptionCaseDto>(`/api/v2/cases/${encodeURIComponent(caseId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  attachCaseEvidence: (
    caseId: string,
    payload: { evidenceType: string; referenceId: string; notes?: string; submitForVerification?: boolean }
  ) =>
    apiJson<ExceptionCaseDto>(`/api/v2/cases/${encodeURIComponent(caseId)}/evidence`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  requestCaseZ3Remediation: (
    caseId: string,
    currentFacts: Record<string, unknown>,
    immutableFields: string[] = []
  ) =>
    apiJson<ExceptionCaseDto>(`/api/v2/cases/${encodeURIComponent(caseId)}/remediation-proposal`, {
      method: "POST",
      body: JSON.stringify({ currentFacts, immutableFields }),
    }),
  closeCase: (caseId: string, payload: { verifiedReAuditRefId?: string | null; notes?: string }) =>
    apiJson<ExceptionCaseDto>(`/api/v2/cases/${encodeURIComponent(caseId)}/close`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listWaivers: (status?: string) =>
    apiJson<WaiverRequestDto[]>(`/api/v2/waivers${status ? `?status=${encodeURIComponent(status)}` : ""}`),
  createWaiver: (payload: {
    caseId: string;
    scopeKey?: string;
    justification: string;
    compensatingControl: string;
    expiresAt: string;
  }) =>
    apiJson<WaiverRequestDto>("/api/v2/waivers", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  approveWaiver: (waiverId: string, reviewNotes?: string) =>
    apiJson<WaiverRequestDto>(`/api/v2/waivers/${encodeURIComponent(waiverId)}/approve`, {
      method: "POST",
      body: JSON.stringify({ reviewNotes: reviewNotes ?? "" }),
    }),
  rejectWaiver: (waiverId: string, reviewNotes?: string) =>
    apiJson<WaiverRequestDto>(`/api/v2/waivers/${encodeURIComponent(waiverId)}/reject`, {
      method: "POST",
      body: JSON.stringify({ reviewNotes: reviewNotes ?? "" }),
    }),
  revokeWaiver: (waiverId: string, reviewNotes?: string) =>
    apiJson<WaiverRequestDto>(`/api/v2/waivers/${encodeURIComponent(waiverId)}/revoke`, {
      method: "POST",
      body: JSON.stringify({ reviewNotes: reviewNotes ?? "" }),
    }),
  sweepExpiredWaivers: () =>
    apiJson<WaiverRequestDto[]>("/api/v2/waivers/sweep-expired", { method: "POST" }),
};
