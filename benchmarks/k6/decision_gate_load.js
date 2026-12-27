import http from "k6/http";
import { check } from "k6";
import { Trend, Rate } from "k6/metrics";

const TARGET_RPS = Number(__ENV.TARGET_RPS || 1000);
const DURATION = __ENV.DURATION || "30s";
const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:8080").replace(/\/+$/, "");
const TOKEN = __ENV.KFS_BEARER_TOKEN || "";
const SHARDS = Number(__ENV.CHAIN_SHARDS || 16);
const COMPANY_TYPE = __ENV.COMPANY_TYPE || "RBI_NBFC";
const AS_OF_DATE = __ENV.AS_OF_DATE || "2026-06-01";

const gateEngineLatency = new Trend("gate_engine_latency_ms", true);
const replayConsistent = new Rate("idempotency_replay_consistent");

export const options = {
  scenarios: {
    sustained_gate: {
      executor: "constant-arrival-rate",
      rate: TARGET_RPS,
      timeUnit: "1s",
      duration: DURATION,
      preAllocatedVUs: Math.min(200, Math.max(32, Math.ceil(TARGET_RPS / 10))),
      maxVUs: Math.min(600, Math.max(64, Math.ceil(TARGET_RPS / 3))),
      exec: "evaluateDecision",
    },
    idempotency_burst: {
      executor: "per-vu-iterations",
      vus: 10,
      iterations: 5,
      startTime: "2s",
      exec: "verifyIdempotency",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.001"],
    http_req_duration: ["p(99)<150"],
    gate_engine_latency_ms: ["p(99)<50"],
    idempotency_replay_consistent: ["rate==1.0"],
  },
};

function buildPayload(shardId, aprPct) {
  return JSON.stringify({
    companyId: `BENCH-NBFC-${shardId}`,
    companyType: COMPANY_TYPE,
    operatingStates: ["MH"],
    targetState: "MH",
    asOfDate: AS_OF_DATE,
    countryCode: "IN",
    subdivisionCode: "IN-MH",
    regulatorCode: "RBI",
    entityTier: "NBFC_ML",
    currencyCode: "INR",
    holdOnIndeterminate: true,
    chainId: `bench-shard-${shardId}`,
    facts: {
      customer_state: "MH",
      sanctioned_amount: 20000,
      fees_to_re: 400,
      fees_third_party_via_re: 0,
      epi_amount: 970,
      tenure_months: 24,
      stated_apr_pct: aprPct,
      sanction_fees_set: ["processing_fee"],
      kfs_fees_set: ["processing_fee"],
      explicit_borrower_consent: true,
      prepayment_penalty_pct: 0.0,
      penal_capitalization_absent: "true",
      website_only_penal_ref: "false",
      cooling_off_days: 5,
      kfs_validity_days: 5,
      nodal_grievance_officer_contact: "grievance@example.in",
      recovery_clause_disclosed: "Clause 9.2",
      securitisation_disclosure_present: "Yes",
    },
  });
}

export function evaluateDecision() {
  const shard = (__VU + __ITER) % SHARDS;
  const key = `k6-${__VU}-${__ITER}-${Date.now()}`;
  const res = http.post(`${BASE_URL}/api/v2/decisions/evaluate`, buildPayload(shard, 17.1), {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${TOKEN}`,
      "Idempotency-Key": key,
    },
  });
  const ok = check(res, {
    "status 200": (r) => r.status === 200,
  });
  if (ok) {
    const body = res.json();
    if (typeof body.latencyMs === "number") {
      gateEngineLatency.add(body.latencyMs);
    }
  }
}

export function verifyIdempotency() {
  const fixedKey = `k6-idem-${__VU}-${__ITER}`;
  const body = buildPayload(0, 17.1);
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${TOKEN}`,
    "Idempotency-Key": fixedKey,
  };
  const r1 = http.post(`${BASE_URL}/api/v2/decisions/evaluate`, body, { headers });
  const r2 = http.post(`${BASE_URL}/api/v2/decisions/evaluate`, body, { headers });
  const rConflict = http.post(`${BASE_URL}/api/v2/decisions/evaluate`, buildPayload(0, 29.5), {
    headers,
    responseCallback: http.expectedStatuses(409),
  });
  const consistent =
    r1.status === 200 &&
    r2.status === 200 &&
    r2.headers["X-Idempotency-Replayed"] === "true" &&
    r1.json().decisionId === r2.json().decisionId &&
    rConflict.status === 409;
  replayConsistent.add(consistent);
  check(consistent, { "idempotency replay + 409 conflict consistent": (v) => v === true });
}

