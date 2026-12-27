export type OverallVerdict =
  | "PASS"
  | "FAIL"
  | "INDETERMINATE"
  | "HOLD_FOR_REVIEW"
  | "NOT_APPLICABLE";

export interface DecisionEvaluateRequest {
  companyId: string;
  companyType: string;
  operatingStates?: string[];
  targetState?: string;
  asOfDate?: string;
  countryCode?: string;
  subdivisionCode?: string;
  regulatorCode?: string;
  entityTier?: string;
  currencyCode?: string;
  sponsorOrgId?: string;
  holdOnIndeterminate?: boolean;
  customerPseudonymToken?: string;
  chainId?: string;
  facts: Record<string, unknown>;
}

export interface RuleEvaluationResult {
  ruleId: string;
  ruleVersionId: string;
  versionNum: number;
  jurisdiction: string;
  citationRef: string;
  applicability: Record<string, unknown>;
  trace: Record<string, unknown> | null;
}

export interface DecisionEvaluateResponse {
  decisionId: string | null;
  idempotencyKey: string;
  overallVerdict: OverallVerdict;
  replayed: boolean;
  latencyMs: number;
  asOfDate: string;
  auditEventId: string | null;
  chainId: string | null;
  rulesEvaluated: number;
  results: RuleEvaluationResult[];
  waivedRuleIds: string[];
  activeWaiverIds: string[];
  openedCaseIds: string[];
  fallbackTriggered?: boolean;
}

export interface KfsClientOptions {
  baseUrl: string;
  bearerToken: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  failClosedFallback?: "HOLD_FOR_REVIEW" | "THROW";
  fetchImpl?: typeof fetch;
}

export interface EvaluateOptions {
  idempotencyKey?: string;
}

export interface VerifyWebhookOptions {
  nowEpochSeconds?: number;
  toleranceSeconds?: number;
}

