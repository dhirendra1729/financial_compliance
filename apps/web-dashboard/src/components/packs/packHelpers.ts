import type {
  FactSchemaRecord,
  FixtureContext,
  GoldenFixture,
} from "../../lib/api";

export type PacksSubTab = "packs" | "subscriptions" | "schemas" | "keys";

export type SectionErrorKey =
  | "catalog"
  | "packs"
  | "schemas"
  | "keys"
  | "subscriptions";

export type SectionErrorsMap = Partial<Record<SectionErrorKey, string>>;

export const MATH_KERNEL_OPTIONS = [
  "RBI_NOMINAL_IRR",
  "US_REG_Z_ACTUARIAL",
  "EU_CCD_EFFECTIVE_APR",
  "SHARIA_PROFIT_RATE",
] as const;

export const DAY_COUNT_OPTIONS = [
  "ACT_365",
  "ACT_360",
  "THIRTY_360",
  "ACT_ACT",
] as const;

export const PACK_STATUS_OPTIONS = ["VERIFIED", "DEPRECATED", "REVOKED"] as const;

export interface PackFormState {
  packId: string;
  packVersion: string;
  countryCode: string;
  subdivisionCode: string;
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
  rulesCount: string;
}

export interface SchemaFormState {
  schemaKey: string;
  schemaVersion: string;
  localeProfile: string;
  currencyCode: string;
  jsonSchema: string;
}

export interface KeyFormState {
  keyId: string;
  algorithm: string;
  issuer: string;
  publicKeyBase64: string;
  validFrom: string;
  validUntil: string;
}

export const INITIAL_PACK_FORM: PackFormState = {
  packId: "",
  packVersion: "1.0.0",
  countryCode: "IN",
  subdivisionCode: "",
  regulatorCode: "RBI",
  currencyCode: "INR",
  localeProfile: "LOCALE-IN",
  mathKernelId: "RBI_NOMINAL_IRR",
  dayCountConvention: "ACT_365",
  effectiveDate: new Date().toISOString().slice(0, 10),
  factSchemaId: "",
  manifestJcsJson: "",
  manifestSha256: "",
  signatureBase64: "",
  signingKeyId: "",
  rulesCount: "0",
};

export const INITIAL_SCHEMA_FORM: SchemaFormState = {
  schemaKey: "",
  schemaVersion: "1.0.0",
  localeProfile: "LOCALE-IN",
  currencyCode: "INR",
  jsonSchema: "",
};

export const INITIAL_KEY_FORM: KeyFormState = {
  keyId: "",
  algorithm: "Ed25519",
  issuer: "",
  publicKeyBase64: "",
  validFrom: "",
  validUntil: "",
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function pickString(
  obj: Record<string, unknown>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

export function pickStringArray(
  obj: Record<string, unknown>,
  ...keys: string[]
): string[] | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (Array.isArray(val)) {
      return val.filter((entry): entry is string => typeof entry === "string");
    }
  }
  return undefined;
}

export function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function shortHash(value: string | null | undefined, length = 12): string {
  if (!value) return "—";
  if (value.length <= length) return value;
  return `${value.slice(0, length)}…`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleString();
}

