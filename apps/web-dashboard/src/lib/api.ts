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
  observedValues?: Record<string, unknown>;
  children?: TraceNodeDto[];
}

export interface ApplicabilityDecisionDto {
  applicable: boolean;
  status: string;
  trace: TraceNodeDto | null;
}

export interface RuleEvaluationResult {
  ruleId: string;
  ruleVersionId: string;
  versionNum: number;
  jurisdiction: string;
  citationRef: string;
  applicability: ApplicabilityDecisionDto;
  trace: TraceNodeDto | null;
}

export interface ManualDraftCommand {
  ruleId: string;
  issuer: string;
  jurisdiction: string;
  domainPack: string;
  title: string;
  citationRef: string;
  validFrom: string;
  validTo?: string | null;
  amendmentType?: string;
  supersedesVersionId?: string | null;
  sourceText: string;
  applicabilityAstJson: string;
  ruleAstJson: string;
  deoGenFixturesJson?: string;
  compileMetricsJson?: string;
}

export interface EvaluateRulesRequest {
  companyId?: string;
  companyType: string;
  operatingStates?: string[];
  targetState?: string;
  asOfDate?: string;
  facts?: Record<string, unknown>;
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
  mappingId?: string;
  asOfDate: string;
  status: string;
  totalRows: number;
  validRows: number;
  quarantinedRows: number;
  verdictCountsJson: string;
  createdAt: string;
  completedAt?: string | null;
}

export interface CustomerMappingRecord {
  mappingId: string;
  companyId: string;
  versionNum: number;
  sourceType: string;
  headerAllowlistJson: string;
  dateFormat: string;
  jsonataExpr: string | null;
  schemaVersion: string;
  createdAt: string;
}