export function prettyJson(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function toIsoOrNull(localDateTime: string): string | null {
  const trimmed = localDateTime.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date/time value: ${trimmed}`);
  }
  return parsed.toISOString();
}

export function readUploadedText(file: File): Promise<string> {
  return file.text();
}

export function getJsonEditorStatus(
  raw: string,
  options?: { allowBlank?: boolean; blankLabel?: string; requireObject?: boolean }
): { statusText: string; statusTone: "neutral" | "valid" | "error" } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return options?.allowBlank
      ? { statusText: options.blankLabel ?? "Embedded default", statusTone: "neutral" }
      : { statusText: "Required", statusTone: "error" };
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (options?.requireObject && !isRecord(parsed)) {
      return { statusText: "Expected JSON object", statusTone: "error" };
    }
    return { statusText: "Valid JSON", statusTone: "valid" };
  } catch {
    return { statusText: "Invalid JSON", statusTone: "error" };
  }
}

export function normalizeFixtureContext(raw: unknown): FixtureContext {
  if (!isRecord(raw)) return {};
  return {
    companyId: pickString(raw, "companyId", "company_id"),
    companyType: pickString(raw, "companyType", "company_type"),
    operatingStates: pickStringArray(raw, "operatingStates", "operating_states"),
    targetState: pickString(raw, "targetState", "target_state"),
    asOfDate: pickString(raw, "asOfDate", "as_of_date"),
    countryCode: pickString(raw, "countryCode", "country_code"),
    subdivisionCode: pickString(raw, "subdivisionCode", "subdivision_code"),
    regulatorCode: pickString(raw, "regulatorCode", "regulator_code"),
    entityTier: pickString(raw, "entityTier", "entity_tier"),
    currencyCode: pickString(raw, "currencyCode", "currency_code"),
    sponsorOrgId: pickString(raw, "sponsorOrgId", "sponsor_org_id"),
  };
}

/**
 * Parses golden fixtures JSON accepting either `{ fixtures: [...] }` or `[...]`,
 * normalizing snake_case catalog keys and camelCase REST keys into `GoldenFixture[]`.
 */
export function parseFixturesJsonInput(raw: string): GoldenFixture[] | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(`Invalid fixtures JSON: ${formatError(err)}`);
  }

  let items: unknown[];
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (isRecord(parsed) && Array.isArray(parsed.fixtures)) {
    items = parsed.fixtures;
  } else {
    throw new Error(
      'Fixtures JSON must be an array ([...]) or an object containing a "fixtures" array.'
    );
  }

  if (items.length === 0) {
    return undefined;
  }

  return items.map((entry, idx) => {
    if (!isRecord(entry)) {
      throw new Error(`Fixture at index ${idx} must be a JSON object.`);
    }
    const fixtureId =
      pickString(entry, "fixtureId", "fixture_id") ?? `fixture-${idx + 1}`;
    const targetRuleId = pickString(entry, "targetRuleId", "target_rule_id");
    const expectedVerdict = pickString(
      entry,
      "expectedVerdict",
      "expected_verdict"
    );
    if (!targetRuleId) {
      throw new Error(
        `Fixture "${fixtureId}" is missing targetRuleId / target_rule_id.`
      );
    }
    if (!expectedVerdict) {
      throw new Error(
        `Fixture "${fixtureId}" is missing expectedVerdict / expected_verdict.`
      );
    }
    const contextNode = entry.context;
    if (!isRecord(contextNode)) {
      throw new Error(
        `Fixture "${fixtureId}" is missing a valid context object.`
      );
    }
    const factsNode = isRecord(entry.facts) ? entry.facts : {};
    const rawValidate =
      typeof entry.validateSchema === "boolean"
        ? entry.validateSchema
        : typeof entry.validate_schema === "boolean"
        ? entry.validate_schema
        : null;

    return {
      fixtureId,
      targetRuleId,
      context: normalizeFixtureContext(contextNode),
      facts: factsNode,
      expectedVerdict,
      validateSchema: rawValidate,
    };
  });
}

export function extractManifestFields(
  rawJson: string,
  schemas: FactSchemaRecord[]
): Partial<PackFormState> {
  const parsed: unknown = JSON.parse(rawJson);
  if (!isRecord(parsed)) {
    throw new Error("Manifest JSON root must be an object.");
  }

  const next: Partial<PackFormState> = { manifestJcsJson: rawJson };
  const packId = pickString(parsed, "pack_id", "packId");
  const packVersion = pickString(parsed, "pack_version", "packVersion");
  const countryCode = pickString(parsed, "country_code", "countryCode");
  const subdivisionCode = pickString(
    parsed,
    "subdivision_code",
    "subdivisionCode"
  );
  const regulatorCode = pickString(parsed, "regulator_code", "regulatorCode");
  const currencyCode = pickString(parsed, "currency_code", "currencyCode");
  const localeProfile = pickString(parsed, "locale_profile", "localeProfile");
  const mathKernelId = pickString(parsed, "math_kernel_id", "mathKernelId");
  const dayCountConvention = pickString(
    parsed,
    "day_count_convention",
    "dayCountConvention"
  );
  const effectiveDate = pickString(parsed, "effective_date", "effectiveDate");
  const manifestSha256 = pickString(
    parsed,
    "manifest_sha256",
    "manifestSha256"
  );
  const signatureBase64 = pickString(
    parsed,
    "signature_base64",
    "signatureBase64"
  );
  const signingKeyId = pickString(parsed, "signing_key_id", "signingKeyId");
  const factSchemaSha = pickString(
    parsed,
    "fact_schema_sha256",
    "factSchemaSha256"
  );

  if (packId) next.packId = packId;
  if (packVersion) next.packVersion = packVersion;
  if (countryCode) next.countryCode = countryCode;
  next.subdivisionCode = subdivisionCode ?? "";
  if (regulatorCode) next.regulatorCode = regulatorCode;
  if (currencyCode) next.currencyCode = currencyCode;
  if (localeProfile) next.localeProfile = localeProfile;
  if (mathKernelId) next.mathKernelId = mathKernelId;
  if (dayCountConvention) next.dayCountConvention = dayCountConvention;
  if (effectiveDate) next.effectiveDate = effectiveDate;
  if (manifestSha256) next.manifestSha256 = manifestSha256;
  if (signatureBase64) next.signatureBase64 = signatureBase64;
  if (signingKeyId) next.signingKeyId = signingKeyId;

  const rawRulesCount = parsed.rules_count ?? parsed.rulesCount;
  if (
    typeof rawRulesCount === "number" &&
    Number.isFinite(rawRulesCount) &&
    rawRulesCount >= 0
  ) {
    next.rulesCount = String(Math.floor(rawRulesCount));
  } else if (Array.isArray(parsed.rules)) {
    next.rulesCount = String(parsed.rules.length);
  }

  if (factSchemaSha) {
    const matched = schemas.find(
      (s) => s.schemaSha256.toLowerCase() === factSchemaSha.toLowerCase()
    );
    if (matched) {
      next.factSchemaId = matched.factSchemaId;
    }
  }
  return next;
}