export interface BatchIngestionResult {
  batchId: string;
  companyId: string;
  mappingId: string;
  totalRows: number;
  validRows: number;
  quarantinedRows: number;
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

export interface DecryptedIdentity {
  customerPseudonymToken: string;
  companyId: string;
  piiJson: string;
  legalRetentionUntil: string;
}

export interface KfsProofBundleEvent {
  seq: number;
  eventId: string;
  prevHash: string;
  entryHash: string;
  occurredAt: string;
  canonicalJcsJson: string;
  leafIndex: number;
  leafHashHex: string;
  proofHashesHex: string[];
  leafDataJson: string;
}

export interface KfsProofBundle {
  formatVersion: string;
  exportedAt: string;
  chainId: string;
  origin: string;
  verifierKey: string;
  checkpointText: string;
  treeSize: number;
  rootHashHex: string;
  events: KfsProofBundleEvent[];
}

export interface DownloadedProofBundle {
  bundle: KfsProofBundle;
  filename: string;
}

export interface DecisionEvaluateRequest {
  companyId?: string;
  companyType?: string;
  operatingStates?: string[];
  targetState?: string;
  asOfDate?: string | null;
  countryCode?: string | null;
  subdivisionCode?: string | null;
  regulatorCode?: string | null;
  entityTier?: string | null;
  currencyCode?: string | null;
  sponsorOrgId?: string | null;
  holdOnIndeterminate?: boolean;
  customerPseudonymToken?: string | null;
  chainId?: string | null;
  facts?: Record<string, unknown>;
}

export interface DecisionEvaluateResponse {
  decisionId: string;
  idempotencyKey: string;
  overallVerdict: string;
  replayed: boolean;
  latencyMs: number;
  asOfDate: string;
  auditEventId: string | null;
  chainId: string;
  rulesEvaluated: number;
  results: RuleEvaluationResult[];
  waivedRuleIds: string[];
  activeWaiverIds: string[];
  openedCaseIds: string[];
}

export interface PackSigningKeyRecord {
  keyRowId: string;
  keyId: string;
  algorithm: string;
  publicKeyBase64: string;
  keyFingerprintSha256: string;
  issuer: string;
  scope: string;
  tenantId: string | null;
  status: string;
  validFrom: string | null;
  validUntil: string | null;
  createdAt: string;
  revokedAt: string | null;
}

export interface RegisterSigningKeyCommand {
  keyId: string;
  algorithm: string;
  publicKeyBase64: string;
  issuer: string;
  validFrom?: string | null;
  validUntil?: string | null;
}

export interface FactSchemaRecord {
  factSchemaId: string;
  scope: string;
  tenantId: string | null;
  schemaKey: string;
  schemaVersion: string;
  jsonSchema: string;
  localeProfile: string;
  currencyCode: string;
  schemaSha256: string;
  createdAt: string;
}

export interface RegisterFactSchemaCommand {
  schemaKey: string;
  schemaVersion: string;
  jsonSchema: string;
  localeProfile: string;
  currencyCode: string;
}

export interface JurisdictionPackRecord {
  packRowId: string;
  packId: string;
  packVersion: string;
  scope: string;
  tenantId: string | null;
  countryCode: string;
  subdivisionCode: string | null;
  regulatorCode: string;
  currencyCode: string;
  localeProfile: string;
  mathKernelId: string;
  dayCountConvention: string;
  effectiveDate: string | null;
  factSchemaId: string;
  manifestJcsJson: string;
  manifestSha256: string;
  signatureBase64: string;
  signingKeyRowId: string;
  signingKeyId: string;
  packStatus: string;
  rulesCount: number;
  createdAt: string;
}

export interface RegisterPackCommand {
  packId: string;
  packVersion: string;
  countryCode: string;
  subdivisionCode?: string | null;
  regulatorCode: string;
  currencyCode: string;
  localeProfile: string;
  mathKernelId: string;
  dayCountConvention: string;
  effectiveDate: string;
  factSchemaId: string;
  manifestJcsJson: string;
  manifestSha256: string;
  signatureBase64: string;
  signingKeyId: string;
  rulesCount: number;
}

export interface TenantPackSubscriptionRecord {
  subscriptionId: string;
  tenantId: string;
  packRowId: string;
  packId: string;
  packVersion: string;
  enabled: boolean;
  subscribedBy: string;
  subscribedAt: string;
  updatedAt: string;
}

export interface FixtureContext {
  companyId?: string | null;
  companyType?: string | null;
  operatingStates?: string[];
  targetState?: string | null;
  asOfDate?: string | null;
  countryCode?: string | null;
  subdivisionCode?: string | null;
  regulatorCode?: string | null;
  entityTier?: string | null;
  currencyCode?: string | null;
  sponsorOrgId?: string | null;
}

export interface GoldenFixture {
  fixtureId: string;
  targetRuleId: string;
  context: FixtureContext;
  facts: Record<string, unknown>;
  expectedVerdict: string;
  validateSchema?: boolean | null;
}

export interface FixtureFailure {
  fixtureId: string;
  targetRuleId: string;
  expectedVerdict: string;
  actualVerdict: string;
  detail: string;
}

export interface FixtureVerificationReport {
  totalFixtures: number;
  passedFixtures: number;
  failedFixtures: number;
  passRate: number;
  failures: FixtureFailure[];
}

export interface PackInstallResult {
  packRowId: string;
  packId: string;
  packVersion: string;
  fixtureReport: FixtureVerificationReport;
  stagedRuleVersionIds: string[];
  stagedRuleIds: string[];
}

export interface CatalogPackTemplate {
  stem: string;
  packId: string;
  packVersion: string | null;
  countryCode: string | null;
  subdivisionCode: string | null;
  regulatorCode: string | null;
  currencyCode: string | null;
  localeProfile: string | null;
  mathKernelId: string | null;
  dayCountConvention: string | null;
  effectiveDate: string | null;
  legalReviewStatus: string | null;
  factSchemaSha256: string | null;
  rulesCount: number;
  fixturesCount: number;
  manifestJson: string;
  schemaJson: string | null;
  fixturesJson: string | null;
}

export interface WebhookSubscriptionDto {
  subscriptionId: string;
  name: string;
  targetUrl: string;
  eventTypes: string[];
  secretPrefix: string;
  status: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface WebhookSubscriptionWithSecretDto {
  subscription: WebhookSubscriptionDto;
  signingSecret: string;
}

export interface WebhookDeliveryDto {
  deliveryId: string;
  subscriptionId: string;
  eventId: string;
  eventType: string;
  payloadJcsJson: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  nextAttemptAt: string;
  lastHttpStatus: number | null;
  lastError: string | null;
  deliveredAt: string | null;
  deadLetteredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookDispatchSummary {
  tenantId: string;
  claimed: number;
  delivered: number;
  retried: number;
  deadLettered: number;
}

export interface CreateWebhookSubscriptionCommand {
  name: string;
  targetUrl: string;
  eventTypes: string[];
}

export interface UpdateWebhookSubscriptionCommand {
  targetUrl?: string;
  eventTypes?: string[];
  status?: "ACTIVE" | "PAUSED" | string;
}

export type AsyncJobType = "BATCH_AUDIT" | "CHANGE_DIFF" | "RULE_COMPILE" | "DOCUMENT_AUDIT" | string;

export interface AsyncJobRecord {
  jobId: string;
  tenantId: string;
  jobType: AsyncJobType;
  status: string;
  payloadJson: string;
  resultJson: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  requestedBy: string | null;
  attempts: number;
  maxAttempts: number;
  lockedBy: string | null;
  lockedAt: string | null;
  runAfter: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EnqueueJobRequest {
  jobType: AsyncJobType;
  payload?: Record<string, unknown>;
  maxAttempts?: number;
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

async function throwApiError(res: Response, includeOfflineFallback = false): Promise<never> {
  const body = (await res.text()).trim();
  if (
    includeOfflineFallback &&
    !body &&
    (res.status === 500 || res.status === 502 || res.status === 504)
  ) {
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

function extractDispositionFilename(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const match = header.match(/filename\*?=(?:UTF-8''|")?([^";\r\n]+)"?/i);
  if (!match || !match[1]) return fallback;
  const cleaned = match[1].trim().replace(/[^A-Za-z0-9._-]/g, "_");
  return cleaned || fallback;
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
    await throwApiError(res, true);
  }
  if (res.status === 204 || res.headers.get("content-length") === "0") {
    return undefined as T;
  }
  const text = await res.text();
  if (!text.trim()) {
    return undefined as T;
  }
  return JSON.parse(text) as T;
}

async function apiVoid(
  path: string,
  init?: RequestInit & { skipAuth?: boolean }
): Promise<void> {
  const { skipAuth, ...fetchInit } = init ?? {};
  const headers = buildRequestHeaders(fetchInit.headers, true, !skipAuth);
  const res = await fetch(`${API_BASE}${path}`, {
    ...fetchInit,
    headers,
  });
  if (!res.ok) {
    await throwApiError(res, true);
  }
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
    apiJson<RuleVersion>(`/api/v1/rules/versions/${encodeURIComponent(versionId)}/approve`, {
      method: "POST",
      body: JSON.stringify({ approvedBy, reviewNotes: "Approved in workbench" }),
    }),
  activateVersion: (versionId: string, approvedBy: string) =>
    apiJson<RuleVersion>(`/api/v1/rules/versions/${encodeURIComponent(versionId)}/activate`, {
      method: "POST",
      body: JSON.stringify({ approvedBy, reviewNotes: "Activated in workbench" }),
    }),
  repealVersion: (versionId: string, approvedBy: string, repealDate: string) =>
    apiJson<RuleVersion>(`/api/v1/rules/versions/${encodeURIComponent(versionId)}/repeal`, {
      method: "POST",
      body: JSON.stringify({ approvedBy, repealDate, reviewNotes: "Repealed in workbench" }),
    }),
  submitManualRuleDraft: (cmd: ManualDraftCommand) =>
    apiJson<RuleVersion>("/api/v1/rules/draft", {
      method: "POST",
      body: JSON.stringify(cmd),
    }),
  evaluateActiveRules: (cmd: EvaluateRulesRequest) =>
    apiJson<RuleEvaluationResult[]>("/api/v1/rules/evaluate", {
      method: "POST",
      body: JSON.stringify(cmd),
    }),

  // Document Audits
  listDocumentAudits: () => apiJson<DocumentAuditRecord[]>("/api/v1/audits/documents"),
  getDocumentAudit: (auditRunId: string) =>
    apiJson<DocumentAuditRecord>(`/api/v1/audits/documents/${encodeURIComponent(auditRunId)}`),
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
  ingestCsvFile: async (
    companyId: string,
    companyType: string,
    asOfDate: string,
    file: File
  ): Promise<BatchIngestionResult> => {
    const formData = new FormData();
    formData.append("companyType", companyType);
    if (asOfDate) {
      formData.append("asOfDate", asOfDate);
    }
    formData.append("file", file);
    // Omit Content-Type so the browser sets multipart/form-data with boundary automatically.
    const headers = buildRequestHeaders(undefined, false, true);
    const res = await fetch(
      `${API_BASE}/api/v1/customers/mappings/${encodeURIComponent(companyId)}/ingest-csv-file`,
      { method: "POST", headers, body: formData }
    );
    if (!res.ok) {
      await throwApiError(res);
    }
    return res.json() as Promise<BatchIngestionResult>;
  },
  ingestJsonPayload: (
    companyId: string,
    companyType: string,
    asOfDate: string,
    payload: unknown
  ) =>
    apiJson<BatchIngestionResult>(
      `/api/v1/customers/mappings/${encodeURIComponent(companyId)}/ingest-json`,
      {
        method: "POST",
        body: JSON.stringify({ companyType, asOfDate: asOfDate || null, payload }),
      }
    ),
  getBatchRun: (batchId: string) =>
    apiJson<BatchRunRecord>(`/api/v1/audits/batches/${encodeURIComponent(batchId)}`),
  runBatch: (batchId: string) =>
    apiJson<Record<string, unknown>>(`/api/v1/audits/batches/${encodeURIComponent(batchId)}/run`, { method: "POST" }),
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
    apiJson<{ run: ChangeDiffRun; items: ChangeDiffItem[] }>(`/api/v1/diff/${encodeURIComponent(diffId)}`),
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
  resolveVaultToken: (token: string) =>
    apiJson<DecryptedIdentity>(`/api/v1/privacy/vault/${encodeURIComponent(token)}`),
  // Uses POST /api/v1/privacy/vault/erase (preferred over legacy /{token}/erase) to keep tokens out of URL paths.
  eraseVaultToken: (token: string, _asOfDate?: string) =>
    apiJson<{ status: string; token?: string }>("/api/v1/privacy/vault/erase", {
      method: "POST",
      body: JSON.stringify({ token }),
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
  downloadKfsProofBundle: async (chainId: string): Promise<DownloadedProofBundle> => {
    const headers = buildRequestHeaders(undefined, false);
    const res = await fetch(
      `${API_BASE}/api/v1/privacy/tessera/bundles/${encodeURIComponent(chainId)}`,
      { headers }
    );
    if (!res.ok) {
      await throwApiError(res);
    }
    const text = await res.text();
    const bundle = JSON.parse(text) as KfsProofBundle;
    const filename = extractDispositionFilename(
      res.headers.get("Content-Disposition"),
      `${chainId.replace(/[^A-Za-z0-9._-]/g, "_")}.kfsproof.json`
    );
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
    } finally {
      URL.revokeObjectURL(url);
    }
    return { bundle, filename };
  },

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

  // Pre-Disbursal Decision Gate (v2)
  evaluateDecision: async (
    payload: DecisionEvaluateRequest,
    idempotencyKey?: string
  ): Promise<DecisionEvaluateResponse> => {
    const extraHeaders: Record<string, string> = {};
    const trimmedKey = idempotencyKey?.trim();
    if (trimmedKey) {
      extraHeaders["Idempotency-Key"] = trimmedKey;
    }
    const headers = buildRequestHeaders(extraHeaders, true, true);
    const res = await fetch(`${API_BASE}/api/v2/decisions/evaluate`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      await throwApiError(res, true);
    }
    const body = (await res.json()) as DecisionEvaluateResponse;
    const replayedHeader = res.headers.get("X-Idempotency-Replayed");
    return {
      ...body,
      replayed: body.replayed || replayedHeader?.toLowerCase() === "true",
    };
  },
  lookupDecisionByIdempotencyKey: (idempotencyKey: string) =>
    apiJson<DecisionEvaluateResponse>(
      `/api/v2/decisions/idempotency/${encodeURIComponent(idempotencyKey)}`
    ),

  // Signed Jurisdiction Packs, Signing Keys, FactSchemas & Subscriptions
  listPackSigningKeys: (limit = 50, offset = 0) =>
    apiJson<PackSigningKeyRecord[]>(`/api/v1/packs/keys?limit=${limit}&offset=${offset}`),
  registerPackSigningKey: (cmd: RegisterSigningKeyCommand) =>
    apiJson<PackSigningKeyRecord>("/api/v1/packs/keys", {
      method: "POST",
      body: JSON.stringify(cmd),
    }),
  revokePackSigningKey: (keyId: string) =>
    apiJson<PackSigningKeyRecord>(`/api/v1/packs/keys/${encodeURIComponent(keyId)}/revoke`, {
      method: "POST",
    }),
  listFactSchemas: (limit = 50, offset = 0) =>
    apiJson<FactSchemaRecord[]>(`/api/v1/packs/schemas?limit=${limit}&offset=${offset}`),
  getFactSchema: (schemaId: string) =>
    apiJson<FactSchemaRecord>(`/api/v1/packs/schemas/${encodeURIComponent(schemaId)}`),
  registerFactSchema: (cmd: RegisterFactSchemaCommand) =>
    apiJson<FactSchemaRecord>("/api/v1/packs/schemas", {
      method: "POST",
      body: JSON.stringify(cmd),
    }),
  listPackSubscriptions: (limit = 50, offset = 0) =>
    apiJson<TenantPackSubscriptionRecord[]>(`/api/v1/packs/subscriptions?limit=${limit}&offset=${offset}`),
  upsertPackSubscription: (packRowId: string, enabled: boolean) =>
    apiJson<TenantPackSubscriptionRecord>("/api/v1/packs/subscriptions", {
      method: "POST",
      body: JSON.stringify({ packRowId, enabled }),
    }),
  deletePackSubscription: (subscriptionId: string) =>
    apiVoid(`/api/v1/packs/subscriptions/${encodeURIComponent(subscriptionId)}`, {
      method: "DELETE",
    }),
  listPackCatalogTemplates: () =>
    apiJson<CatalogPackTemplate[]>("/api/v1/packs/catalog"),
  listJurisdictionPacks: (limit = 50, offset = 0) =>
    apiJson<JurisdictionPackRecord[]>(`/api/v1/packs?limit=${limit}&offset=${offset}`),
  getJurisdictionPack: (packRowId: string) =>
    apiJson<JurisdictionPackRecord>(`/api/v1/packs/${encodeURIComponent(packRowId)}`),
  registerJurisdictionPack: (cmd: RegisterPackCommand) =>
    apiJson<JurisdictionPackRecord>("/api/v1/packs/register", {
      method: "POST",
      body: JSON.stringify(cmd),
    }),
  updateJurisdictionPackStatus: (
    packRowId: string,
    packStatus: "VERIFIED" | "DEPRECATED" | "REVOKED" | string
  ) =>
    apiJson<JurisdictionPackRecord>(`/api/v1/packs/${encodeURIComponent(packRowId)}/status`, {
      method: "POST",
      body: JSON.stringify({ packStatus }),
    }),
  verifyPackFixtures: (packRowId: string, fixtures?: GoldenFixture[]) =>
    apiJson<FixtureVerificationReport>(
      `/api/v1/packs/${encodeURIComponent(packRowId)}/verify-fixtures`,
      {
        method: "POST",
        body: JSON.stringify({ fixtures: fixtures ?? [] }),
      }
    ),
  installJurisdictionPack: (packRowId: string, fixtures?: GoldenFixture[]) =>
    apiJson<PackInstallResult>(`/api/v1/packs/${encodeURIComponent(packRowId)}/install`, {
      method: "POST",
      body: JSON.stringify({ fixtures: fixtures ?? [] }),
    }),

  // Signed Outbound Webhooks & Dead-Letter Queue (v2)
  listWebhookSubscriptions: (includeDeleted = false, limit = 50, offset = 0) =>
    apiJson<WebhookSubscriptionDto[]>(
      `/api/v2/webhooks/subscriptions?includeDeleted=${includeDeleted}&limit=${limit}&offset=${offset}`
    ),
  createWebhookSubscription: (cmd: CreateWebhookSubscriptionCommand) =>
    apiJson<WebhookSubscriptionWithSecretDto>("/api/v2/webhooks/subscriptions", {
      method: "POST",
      body: JSON.stringify(cmd),
    }),
  updateWebhookSubscription: (subscriptionId: string, cmd: UpdateWebhookSubscriptionCommand) =>
    apiJson<WebhookSubscriptionDto>(
      `/api/v2/webhooks/subscriptions/${encodeURIComponent(subscriptionId)}`,
      {
        method: "PATCH",
        body: JSON.stringify(cmd),
      }
    ),
  deleteWebhookSubscription: (subscriptionId: string) =>
    apiJson<WebhookSubscriptionDto>(
      `/api/v2/webhooks/subscriptions/${encodeURIComponent(subscriptionId)}`,
      { method: "DELETE" }
    ),
  rotateWebhookSecret: (subscriptionId: string) =>
    apiJson<WebhookSubscriptionWithSecretDto>(
      `/api/v2/webhooks/subscriptions/${encodeURIComponent(subscriptionId)}/rotate-secret`,
      { method: "POST" }
    ),
  listWebhookDeliveries: (filters?: {
    status?: string;
    subscriptionId?: string;
    limit?: number;
    offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (filters?.status) qs.set("status", filters.status);
    if (filters?.subscriptionId) qs.set("subscriptionId", filters.subscriptionId);
    qs.set("limit", String(filters?.limit ?? 50));
    qs.set("offset", String(filters?.offset ?? 0));
    return apiJson<WebhookDeliveryDto[]>(`/api/v2/webhooks/deliveries?${qs.toString()}`);
  },
  listWebhookDlq: (subscriptionId?: string, limit = 50, offset = 0) => {
    const qs = new URLSearchParams();
    if (subscriptionId) qs.set("subscriptionId", subscriptionId);
    qs.set("limit", String(limit));
    qs.set("offset", String(offset));
    return apiJson<WebhookDeliveryDto[]>(`/api/v2/webhooks/dlq?${qs.toString()}`);
  },
  replayWebhookDlq: (deliveryId: string) =>
    apiJson<WebhookDeliveryDto>(
      `/api/v2/webhooks/dlq/${encodeURIComponent(deliveryId)}/replay`,
      { method: "POST" }
    ),
  dispatchWebhooksNow: (limit = 25) =>
    apiJson<WebhookDispatchSummary>(`/api/v2/webhooks/dispatch-now?limit=${limit}`, {
      method: "POST",
    }),

  // Durable Async Jobs Queue
  listAsyncJobs: (limit = 50) =>
    apiJson<AsyncJobRecord[]>(`/api/v1/jobs?limit=${limit}`),
  getAsyncJob: (jobId: string) =>
    apiJson<AsyncJobRecord>(`/api/v1/jobs/${encodeURIComponent(jobId)}`),
  enqueueAsyncJob: (cmd: EnqueueJobRequest) =>
    apiJson<AsyncJobRecord>("/api/v1/jobs", {
      method: "POST",
      body: JSON.stringify(cmd),
    }),

  // Compliance Agent & MCP Tools
  listAgentTools: () => listAgentTools(),
  sendAgentTurn: (request: AgentTurnRequest) => sendAgentTurn(request),
  sendAgentTurnMultipart: (request: AgentTurnRequest, file?: File | null) =>
    sendAgentTurnMultipart(request, file),
  approveAgentAction: (request: AgentApproveRequest) => approveAgentAction(request),
};

/* ============================================================================
   Compliance Agent DTOs & Client (matches com.kfs.agent.AgentDtos byte-for-byte)
   ============================================================================ */

export type AgentMode = "AGENT_CONFIRM_WRITES" | "ASK_ONLY";

export type AgentRiskLevel = "READ_ONLY" | "SAFE_WRITE" | "HIGH_IMPACT_WRITE";

export type AgentTurnStatus = "COMPLETED" | "AWAITING_APPROVAL" | "CANCELLED" | "ERROR";

export interface AgentToolCatalogEntry {
  name: string;
  description: string;
  category: string;
  riskLevel: AgentRiskLevel | string;
  inputSchema: Record<string, unknown>;
}

export interface AgentChatTurn {
  role: "user" | "assistant" | string;
  content: string;
}

export interface AgentDeepLink {
  label: string;
  route: string;
  entityId: string | null;
}

export interface AgentToolTraceStep {
  toolName: string;
  riskLevel: AgentRiskLevel | string;
  arguments: Record<string, unknown>;
  ok: boolean;
  latencyMs: number;
  summary: string;
}

export interface AgentPendingApproval {
  approvalToken: string;
  toolName: string;
  category: string;
  riskLevel: AgentRiskLevel | string;
  arguments: Record<string, unknown>;
  reasoning: string;
  expiresAt: string;
  attachmentFilename: string | null;
}

export interface AgentTurnRequest {
  message: string;
  mode: AgentMode;
  history: AgentChatTurn[];
}

export interface AgentApproveRequest {
  approvalToken: string;
  approve: boolean;
  history: AgentChatTurn[];
  mode: AgentMode;
}

export interface AgentTurnResponse {
  status: AgentTurnStatus | string;
  answer: string;
  reasoning: string;
  modelUsed: string;
  steps: AgentToolTraceStep[];
  pendingApproval: AgentPendingApproval | null;
  deepLinks: AgentDeepLink[];
  suggestedFollowUps: string[];
}

export function listAgentTools(): Promise<AgentToolCatalogEntry[]> {
  return apiJson<AgentToolCatalogEntry[]>("/api/v1/agent/tools");
}

export function sendAgentTurn(request: AgentTurnRequest): Promise<AgentTurnResponse> {
  return apiJson<AgentTurnResponse>("/api/v1/agent/turn", {
    method: "POST",
    body: JSON.stringify(request),
  });
}

export async function sendAgentTurnMultipart(
  request: AgentTurnRequest,
  file?: File | null
): Promise<AgentTurnResponse> {
  const formData = new FormData();
  formData.append("request", JSON.stringify(request));
  if (file) {
    formData.append("file", file);
  }
  const headers = buildRequestHeaders(undefined, false, true);
  const res = await fetch(`${API_BASE}/api/v1/agent/turn/multipart`, {
    method: "POST",
    headers,
    body: formData,
  });
  if (!res.ok) {
    await throwApiError(res, true);
  }
  return res.json() as Promise<AgentTurnResponse>;
}

export function approveAgentAction(request: AgentApproveRequest): Promise<AgentTurnResponse> {
  return apiJson<AgentTurnResponse>("/api/v1/agent/approve", {
    method: "POST",
    body: JSON.stringify(request),
  });
}
