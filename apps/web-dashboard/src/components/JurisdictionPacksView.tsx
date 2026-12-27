import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  CheckCircle2,
  FileCode2,
  FileJson,
  KeyRound,
  Layers,
  Lock,
  Package,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import {
  complianceApi,
  type CatalogPackTemplate,
  type FactSchemaRecord,
  type FixtureContext,
  type FixtureVerificationReport,
  type GoldenFixture,
  type JurisdictionPackRecord,
  type PackInstallResult,
  type PackSigningKeyRecord,
  type TenantPackSubscriptionRecord,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  MOSS_PILL_BTN_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  StatTile,
  SurfaceCard,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  WorkspaceSplit,
} from "./ui";

export interface JurisdictionPacksViewProps {
  onError: (msg: string) => void;
  onDataChanged?: () => Promise<void> | void;
  onOpenRulesQueue?: () => void;
}

type PacksSubTab = "packs" | "subscriptions" | "schemas" | "keys";

const SUB_TABS: ReadonlyArray<{ id: PacksSubTab; label: string }> = [
  { id: "packs", label: "Packs & Installer" },
  { id: "subscriptions", label: "Subscriptions" },
  { id: "schemas", label: "Fact Schemas" },
  { id: "keys", label: "Signing Keys" },
];

const MATH_KERNEL_OPTIONS = [
  "RBI_NOMINAL_IRR",
  "US_REG_Z_ACTUARIAL",
  "EU_CCD_EFFECTIVE_APR",
  "SHARIA_PROFIT_RATE",
] as const;

const DAY_COUNT_OPTIONS = ["ACT_365", "ACT_360", "THIRTY_360", "ACT_ACT"] as const;

const PACK_STATUS_OPTIONS = ["VERIFIED", "DEPRECATED", "REVOKED"] as const;

interface PackFormState {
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

interface SchemaFormState {
  schemaKey: string;
  schemaVersion: string;
  localeProfile: string;
  currencyCode: string;
  jsonSchema: string;
}

interface KeyFormState {
  keyId: string;
  algorithm: string;
  issuer: string;
  publicKeyBase64: string;
  validFrom: string;
  validUntil: string;
}

const INITIAL_PACK_FORM: PackFormState = {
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

const INITIAL_SCHEMA_FORM: SchemaFormState = {
  schemaKey: "",
  schemaVersion: "1.0.0",
  localeProfile: "LOCALE-IN",
  currencyCode: "INR",
  jsonSchema: "",
};

const INITIAL_KEY_FORM: KeyFormState = {
  keyId: "",
  algorithm: "Ed25519",
  issuer: "",
  publicKeyBase64: "",
  validFrom: "",
  validUntil: "",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickString(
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

function pickStringArray(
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

function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function shortHash(value: string | null | undefined, length = 12): string {
  if (!value) return "—";
  if (value.length <= length) return value;
  return `${value.slice(0, length)}…`;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleString();
}

function prettyJson(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return "";
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

function toIsoOrNull(localDateTime: string): string | null {
  const trimmed = localDateTime.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date/time value: ${trimmed}`);
  }
  return parsed.toISOString();
}

function normalizeFixtureContext(raw: unknown): FixtureContext {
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
function parseFixturesJsonInput(raw: string): GoldenFixture[] | undefined {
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
    const fixtureId = pickString(entry, "fixtureId", "fixture_id") ?? `fixture-${idx + 1}`;
    const targetRuleId = pickString(entry, "targetRuleId", "target_rule_id");
    const expectedVerdict = pickString(entry, "expectedVerdict", "expected_verdict");
    if (!targetRuleId) {
      throw new Error(`Fixture "${fixtureId}" is missing targetRuleId / target_rule_id.`);
    }
    if (!expectedVerdict) {
      throw new Error(`Fixture "${fixtureId}" is missing expectedVerdict / expected_verdict.`);
    }
    const contextNode = entry.context;
    if (!isRecord(contextNode)) {
      throw new Error(`Fixture "${fixtureId}" is missing a valid context object.`);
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

function extractManifestFields(
  rawJson: string,
  schemas: FactSchemaRecord[],
  keys: PackSigningKeyRecord[]
): Partial<PackFormState> {
  const parsed: unknown = JSON.parse(rawJson);
  if (!isRecord(parsed)) {
    throw new Error("Manifest JSON root must be an object.");
  }

  const next: Partial<PackFormState> = { manifestJcsJson: rawJson };
  const packId = pickString(parsed, "pack_id", "packId");
  const packVersion = pickString(parsed, "pack_version", "packVersion");
  const countryCode = pickString(parsed, "country_code", "countryCode");
  const subdivisionCode = pickString(parsed, "subdivision_code", "subdivisionCode");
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
  const manifestSha256 = pickString(parsed, "manifest_sha256", "manifestSha256");
  const signatureBase64 = pickString(parsed, "signature_base64", "signatureBase64");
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
  if (signingKeyId && keys.some((k) => k.keyId === signingKeyId)) {
    next.signingKeyId = signingKeyId;
  } else if (signingKeyId) {
    next.signingKeyId = signingKeyId;
  }

  const rawRulesCount = parsed.rules_count ?? parsed.rulesCount;
  if (typeof rawRulesCount === "number" && Number.isFinite(rawRulesCount) && rawRulesCount >= 0) {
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

function readUploadedText(file: File): Promise<string> {
  return file.text();
}

export function JurisdictionPacksView({
  onError,
  onDataChanged,
  onOpenRulesQueue,
}: JurisdictionPacksViewProps) {
  const { session } = useAuth();
  const roles = useMemo(
    () => (session?.roles ?? []).map((r) => r.toUpperCase()),
    [session?.roles]
  );
  const canManagePacks = roles.some((r) => r === "COMPLIANCE_OFFICER" || r === "ADMIN");
  const canManageSubscriptions = roles.some(
    (r) => r === "COMPLIANCE_OFFICER" || r === "APPROVER" || r === "ADMIN"
  );
  const canVerifyFixtures = roles.some(
    (r) =>
      r === "COMPLIANCE_OFFICER" ||
      r === "APPROVER" ||
      r === "AUDITOR" ||
      r === "ADMIN"
  );

  const [activeTab, setActiveTab] = useState<PacksSubTab>("packs");
  const tabRefs = useRef<Record<PacksSubTab, HTMLButtonElement | null>>({
    packs: null,
    subscriptions: null,
    schemas: null,
    keys: null,
  });

  // Server data states
  const [catalog, setCatalog] = useState<CatalogPackTemplate[]>([]);
  const [packs, setPacks] = useState<JurisdictionPackRecord[]>([]);
  const [schemas, setSchemas] = useState<FactSchemaRecord[]>([]);
  const [keys, setKeys] = useState<PackSigningKeyRecord[]>([]);
  const [subscriptions, setSubscriptions] = useState<TenantPackSubscriptionRecord[]>([]);

  // Per-section loading & error states so partial failures never blank other panels
  const [loading, setLoading] = useState(true);
  const [sectionErrors, setSectionErrors] = useState<Partial<Record<
    "catalog" | "packs" | "schemas" | "keys" | "subscriptions",
    string
  >>>({});

  // Inspector & workflow states
  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const [selectedPackDetail, setSelectedPackDetail] =
    useState<JurisdictionPackRecord | null>(null);
  const [packDetailLoading, setPackDetailLoading] = useState(false);
  const packReqSeqRef = useRef(0);

  const [statusChoice, setStatusChoice] = useState<string>("VERIFIED");
  const [confirmRevokePack, setConfirmRevokePack] = useState(false);

  const [fixturesInput, setFixturesInput] = useState("");
  const [fixtureReport, setFixtureReport] = useState<FixtureVerificationReport | null>(
    null
  );
  const [installResult, setInstallResult] = useState<PackInstallResult | null>(null);

  const [registerPackOpen, setRegisterPackOpen] = useState(false);
  const [packForm, setPackForm] = useState<PackFormState>(INITIAL_PACK_FORM);
  const [prefillNotice, setPrefillNotice] = useState<string | null>(null);

  // Subscriptions state
  const [newSubPackRowId, setNewSubPackRowId] = useState("");
  const [newSubEnabled, setNewSubEnabled] = useState(true);
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(null);

  // Fact Schemas state
  const [selectedSchemaId, setSelectedSchemaId] = useState<string | null>(null);
  const [selectedSchemaDetail, setSelectedSchemaDetail] =
    useState<FactSchemaRecord | null>(null);
  const [schemaDetailLoading, setSchemaDetailLoading] = useState(false);
  const schemaReqSeqRef = useRef(0);
  const [schemaForm, setSchemaForm] = useState<SchemaFormState>(INITIAL_SCHEMA_FORM);

  // Signing Keys state
  const [keyForm, setKeyForm] = useState<KeyFormState>(INITIAL_KEY_FORM);
  const [confirmRevokeKeyId, setConfirmRevokeKeyId] = useState<string | null>(null);

  // Busy & status feedback
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const reportError = useCallback(
    (err: unknown) => {
      const msg = formatError(err);
      onError(msg);
      return msg;
    },
    [onError]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    const results = await Promise.allSettled([
      complianceApi.listPackCatalogTemplates(),
      complianceApi.listJurisdictionPacks(),
      complianceApi.listFactSchemas(),
      complianceApi.listPackSigningKeys(),
      complianceApi.listPackSubscriptions(),
    ]);

    const nextErrors: Partial<Record<
      "catalog" | "packs" | "schemas" | "keys" | "subscriptions",
      string
    >> = {};

    const [catalogRes, packsRes, schemasRes, keysRes, subsRes] = results;

    if (catalogRes.status === "fulfilled") {
      setCatalog(catalogRes.value);
    } else {
      nextErrors.catalog = formatError(catalogRes.reason);
    }

    if (packsRes.status === "fulfilled") {
      const loadedPacks = packsRes.value;
      setPacks(loadedPacks);
      setSelectedPackId((prev) => {
        if (prev && loadedPacks.some((p) => p.packRowId === prev)) return prev;
        return loadedPacks.length > 0 ? loadedPacks[0].packRowId : null;
      });
      setNewSubPackRowId((prev) => {
        if (prev && loadedPacks.some((p) => p.packRowId === prev)) return prev;
        const verified = loadedPacks.find((p) => p.packStatus === "VERIFIED");
        return verified?.packRowId ?? loadedPacks[0]?.packRowId ?? "";
      });
    } else {
      nextErrors.packs = formatError(packsRes.reason);
    }

    if (schemasRes.status === "fulfilled") {
      const loadedSchemas = schemasRes.value;
      setSchemas(loadedSchemas);
      setSelectedSchemaId((prev) => {
        if (prev && loadedSchemas.some((s) => s.factSchemaId === prev)) return prev;
        return loadedSchemas.length > 0 ? loadedSchemas[0].factSchemaId : null;
      });
    } else {
      nextErrors.schemas = formatError(schemasRes.reason);
    }

    if (keysRes.status === "fulfilled") {
      setKeys(keysRes.value);
    } else {
      nextErrors.keys = formatError(keysRes.reason);
    }

    if (subsRes.status === "fulfilled") {
      setSubscriptions(subsRes.value);
    } else {
      nextErrors.subscriptions = formatError(subsRes.reason);
    }

    setSectionErrors(nextErrors);
    const errorMessages = Object.values(nextErrors).filter(
      (msg): msg is string => typeof msg === "string" && msg.length > 0
    );
    if (errorMessages.length > 0) {
      onError(errorMessages[0]);
    }
    setLoading(false);
  }, [onError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Fetch fresh pack detail when selected row changes
  const fetchPackDetail = useCallback(
    async (packRowId: string) => {
      const seq = ++packReqSeqRef.current;
      setPackDetailLoading(true);
      try {
        const fresh = await complianceApi.getJurisdictionPack(packRowId);
        if (seq !== packReqSeqRef.current) return;
        setSelectedPackDetail(fresh);
        setStatusChoice(fresh.packStatus);
      } catch (err) {
        if (seq !== packReqSeqRef.current) return;
        reportError(err);
      } finally {
        if (seq === packReqSeqRef.current) {
          setPackDetailLoading(false);
        }
      }
    },
    [reportError]
  );

  useEffect(() => {
    if (!selectedPackId) {
      setSelectedPackDetail(null);
      return;
    }
    const localMatch = packs.find((p) => p.packRowId === selectedPackId) ?? null;
    if (localMatch) {
      setSelectedPackDetail(localMatch);
      setStatusChoice(localMatch.packStatus);
    }
    void fetchPackDetail(selectedPackId);
  }, [selectedPackId, packs, fetchPackDetail]);

  // Fetch fresh schema detail when selected schema changes
  const fetchSchemaDetail = useCallback(
    async (schemaId: string) => {
      const seq = ++schemaReqSeqRef.current;
      setSchemaDetailLoading(true);
      try {
        const fresh = await complianceApi.getFactSchema(schemaId);
        if (seq !== schemaReqSeqRef.current) return;
        setSelectedSchemaDetail(fresh);
      } catch (err) {
        if (seq !== schemaReqSeqRef.current) return;
        reportError(err);
      } finally {
        if (seq === schemaReqSeqRef.current) {
          setSchemaDetailLoading(false);
        }
      }
    },
    [reportError]
  );

  useEffect(() => {
    if (!selectedSchemaId) {
      setSelectedSchemaDetail(null);
      return;
    }
    const localMatch = schemas.find((s) => s.factSchemaId === selectedSchemaId) ?? null;
    if (localMatch) {
      setSelectedSchemaDetail(localMatch);
    }
    void fetchSchemaDetail(selectedSchemaId);
  }, [selectedSchemaId, schemas, fetchSchemaDetail]);

  // Accessible tab keyboard navigation (Left/Right/Home/End)
  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex = -1;
    if (e.key === "ArrowRight") nextIndex = (currentIndex + 1) % SUB_TABS.length;
    else if (e.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + SUB_TABS.length) % SUB_TABS.length;
    } else if (e.key === "Home") nextIndex = 0;
    else if (e.key === "End") nextIndex = SUB_TABS.length - 1;
    if (nextIndex === -1) return;
    e.preventDefault();
    const nextTab = SUB_TABS[nextIndex].id;
    setActiveTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  }

  function handleSelectPackRow(packRowId: string) {
    if (packRowId === selectedPackId) {
      void fetchPackDetail(packRowId);
      return;
    }
    setFixtureReport(null);
    setInstallResult(null);
    setConfirmRevokePack(false);
    setSelectedPackId(packRowId);
  }

  function handlePrefillSchemaFromCatalog(tpl: CatalogPackTemplate) {
    if (!tpl.schemaJson) return;
    setSchemaForm({
      schemaKey: tpl.packId.toLowerCase(),
      schemaVersion: tpl.packVersion ?? "1.0.0",
      localeProfile: tpl.localeProfile ?? "LOCALE-IN",
      currencyCode: tpl.currencyCode ?? "INR",
      jsonSchema: prettyJson(tpl.schemaJson),
    });
    setActiveTab("schemas");
    setActionSuccess(`Pre-filled Fact Schema form from ${tpl.packId}.`);
    setPrefillNotice(null);
  }

  function handlePrefillManifestAndFixtures(tpl: CatalogPackTemplate) {
    try {
      const extracted = extractManifestFields(tpl.manifestJson, schemas, keys);
      setPackForm((prev) => ({
        ...prev,
        ...extracted,
        packId: extracted.packId ?? tpl.packId,
        packVersion: extracted.packVersion ?? tpl.packVersion ?? prev.packVersion,
        countryCode: extracted.countryCode ?? tpl.countryCode ?? prev.countryCode,
        subdivisionCode:
          extracted.subdivisionCode ?? tpl.subdivisionCode ?? "",
        regulatorCode:
          extracted.regulatorCode ?? tpl.regulatorCode ?? prev.regulatorCode,
        currencyCode: extracted.currencyCode ?? tpl.currencyCode ?? prev.currencyCode,
        localeProfile:
          extracted.localeProfile ?? tpl.localeProfile ?? prev.localeProfile,
        mathKernelId: extracted.mathKernelId ?? tpl.mathKernelId ?? prev.mathKernelId,
        dayCountConvention:
          extracted.dayCountConvention ??
          tpl.dayCountConvention ??
          prev.dayCountConvention,
        effectiveDate:
          extracted.effectiveDate ?? tpl.effectiveDate ?? prev.effectiveDate,
        rulesCount: extracted.rulesCount ?? String(tpl.rulesCount),
        manifestJcsJson: tpl.manifestJson,
      }));
    } catch (err) {
      reportError(err);
      return;
    }

    if (tpl.fixturesJson) {
      setFixturesInput(prettyJson(tpl.fixturesJson));
    } else {
      setFixturesInput("");
    }
    setFixtureReport(null);
    setInstallResult(null);
    setRegisterPackOpen(true);

    const fixtureNote = tpl.fixturesJson
      ? `and loaded ${tpl.fixturesCount} golden fixtures into the verifier box`
      : "(no bundled .fixtures.json file for this template)";
    const notice = `Pre-filled Pack Registration form from ${tpl.packId} ${fixtureNote}. Add the Ed25519 signature, manifest SHA-256, signing key, and matching FactSchema before registering.`;
    setPrefillNotice(notice);
    setActionSuccess(`Pre-filled manifest for ${tpl.packId}.`);
  }

  async function handleManifestFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await readUploadedText(file);
      const extracted = extractManifestFields(text, schemas, keys);
      setPackForm((prev) => ({ ...prev, ...extracted }));
      setRegisterPackOpen(true);
      setPrefillNotice(`Loaded manifest from ${file.name}.`);
    } catch (err) {
      reportError(`Failed to parse manifest file "${file.name}": ${formatError(err)}`);
    }
  }

  async function handleFixturesFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await readUploadedText(file);
      // Validate format immediately while keeping readable pretty JSON in editor
      parseFixturesJsonInput(text);
      setFixturesInput(prettyJson(text));
      setFixtureReport(null);
      setActionSuccess(`Loaded golden fixtures from ${file.name}.`);
    } catch (err) {
      reportError(err);
    }
  }

  async function handleSchemaFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await readUploadedText(file);
      JSON.parse(text);
      const derivedKey = file.name.replace(/\.schema\.json$|\.json$/i, "");
      setSchemaForm((prev) => ({
        ...prev,
        schemaKey: prev.schemaKey || derivedKey,
        jsonSchema: prettyJson(text),
      }));
      setActionSuccess(`Loaded JSON Schema from ${file.name}.`);
    } catch (err) {
      reportError(`Invalid schema file "${file.name}": ${formatError(err)}`);
    }
  }

  async function handleRegisterPack(e: FormEvent) {
    e.preventDefault();
    if (!canManagePacks) return;
    const rulesCount = Number.parseInt(packForm.rulesCount, 10);
    if (!Number.isFinite(rulesCount) || rulesCount < 0) {
      onError("rulesCount must be a non-negative integer.");
      return;
    }
    if (!packForm.factSchemaId.trim()) {
      onError("Select a registered FactSchema before registering this pack.");
      return;
    }
    if (!packForm.signingKeyId.trim()) {
      onError("Select a registered Ed25519 signing key before registering this pack.");
      return;
    }

    setBusyAction("register-pack");
    setActionSuccess(null);
    try {
      const created = await complianceApi.registerJurisdictionPack({
        packId: packForm.packId.trim(),
        packVersion: packForm.packVersion.trim(),
        countryCode: packForm.countryCode.trim().toUpperCase(),
        subdivisionCode: packForm.subdivisionCode.trim()
          ? packForm.subdivisionCode.trim().toUpperCase()
          : null,
        regulatorCode: packForm.regulatorCode.trim().toUpperCase(),
        currencyCode: packForm.currencyCode.trim().toUpperCase(),
        localeProfile: packForm.localeProfile.trim().toUpperCase(),
        mathKernelId: packForm.mathKernelId.trim().toUpperCase(),
        dayCountConvention: packForm.dayCountConvention.trim().toUpperCase(),
        effectiveDate: packForm.effectiveDate.trim(),
        factSchemaId: packForm.factSchemaId.trim(),
        manifestJcsJson: packForm.manifestJcsJson,
        manifestSha256: packForm.manifestSha256.trim(),
        signatureBase64: packForm.signatureBase64.trim(),
        signingKeyId: packForm.signingKeyId.trim(),
        rulesCount,
      });
      setSelectedPackId(created.packRowId);
      setSelectedPackDetail(created);
      setRegisterPackOpen(false);
      setPrefillNotice(null);
      setActionSuccess(
        `Registered signed pack ${created.packId} v${created.packVersion}.`
      );
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      reportError(err);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUpdatePackStatus() {
    if (!selectedPackDetail || !canManagePacks) return;
    if (statusChoice === "REVOKED" && !confirmRevokePack) {
      setConfirmRevokePack(true);
      return;
    }
    setBusyAction("update-pack-status");
    setActionSuccess(null);
    try {
      const updated = await complianceApi.updateJurisdictionPackStatus(
        selectedPackDetail.packRowId,
        statusChoice
      );
      setSelectedPackDetail(updated);
      setConfirmRevokePack(false);
      setActionSuccess(
        `Updated ${updated.packId} v${updated.packVersion} status to ${updated.packStatus}.`
      );
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      reportError(err);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleVerifyFixtures() {
    if (!selectedPackDetail || !canVerifyFixtures) return;
    let parsedFixtures: GoldenFixture[] | undefined;
    try {
      parsedFixtures = parseFixturesJsonInput(fixturesInput);
    } catch (err) {
      reportError(err);
      return;
    }

    setBusyAction("verify-fixtures");
    setActionSuccess(null);
    setInstallResult(null);
    try {
      const report = await complianceApi.verifyPackFixtures(
        selectedPackDetail.packRowId,
        parsedFixtures
      );
      setFixtureReport(report);
      setActionSuccess(
        `Verified ${report.passedFixtures}/${report.totalFixtures} golden fixtures.`
      );
    } catch (err) {
      reportError(err);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleInstallPack() {
    if (!selectedPackDetail || !canManagePacks) return;
    let parsedFixtures: GoldenFixture[] | undefined;
    try {
      parsedFixtures = parseFixturesJsonInput(fixturesInput);
    } catch (err) {
      reportError(err);
      return;
    }

    setBusyAction("install-pack");
    setActionSuccess(null);
    try {
      const result = await complianceApi.installJurisdictionPack(
        selectedPackDetail.packRowId,
        parsedFixtures
      );
      setInstallResult(result);
      setFixtureReport(result.fixtureReport);
      setActionSuccess(
        `Staged ${result.stagedRuleIds.length} rules from ${result.packId} v${result.packVersion} as REVIEW_PENDING.`
      );
      await onDataChanged?.();
    } catch (err) {
      reportError(err);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAddSubscription(e: FormEvent) {
    e.preventDefault();
    if (!canManageSubscriptions || !newSubPackRowId) return;
    setBusyAction("add-subscription");
    setActionSuccess(null);
    try {
      const created = await complianceApi.upsertPackSubscription(
        newSubPackRowId,
        newSubEnabled
      );
      setActionSuccess(
        `Subscribed to ${created.packId} v${created.packVersion} (${created.enabled ? "enabled" : "disabled"}).`
      );
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      reportError(err);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleSubscription(sub: TenantPackSubscriptionRecord) {
    if (!canManageSubscriptions) return;
    setBusyAction(`toggle-sub-${sub.subscriptionId}`);
    setActionSuccess(null);
    try {
      const updated = await complianceApi.upsertPackSubscription(
        sub.packRowId,
        !sub.enabled
      );
      setActionSuccess(
        `${updated.enabled ? "Enabled" : "Disabled"} subscription for ${updated.packId} v${updated.packVersion}.`
      );
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      reportError(err);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteSubscription(subscriptionId: string) {
    if (!canManageSubscriptions) return;
    setBusyAction(`delete-sub-${subscriptionId}`);
    setActionSuccess(null);
    try {
      await complianceApi.deletePackSubscription(subscriptionId);
      setConfirmDeleteSubId(null);
      setActionSuccess("Removed tenant pack subscription.");
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      reportError(err);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRegisterSchema(e: FormEvent) {
    e.preventDefault();
    if (!canManagePacks) return;
    try {
      JSON.parse(schemaForm.jsonSchema);
    } catch (err) {
      reportError(`Fact Schema JSON is invalid: ${formatError(err)}`);
      return;
    }
    setBusyAction("register-schema");
    setActionSuccess(null);
    try {
      const created = await complianceApi.registerFactSchema({
        schemaKey: schemaForm.schemaKey.trim(),
        schemaVersion: schemaForm.schemaVersion.trim(),
        localeProfile: schemaForm.localeProfile.trim().toUpperCase(),
        currencyCode: schemaForm.currencyCode.trim().toUpperCase(),
        jsonSchema: schemaForm.jsonSchema,
      });
      setSelectedSchemaId(created.factSchemaId);
      setSelectedSchemaDetail(created);
      setPackForm((prev) => ({ ...prev, factSchemaId: created.factSchemaId }));
      setActionSuccess(
        `Registered Fact Schema ${created.schemaKey} v${created.schemaVersion}.`
      );
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      reportError(err);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRegisterKey(e: FormEvent) {
    e.preventDefault();
    if (!canManagePacks) return;
    let validFromIso: string | null = null;
    let validUntilIso: string | null = null;
    try {
      validFromIso = toIsoOrNull(keyForm.validFrom);
      validUntilIso = toIsoOrNull(keyForm.validUntil);
    } catch (err) {
      reportError(err);
      return;
    }

    setBusyAction("register-key");
    setActionSuccess(null);
    try {
      const created = await complianceApi.registerPackSigningKey({
        keyId: keyForm.keyId.trim(),
        algorithm: keyForm.algorithm.trim() || "Ed25519",
        issuer: keyForm.issuer.trim(),
        publicKeyBase64: keyForm.publicKeyBase64.trim(),
        validFrom: validFromIso,
        validUntil: validUntilIso,
      });
      setKeyForm(INITIAL_KEY_FORM);
      setPackForm((prev) => ({ ...prev, signingKeyId: created.keyId }));
      setActionSuccess(`Registered Ed25519 signing key ${created.keyId}.`);
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      reportError(err);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRevokeKey(keyId: string) {
    if (!canManagePacks) return;
    setBusyAction(`revoke-key-${keyId}`);
    setActionSuccess(null);
    try {
      const revoked = await complianceApi.revokePackSigningKey(keyId);
      setConfirmRevokeKeyId(null);
      setActionSuccess(`Revoked signing key ${revoked.keyId}.`);
      await loadAll();
      await onDataChanged?.();
    } catch (err) {
      reportError(err);
    } finally {
      setBusyAction(null);
    }
  }

  const indiaCatalogCount = catalog.filter((t) => t.countryCode === "IN").length;
  const globalAlphaCount = catalog.length - indiaCatalogCount;
  const passRatePct = fixtureReport
    ? `${(fixtureReport.passRate * 100).toFixed(1)}%`
    : "—";
  const canUpdateSelectedPackStatus =
    Boolean(selectedPackDetail) &&
    canManagePacks &&
    selectedPackDetail?.scope === "TENANT" &&
    selectedPackDetail?.packStatus !== "REVOKED";

  return (
    <div className="space-y-5">
      {/* Header bar with accessible sub-tabs and Refresh */}
      <div className="ft-card flex flex-col gap-3 rounded-2xl px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div
          role="tablist"
          aria-label="Jurisdiction packs sections"
          className="flex flex-wrap items-center gap-1.5"
        >
          {SUB_TABS.map((tab, idx) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                ref={(el) => {
                  tabRefs.current[tab.id] = el;
                }}
                id={`packs-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`packs-tabpanel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={
                  active
                    ? "signal-transition inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-full bg-[#1D4ED8] px-4 py-1.5 text-xs font-bold text-white shadow-xs"
                    : "signal-transition inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                }
              >
                {tab.id === "packs" && <Package className="h-3.5 w-3.5" aria-hidden="true" />}
                {tab.id === "subscriptions" && (
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {tab.id === "schemas" && (
                  <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {tab.id === "keys" && <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading || busyAction !== null}
          className={SOFT_PILL_BTN_CLS}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </div>

      {actionSuccess && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-2.5 text-xs font-semibold text-[#065F46]"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{actionSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            className="text-[11px] font-bold underline hover:opacity-80"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: Packs & Installer */}
      {activeTab === "packs" && (
        <div
          id="packs-tabpanel-packs"
          role="tabpanel"
          aria-labelledby="packs-tab-packs"
          className="space-y-5"
        >
          {/* Bundled Catalog Reference Panel */}
          <SurfaceCard
            title="Bundled Pack Catalog"
            highlightWord="Catalog"
            titleIcon={<Package className="h-4 w-4" aria-hidden="true" />}
            subtitle={
              catalog.length > 0
                ? `${catalog.length} bundled templates (${indiaCatalogCount} India commercial, ${globalAlphaCount} global alpha). Read-only reference for pre-filling schemas, manifests, and golden fixtures.`
                : "Read-only catalog templates bundled under rule-packs/catalog."
            }
          >
            {sectionErrors.catalog && (
              <div
                role="alert"
                className="mb-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#991B1B]"
              >
                Catalog unavailable: {sectionErrors.catalog}
              </div>
            )}
            {loading && catalog.length === 0 ? (
              <TableSkeleton rows={2} />
            ) : catalog.length === 0 ? (
              <SectionEmpty message="No bundled catalog templates were returned by /api/v1/packs/catalog." />
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                {catalog.map((tpl) => {
                  const jurisdiction = [
                    tpl.countryCode,
                    tpl.subdivisionCode,
                    tpl.regulatorCode,
                  ]
                    .filter(Boolean)
                    .join(" / ");
                  return (
                    <article
                      key={tpl.stem}
                      className="ft-well flex flex-col justify-between gap-3 rounded-xl p-4"
                    >
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="truncate font-mono text-xs font-extrabold text-slate-900">
                              {tpl.packId}
                            </h3>
                            <p className="mt-0.5 font-mono text-[11px] font-semibold text-slate-500">
                              v{tpl.packVersion ?? "—"} · {jurisdiction || "—"}
                            </p>
                          </div>
                          {tpl.legalReviewStatus ? (
                            <VerdictPill status={tpl.legalReviewStatus} />
                          ) : (
                            <VerdictPill status="DRAFT" />
                          )}
                        </div>

                        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
                          <div>
                            <dt className="font-semibold text-slate-500">Rules</dt>
                            <dd className="font-mono font-bold text-slate-900">
                              {tpl.rulesCount}
                            </dd>
                          </div>
                          <div>
                            <dt className="font-semibold text-slate-500">Fixtures</dt>
                            <dd className="font-mono font-bold text-slate-900">
                              {tpl.fixturesCount}
                            </dd>
                          </div>
                          <div className="col-span-2">
                            <dt className="font-semibold text-slate-500">
                              Fact Schema SHA-256
                            </dt>
                            <dd
                              className="truncate font-mono text-slate-700"
                              title={tpl.factSchemaSha256 ?? ""}
                            >
                              {shortHash(tpl.factSchemaSha256, 16)}
                            </dd>
                          </div>
                        </dl>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handlePrefillSchemaFromCatalog(tpl)}
                          disabled={!tpl.schemaJson}
                          title={
                            tpl.schemaJson
                              ? "Switch to Fact Schemas tab and pre-fill registration form"
                              : "No bundled schema JSON available for this template"
                          }
                          className={SOFT_PILL_BTN_CLS}
                        >
                          <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Pre-fill Schema</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePrefillManifestAndFixtures(tpl)}
                          className={MOSS_PILL_BTN_CLS}
                        >
                          <FileJson className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Pre-fill Manifest &amp; Fixtures</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </SurfaceCard>

          <WorkspaceSplit
            ratio="7/5"
            primary={
              <>
                {/* Registered Signed Packs Table */}
                <SurfaceCard
                  title="Registered Signed Packs"
                  highlightWord="Packs"
                  titleIcon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
                  subtitle="Click any pack row to fetch fresh details, verify golden fixtures, or stage rules via the fail-closed installer."
                >
                  {sectionErrors.packs && (
                    <div
                      role="alert"
                      className="mb-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#991B1B]"
                    >
                      Packs unavailable: {sectionErrors.packs}
                    </div>
                  )}
                  {loading && packs.length === 0 ? (
                    <TableSkeleton rows={4} />
                  ) : packs.length === 0 ? (
                    <SectionEmpty
                      message="No signed jurisdiction packs are registered yet. Register a signing key, FactSchema, and signed manifest below."
                      actionLabel={canManagePacks ? "Open Registration Form" : undefined}
                      onAction={
                        canManagePacks ? () => setRegisterPackOpen(true) : undefined
                      }
                    />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            <th className="py-2 pr-3">Pack / Version</th>
                            <th className="py-2 pr-3">Scope</th>
                            <th className="py-2 pr-3">Jurisdiction</th>
                            <th className="py-2 pr-3 text-right">Rules</th>
                            <th className="py-2 pr-3">Status</th>
                            <th className="py-2">Signing Key</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {packs.map((pack) => {
                            const isSelected = pack.packRowId === selectedPackId;
                            const jurisdiction = [
                              pack.countryCode,
                              pack.subdivisionCode,
                              pack.regulatorCode,
                            ]
                              .filter(Boolean)
                              .join(" / ");
                            return (
                              <tr
                                key={pack.packRowId}
                                onClick={() => handleSelectPackRow(pack.packRowId)}
                                className={`cursor-pointer transition ${
                                  isSelected
                                    ? "bg-[#EFF6FF]"
                                    : "hover:bg-slate-50"
                                }`}
                              >
                                <td className="py-2.5 pr-3">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleSelectPackRow(pack.packRowId);
                                    }}
                                    className="text-left focus:outline-none focus:underline"
                                  >
                                    <span className="block font-mono font-bold text-slate-900">
                                      {pack.packId}
                                    </span>
                                    <span className="font-mono text-[11px] text-slate-500">
                                      v{pack.packVersion}
                                    </span>
                                  </button>
                                </td>
                                <td className="py-2.5 pr-3 font-mono text-[11px] font-semibold text-slate-700">
                                  {pack.scope}
                                </td>
                                <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-700">
                                  {jurisdiction}
                                </td>
                                <td className="py-2.5 pr-3 text-right font-mono font-bold text-slate-900">
                                  {pack.rulesCount}
                                </td>
                                <td className="py-2.5 pr-3">
                                  <VerdictPill status={pack.packStatus} />
                                </td>
                                <td className="py-2.5 font-mono text-[11px] text-slate-600">
                                  {pack.signingKeyId}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </SurfaceCard>

                {/* Register Signed Pack Form */}
                <SurfaceCard
                  title="Register Signed Pack"
                  highlightWord="Signed"
                  titleIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                  subtitle="Requires Ed25519 signature over canonical RFC 8785 JCS manifest JSON and matching FactSchema metadata."
                  actions={
                    <button
                      type="button"
                      onClick={() => setRegisterPackOpen((v) => !v)}
                      className={SOFT_PILL_BTN_CLS}
                    >
                      {registerPackOpen ? "Collapse Form" : "Expand Form"}
                    </button>
                  }
                >
                  {!canManagePacks && (
                    <div className="mb-3 flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium text-[#92400E]">
                      <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        Read-only access. Registering signed packs requires{" "}
                        <strong className="font-mono">COMPLIANCE_OFFICER</strong> or{" "}
                        <strong className="font-mono">ADMIN</strong>.
                      </span>
                    </div>
                  )}

                  {prefillNotice && (
                    <div className="mb-3 rounded-xl border border-blue-200 bg-[#EFF6FF] px-3.5 py-2.5 text-xs font-medium text-[#1E40AF]">
                      {prefillNotice}
                    </div>
                  )}

                  {registerPackOpen ? (
                    <form onSubmit={(e) => void handleRegisterPack(e)} className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5">
                        <span className="text-xs font-semibold text-slate-700">
                          Upload a <code className="font-mono">.manifest.json</code> file to auto-fill metadata
                        </span>
                        <label className={SOFT_PILL_BTN_CLS}>
                          <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Choose Manifest</span>
                          <input
                            type="file"
                            accept=".json,application/json"
                            onChange={(e) => void handleManifestFileUpload(e)}
                            disabled={!canManagePacks}
                            className="sr-only"
                          />
                        </label>
                      </div>

                      <fieldset disabled={!canManagePacks} className="space-y-4 disabled:opacity-65">
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <FieldGroup label="Pack ID" htmlFor="pack-id">
                            <input
                              id="pack-id"
                              required
                              value={packForm.packId}
                              onChange={(e) =>
                                setPackForm((p) => ({ ...p, packId: e.target.value }))
                              }
                              placeholder="IN_RBI_DL_KFS_2025"
                              className={`${INPUT_CLS} font-mono`}
                            />
                          </FieldGroup>
                          <FieldGroup label="Pack Version (semver)" htmlFor="pack-version">
                            <input
                              id="pack-version"
                              required
                              value={packForm.packVersion}
                              onChange={(e) =>
                                setPackForm((p) => ({ ...p, packVersion: e.target.value }))
                              }
                              placeholder="1.0.0"
                              className={`${INPUT_CLS} font-mono`}
                            />
                          </FieldGroup>
                          <FieldGroup label="Country Code (ISO-2)" htmlFor="pack-country">
                            <input
                              id="pack-country"
                              required
                              maxLength={2}
                              value={packForm.countryCode}
                              onChange={(e) =>
                                setPackForm((p) => ({ ...p, countryCode: e.target.value }))
                              }
                              placeholder="IN"
                              className={`${INPUT_CLS} font-mono uppercase`}
                            />
                          </FieldGroup>
                          <FieldGroup
                            label="Subdivision Code (optional)"
                            htmlFor="pack-subdivision"
                            hint="Example: IN-MH, US-CA"
                          >
                            <input
                              id="pack-subdivision"
                              value={packForm.subdivisionCode}
                              onChange={(e) =>
                                setPackForm((p) => ({
                                  ...p,
                                  subdivisionCode: e.target.value,
                                }))
                              }
                              placeholder="IN-MH"
                              className={`${INPUT_CLS} font-mono uppercase`}
                            />
                          </FieldGroup>
                          <FieldGroup label="Regulator Code" htmlFor="pack-regulator">
                            <input
                              id="pack-regulator"
                              required
                              value={packForm.regulatorCode}
                              onChange={(e) =>
                                setPackForm((p) => ({
                                  ...p,
                                  regulatorCode: e.target.value,
                                }))
                              }
                              placeholder="RBI"
                              className={`${INPUT_CLS} font-mono uppercase`}
                            />
                          </FieldGroup>
                          <FieldGroup label="Currency Code (ISO-3)" htmlFor="pack-currency">
                            <input
                              id="pack-currency"
                              required
                              maxLength={3}
                              value={packForm.currencyCode}
                              onChange={(e) =>
                                setPackForm((p) => ({ ...p, currencyCode: e.target.value }))
                              }
                              placeholder="INR"
                              className={`${INPUT_CLS} font-mono uppercase`}
                            />
                          </FieldGroup>
                          <FieldGroup label="Locale Profile" htmlFor="pack-locale">
                            <input
                              id="pack-locale"
                              required
                              value={packForm.localeProfile}
                              onChange={(e) =>
                                setPackForm((p) => ({
                                  ...p,
                                  localeProfile: e.target.value,
                                }))
                              }
                              placeholder="LOCALE-IN"
                              className={`${INPUT_CLS} font-mono`}
                            />
                          </FieldGroup>
                          <FieldGroup label="Math Kernel ID" htmlFor="pack-kernel">
                            <select
                              id="pack-kernel"
                              value={packForm.mathKernelId}
                              onChange={(e) =>
                                setPackForm((p) => ({
                                  ...p,
                                  mathKernelId: e.target.value,
                                }))
                              }
                              className={`${INPUT_CLS} font-mono`}
                            >
                              {MATH_KERNEL_OPTIONS.map((k) => (
                                <option key={k} value={k}>
                                  {k}
                                </option>
                              ))}
                              {!MATH_KERNEL_OPTIONS.includes(
                                packForm.mathKernelId as (typeof MATH_KERNEL_OPTIONS)[number]
                              ) &&
                                packForm.mathKernelId && (
                                  <option value={packForm.mathKernelId}>
                                    {packForm.mathKernelId}
                                  </option>
                                )}
                            </select>
                          </FieldGroup>
                          <FieldGroup label="Day Count Convention" htmlFor="pack-dcc">
                            <select
                              id="pack-dcc"
                              value={packForm.dayCountConvention}
                              onChange={(e) =>
                                setPackForm((p) => ({
                                  ...p,
                                  dayCountConvention: e.target.value,
                                }))
                              }
                              className={`${INPUT_CLS} font-mono`}
                            >
                              {DAY_COUNT_OPTIONS.map((d) => (
                                <option key={d} value={d}>
                                  {d}
                                </option>
                              ))}
                              {!DAY_COUNT_OPTIONS.includes(
                                packForm.dayCountConvention as (typeof DAY_COUNT_OPTIONS)[number]
                              ) &&
                                packForm.dayCountConvention && (
                                  <option value={packForm.dayCountConvention}>
                                    {packForm.dayCountConvention}
                                  </option>
                                )}
                            </select>
                          </FieldGroup>
                          <FieldGroup label="Effective Date" htmlFor="pack-effective">
                            <input
                              id="pack-effective"
                              type="date"
                              required
                              value={packForm.effectiveDate}
                              onChange={(e) =>
                                setPackForm((p) => ({
                                  ...p,
                                  effectiveDate: e.target.value,
                                }))
                              }
                              className={`${INPUT_CLS} font-mono`}
                            />
                          </FieldGroup>
                          <FieldGroup label="Fact Schema" htmlFor="pack-schema">
                            <select
                              id="pack-schema"
                              required
                              value={packForm.factSchemaId}
                              onChange={(e) =>
                                setPackForm((p) => ({
                                  ...p,
                                  factSchemaId: e.target.value,
                                }))
                              }
                              className={INPUT_CLS}
                            >
                              <option value="">Select FactSchema…</option>
                              {schemas.map((s) => (
                                <option key={s.factSchemaId} value={s.factSchemaId}>
                                  {s.schemaKey} v{s.schemaVersion} ({s.currencyCode} ·{" "}
                                  {s.localeProfile} · {shortHash(s.schemaSha256, 8)})
                                </option>
                              ))}
                            </select>
                          </FieldGroup>
                          <FieldGroup label="Signing Key ID" htmlFor="pack-signing-key">
                            <select
                              id="pack-signing-key"
                              required
                              value={packForm.signingKeyId}
                              onChange={(e) =>
                                setPackForm((p) => ({
                                  ...p,
                                  signingKeyId: e.target.value,
                                }))
                              }
                              className={`${INPUT_CLS} font-mono`}
                            >
                              <option value="">Select Ed25519 key…</option>
                              {keys.map((k) => (
                                <option key={k.keyRowId} value={k.keyId}>
                                  {k.keyId} ({k.status} · {k.scope})
                                </option>
                              ))}
                            </select>
                          </FieldGroup>
                          <FieldGroup label="Rules Count" htmlFor="pack-rules-count">
                            <input
                              id="pack-rules-count"
                              type="number"
                              min={0}
                              required
                              value={packForm.rulesCount}
                              onChange={(e) =>
                                setPackForm((p) => ({
                                  ...p,
                                  rulesCount: e.target.value,
                                }))
                              }
                              className={`${INPUT_CLS} font-mono`}
                            />
                          </FieldGroup>
                          <FieldGroup
                            label="Manifest SHA-256 (hex)"
                            htmlFor="pack-sha256"
                            hint="SHA-256 digest of the canonical RFC 8785 JCS manifest."
                          >
                            <input
                              id="pack-sha256"
                              required
                              value={packForm.manifestSha256}
                              onChange={(e) =>
                                setPackForm((p) => ({
                                  ...p,
                                  manifestSha256: e.target.value,
                                }))
                              }
                              placeholder="64-character lowercase hex digest"
                              className={`${INPUT_CLS} font-mono`}
                            />
                          </FieldGroup>
                        </div>

                        <FieldGroup
                          label="Ed25519 Signature (Base64)"
                          htmlFor="pack-signature"
                        >
                          <textarea
                            id="pack-signature"
                            required
                            rows={2}
                            value={packForm.signatureBase64}
                            onChange={(e) =>
                              setPackForm((p) => ({
                                ...p,
                                signatureBase64: e.target.value,
                              }))
                            }
                            placeholder="Base64-encoded detached Ed25519 signature"
                            className={`${INPUT_CLS} font-mono text-xs`}
                          />
                        </FieldGroup>

                        <FieldGroup
                          label="Manifest JCS JSON"
                          htmlFor="pack-manifest-json"
                        >
                          <textarea
                            id="pack-manifest-json"
                            required
                            rows={8}
                            value={packForm.manifestJcsJson}
                            onChange={(e) =>
                              setPackForm((p) => ({
                                ...p,
                                manifestJcsJson: e.target.value,
                              }))
                            }
                            placeholder='{"pack_id": "...", "rules": [...]}'
                            className={`${INPUT_CLS} font-mono text-xs`}
                          />
                        </FieldGroup>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="submit"
                            disabled={busyAction !== null}
                            className={DARK_PILL_BTN_CLS}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {busyAction === "register-pack"
                                ? "Verifying & Registering…"
                                : "Register Signed Pack"}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPackForm(INITIAL_PACK_FORM);
                              setPrefillNotice(null);
                            }}
                            className={SOFT_PILL_BTN_CLS}
                          >
                            Reset
                          </button>
                        </div>
                      </fieldset>
                    </form>
                  ) : (
                    <p className="text-xs font-medium text-slate-600">
                      Expand the form above or click <strong>Pre-fill Manifest &amp; Fixtures</strong>{" "}
                      on any catalog template card to populate fields.
                    </p>
                  )}
                </SurfaceCard>
              </>
            }
            secondary={
              /* Pack Inspector, Golden-Fixture Verifier & Safe Installer */
              <SurfaceCard
                title="Pack Inspector & Installer"
                highlightWord="Installer"
                titleIcon={<ShieldAlert className="h-4 w-4" aria-hidden="true" />}
                subtitle="Re-verify Ed25519 signature + golden fixtures before staging rules."
              >
                {!selectedPackDetail ? (
                  <SectionEmpty message="Select a registered jurisdiction pack from the table to inspect its manifest, verify fixtures, or run the safe installer." />
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <h3 className="font-mono text-sm font-extrabold text-slate-900">
                          {selectedPackDetail.packId}
                        </h3>
                        <p className="mt-0.5 font-mono text-xs font-semibold text-slate-500">
                          v{selectedPackDetail.packVersion} · {selectedPackDetail.scope} ·{" "}
                          {selectedPackDetail.countryCode}
                          {selectedPackDetail.subdivisionCode
                            ? ` / ${selectedPackDetail.subdivisionCode}`
                            : ""}{" "}
                          / {selectedPackDetail.regulatorCode}
                        </p>
                      </div>
                      <VerdictPill status={selectedPackDetail.packStatus} />
                    </div>

                    {packDetailLoading && (
                      <p className="text-[11px] font-medium text-slate-500">
                        Refreshing pack record…
                      </p>
                    )}

                    <dl className="ft-well grid grid-cols-1 gap-x-4 gap-y-2.5 rounded-xl p-3.5 text-xs sm:grid-cols-2">
                      <div className="sm:col-span-2">
                        <dt className="text-[11px] font-bold text-slate-500">
                          Manifest SHA-256
                        </dt>
                        <dd className="mt-0.5 break-all font-mono text-[11px] text-slate-800">
                          {selectedPackDetail.manifestSha256}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-bold text-slate-500">
                          Signing Key ID
                        </dt>
                        <dd className="mt-0.5 font-mono text-slate-800">
                          {selectedPackDetail.signingKeyId}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-bold text-slate-500">
                          Day Count Convention
                        </dt>
                        <dd className="mt-0.5 font-mono text-slate-800">
                          {selectedPackDetail.dayCountConvention}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-bold text-slate-500">
                          Math Kernel ID
                        </dt>
                        <dd className="mt-0.5 font-mono text-slate-800">
                          {selectedPackDetail.mathKernelId}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-bold text-slate-500">
                          Effective Date
                        </dt>
                        <dd className="mt-0.5 font-mono text-slate-800">
                          {selectedPackDetail.effectiveDate ?? "—"}
                        </dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-[11px] font-bold text-slate-500">
                          Fact Schema ID
                        </dt>
                        <dd className="mt-0.5 break-all font-mono text-[11px] text-slate-800">
                          {selectedPackDetail.factSchemaId}
                        </dd>
                      </div>
                    </dl>

                    <TraceDisclosure
                      label="Manifest JCS JSON"
                      badge={`${selectedPackDetail.rulesCount} rules`}
                    >
                      <pre className="max-h-64 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-100">
                        {prettyJson(selectedPackDetail.manifestJcsJson)}
                      </pre>
                    </TraceDisclosure>

                    {/* Pack Status Update */}
                    <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                      <p className="text-xs font-bold text-slate-800">Pack Status Control</p>
                      {!canManagePacks ? (
                        <p className="text-[11px] font-medium text-slate-500">
                          Requires <span className="font-mono">COMPLIANCE_OFFICER</span> or{" "}
                          <span className="font-mono">ADMIN</span>.
                        </p>
                      ) : selectedPackDetail.scope !== "TENANT" ? (
                        <p className="text-[11px] font-medium text-slate-500">
                          GLOBAL-scoped packs are immutable from tenant workspaces.
                        </p>
                      ) : selectedPackDetail.packStatus === "REVOKED" ? (
                        <p className="text-[11px] font-medium text-[#991B1B]">
                          This pack is permanently revoked and cannot be reactivated.
                        </p>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            aria-label="Pack status"
                            value={statusChoice}
                            onChange={(e) => {
                              setStatusChoice(e.target.value);
                              setConfirmRevokePack(false);
                            }}
                            className={`${INPUT_CLS} w-auto min-w-[160px] font-mono text-xs`}
                          >
                            {PACK_STATUS_OPTIONS.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={
                              !canUpdateSelectedPackStatus ||
                              busyAction !== null ||
                              statusChoice === selectedPackDetail.packStatus
                            }
                            onClick={() => void handleUpdatePackStatus()}
                            className={
                              confirmRevokePack
                                ? "signal-transition inline-flex min-h-[40px] cursor-pointer items-center justify-center rounded-full bg-[#991B1B] px-4 py-2 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-45"
                                : SOFT_PILL_BTN_CLS
                            }
                          >
                            {confirmRevokePack
                              ? "Confirm Permanent Revoke"
                              : "Update Status"}
                          </button>
                          {confirmRevokePack && (
                            <button
                              type="button"
                              onClick={() => setConfirmRevokePack(false)}
                              className={SOFT_PILL_BTN_CLS}
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Golden Fixtures Verifier */}
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-xs font-bold text-slate-900">
                            Golden Fixtures Verifier
                          </h4>
                          <p className="text-[11px] font-medium text-slate-500">
                            Upload or paste <code className="font-mono">[...]</code> or{" "}
                            <code className="font-mono">{`{ "fixtures": [...] }`}</code>, or
                            leave empty to use embedded manifest fixtures.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <label className={SOFT_PILL_BTN_CLS}>
                            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Upload JSON</span>
                            <input
                              type="file"
                              accept=".json,application/json"
                              onChange={(e) => void handleFixturesFileUpload(e)}
                              className="sr-only"
                            />
                          </label>
                          {fixturesInput && (
                            <button
                              type="button"
                              onClick={() => {
                                setFixturesInput("");
                                setFixtureReport(null);
                              }}
                              className={SOFT_PILL_BTN_CLS}
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>

                      <textarea
                        aria-label="Golden fixtures JSON"
                        rows={6}
                        value={fixturesInput}
                        onChange={(e) => setFixturesInput(e.target.value)}
                        placeholder='Leave blank to use embedded manifest fixtures, or paste JSON array / {"fixtures": [...]}'
                        className={`${INPUT_CLS} font-mono text-[11px]`}
                      />

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!canVerifyFixtures || busyAction !== null}
                          onClick={() => void handleVerifyFixtures()}
                          className={MOSS_PILL_BTN_CLS}
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {busyAction === "verify-fixtures"
                              ? "Verifying…"
                              : "Verify Golden Fixtures"}
                          </span>
                        </button>
                        {!canVerifyFixtures && (
                          <span className="text-[11px] font-medium text-slate-500">
                            Requires COMPLIANCE_OFFICER, APPROVER, AUDITOR, or ADMIN.
                          </span>
                        )}
                      </div>

                      {fixtureReport && (
                        <div className="space-y-3 pt-1">
                          <div className="grid grid-cols-3 gap-2.5">
                            <StatTile
                              label="Passed"
                              value={`${fixtureReport.passedFixtures} / ${fixtureReport.totalFixtures}`}
                            />
                            <StatTile label="Pass Rate" value={passRatePct} />
                            <StatTile
                              label="Failed"
                              value={fixtureReport.failedFixtures}
                            />
                          </div>

                          {fixtureReport.failures.length > 0 ? (
                            <div className="space-y-2">
                              <p className="text-[11px] font-bold uppercase tracking-wider text-[#991B1B]">
                                Failure Diagnostics ({fixtureReport.failures.length})
                              </p>
                              <ul className="space-y-2">
                                {fixtureReport.failures.map((f, idx) => (
                                  <li
                                    key={`${f.fixtureId}-${f.targetRuleId}-${idx}`}
                                    className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-mono font-bold text-[#991B1B]">
                                        {f.fixtureId} · {f.targetRuleId}
                                      </span>
                                      <span className="flex items-center gap-1.5">
                                        <span className="text-[10px] font-bold text-slate-600">
                                          exp
                                        </span>
                                        <VerdictPill status={f.expectedVerdict} />
                                        <span className="text-[10px] font-bold text-slate-600">
                                          got
                                        </span>
                                        <VerdictPill status={f.actualVerdict} />
                                      </span>
                                    </div>
                                    <p className="mt-1.5 text-[11px] font-medium text-[#7F1D1D]">
                                      {f.detail}
                                    </p>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : fixtureReport.totalFixtures > 0 ? (
                            <p className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs font-semibold text-[#065F46]">
                              100% golden fixtures passed. Safe to run fail-closed install.
                            </p>
                          ) : null}
                        </div>
                      )}
                    </div>

                    {/* Safe Pack Installer */}
                    <div className="space-y-3 rounded-xl border border-blue-200 bg-[#EFF6FF]/60 p-3.5">
                      <p className="text-xs font-medium leading-relaxed text-[#1E3A8A]">
                        Fail-closed install re-verifies Ed25519 signature + 100% golden
                        fixtures, and ALWAYS stages rules as{" "}
                        <strong className="font-mono">REVIEW_PENDING</strong> (never
                        auto-activating).
                      </p>

                      <button
                        type="button"
                        disabled={
                          !canManagePacks ||
                          busyAction !== null ||
                          selectedPackDetail.packStatus !== "VERIFIED"
                        }
                        onClick={() => void handleInstallPack()}
                        className={DARK_PILL_BTN_CLS}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {busyAction === "install-pack"
                            ? "Installing…"
                            : "Install Pack (Stage REVIEW_PENDING)"}
                        </span>
                      </button>

                      {!canManagePacks && (
                        <p className="text-[11px] font-medium text-slate-600">
                          Requires <span className="font-mono">COMPLIANCE_OFFICER</span> or{" "}
                          <span className="font-mono">ADMIN</span>.
                        </p>
                      )}

                      {installResult && (
                        <div className="space-y-2.5 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3 text-xs text-[#065F46]">
                          <p className="font-bold">
                            Installed {installResult.packId} v{installResult.packVersion} —{" "}
                            {installResult.stagedRuleIds.length} rule(s) staged as{" "}
                            <span className="font-mono">REVIEW_PENDING</span> (
                            {installResult.fixtureReport.passedFixtures}/
                            {installResult.fixtureReport.totalFixtures} fixtures passed).
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {installResult.stagedRuleIds.map((rid) => (
                              <span
                                key={rid}
                                className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#065F46] ring-1 ring-[#A7F3D0]"
                              >
                                {rid}
                              </span>
                            ))}
                          </div>
                          {onOpenRulesQueue && (
                            <button
                              type="button"
                              onClick={onOpenRulesQueue}
                              className={MOSS_PILL_BTN_CLS}
                            >
                              Review Staged Rules
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </SurfaceCard>
            }
          />
        </div>
      )}

      {/* TAB 2: Subscriptions */}
      {activeTab === "subscriptions" && (
        <div
          id="packs-tabpanel-subscriptions"
          role="tabpanel"
          aria-labelledby="packs-tab-subscriptions"
          className="space-y-5"
        >
          <SurfaceCard
            title="Tenant Pack Subscriptions"
            highlightWord="Subscriptions"
            titleIcon={<Layers className="h-4 w-4" aria-hidden="true" />}
            subtitle="Control which verified jurisdiction packs are active for this tenant."
          >
            {sectionErrors.subscriptions && (
              <div
                role="alert"
                className="mb-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#991B1B]"
              >
                Subscriptions unavailable: {sectionErrors.subscriptions}
              </div>
            )}

            {/* Add Subscription Selector */}
            <form
              onSubmit={(e) => void handleAddSubscription(e)}
              className="ft-well mb-4 flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-end"
            >
              <div className="flex-1">
                <FieldGroup
                  label="Add / Update Pack Subscription"
                  htmlFor="sub-pack-select"
                  hint={
                    canManageSubscriptions
                      ? "Only VERIFIED packs with active signing keys can be enabled."
                      : "Requires COMPLIANCE_OFFICER, APPROVER, or ADMIN."
                  }
                >
                  <select
                    id="sub-pack-select"
                    value={newSubPackRowId}
                    disabled={!canManageSubscriptions || packs.length === 0}
                    onChange={(e) => setNewSubPackRowId(e.target.value)}
                    className={INPUT_CLS}
                  >
                    <option value="">Select a registered pack…</option>
                    {packs.map((p) => (
                      <option key={p.packRowId} value={p.packRowId}>
                        {p.packId} v{p.packVersion} · {p.packStatus} · {p.scope}
                      </option>
                    ))}
                  </select>
                </FieldGroup>
              </div>
              <label className="flex min-h-[40px] cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={newSubEnabled}
                  disabled={!canManageSubscriptions}
                  onChange={(e) => setNewSubEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-[#1D4ED8]"
                />
                <span>Enabled</span>
              </label>
              <button
                type="submit"
                disabled={
                  !canManageSubscriptions || !newSubPackRowId || busyAction !== null
                }
                className={DARK_PILL_BTN_CLS}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {busyAction === "add-subscription" ? "Saving…" : "Add Subscription"}
                </span>
              </button>
            </form>

            {loading && subscriptions.length === 0 ? (
              <TableSkeleton rows={3} />
            ) : subscriptions.length === 0 ? (
              <SectionEmpty message="No tenant pack subscriptions exist yet. Select a registered pack above to subscribe." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="py-2 pr-3">Pack ID</th>
                      <th className="py-2 pr-3">Version</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Subscribed By</th>
                      <th className="py-2 pr-3">Subscribed At</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {subscriptions.map((sub) => {
                      const confirmingDelete =
                        confirmDeleteSubId === sub.subscriptionId;
                      return (
                        <tr key={sub.subscriptionId} className="hover:bg-slate-50">
                          <td className="py-2.5 pr-3 font-mono font-bold text-slate-900">
                            {sub.packId}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-700">
                            v{sub.packVersion}
                          </td>
                          <td className="py-2.5 pr-3">
                            <VerdictPill status={sub.enabled ? "ACTIVE" : "PAUSED"} />
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                            {sub.subscribedBy}
                          </td>
                          <td className="py-2.5 pr-3 text-[11px] text-slate-600">
                            {formatTimestamp(sub.subscribedAt)}
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={
                                  !canManageSubscriptions || busyAction !== null
                                }
                                onClick={() => void handleToggleSubscription(sub)}
                                className={SOFT_PILL_BTN_CLS}
                              >
                                {sub.enabled ? "Disable" : "Enable"}
                              </button>
                              {confirmingDelete ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyAction !== null}
                                    onClick={() =>
                                      void handleDeleteSubscription(sub.subscriptionId)
                                    }
                                    className="signal-transition inline-flex min-h-[40px] cursor-pointer items-center rounded-full bg-[#991B1B] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-45"
                                  >
                                    Confirm Remove
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteSubId(null)}
                                    className={SOFT_PILL_BTN_CLS}
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={
                                    !canManageSubscriptions || busyAction !== null
                                  }
                                  onClick={() =>
                                    setConfirmDeleteSubId(sub.subscriptionId)
                                  }
                                  className={SOFT_PILL_BTN_CLS}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>Remove</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SurfaceCard>
        </div>
      )}

      {/* TAB 3: Fact Schemas */}
      {activeTab === "schemas" && (
        <div
          id="packs-tabpanel-schemas"
          role="tabpanel"
          aria-labelledby="packs-tab-schemas"
        >
          <WorkspaceSplit
            ratio="7/5"
            primary={
              <>
                <SurfaceCard
                  title="Draft 2020-12 Fact Schemas"
                  highlightWord="Schemas"
                  titleIcon={<FileCode2 className="h-4 w-4" aria-hidden="true" />}
                  subtitle="Click any schema row to fetch its canonical record and JSON Schema preview."
                >
                  {sectionErrors.schemas && (
                    <div
                      role="alert"
                      className="mb-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#991B1B]"
                    >
                      Schemas unavailable: {sectionErrors.schemas}
                    </div>
                  )}
                  {loading && schemas.length === 0 ? (
                    <TableSkeleton rows={3} />
                  ) : schemas.length === 0 ? (
                    <SectionEmpty message="No Fact Schemas registered yet. Pre-fill one from the Bundled Pack Catalog or upload a .schema.json file below." />
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                            <th className="py-2 pr-3">Schema Key</th>
                            <th className="py-2 pr-3">Version</th>
                            <th className="py-2 pr-3">Scope</th>
                            <th className="py-2 pr-3">Currency</th>
                            <th className="py-2 pr-3">Locale</th>
                            <th className="py-2">SHA-256</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {schemas.map((s) => {
                            const selected = s.factSchemaId === selectedSchemaId;
                            return (
                              <tr
                                key={s.factSchemaId}
                                onClick={() => setSelectedSchemaId(s.factSchemaId)}
                                className={`cursor-pointer transition ${
                                  selected ? "bg-[#EFF6FF]" : "hover:bg-slate-50"
                                }`}
                              >
                                <td className="py-2.5 pr-3">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedSchemaId(s.factSchemaId);
                                    }}
                                    className="font-mono font-bold text-slate-900 focus:underline focus:outline-none"
                                  >
                                    {s.schemaKey}
                                  </button>
                                </td>
                                <td className="py-2.5 pr-3 font-mono text-slate-700">
                                  v{s.schemaVersion}
                                </td>
                                <td className="py-2.5 pr-3 font-mono text-[11px] font-semibold text-slate-700">
                                  {s.scope}
                                </td>
                                <td className="py-2.5 pr-3 font-mono text-slate-700">
                                  {s.currencyCode}
                                </td>
                                <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-700">
                                  {s.localeProfile}
                                </td>
                                <td
                                  className="py-2.5 font-mono text-[11px] text-slate-600"
                                  title={s.schemaSha256}
                                >
                                  {shortHash(s.schemaSha256, 12)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </SurfaceCard>

                <SurfaceCard
                  title="Register Fact Schema"
                  highlightWord="Register"
                  titleIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                  subtitle="Register a JSON Schema Draft 2020-12 definition for pack validation."
                >
                  {!canManagePacks && (
                    <div className="mb-3 flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium text-[#92400E]">
                      <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>
                        Read-only access. Requires{" "}
                        <strong className="font-mono">COMPLIANCE_OFFICER</strong> or{" "}
                        <strong className="font-mono">ADMIN</strong>.
                      </span>
                    </div>
                  )}

                  <form onSubmit={(e) => void handleRegisterSchema(e)} className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3.5 py-2.5">
                      <span className="text-xs font-semibold text-slate-700">
                        Upload a <code className="font-mono">.schema.json</code> file
                      </span>
                      <label className={SOFT_PILL_BTN_CLS}>
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Choose Schema</span>
                        <input
                          type="file"
                          accept=".json,application/json"
                          onChange={(e) => void handleSchemaFileUpload(e)}
                          disabled={!canManagePacks}
                          className="sr-only"
                        />
                      </label>
                    </div>

                    <fieldset disabled={!canManagePacks} className="space-y-4 disabled:opacity-65">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <FieldGroup label="Schema Key" htmlFor="schema-key">
                          <input
                            id="schema-key"
                            required
                            value={schemaForm.schemaKey}
                            onChange={(e) =>
                              setSchemaForm((p) => ({ ...p, schemaKey: e.target.value }))
                            }
                            placeholder="in_rbi_dl_kfs_2025"
                            className={`${INPUT_CLS} font-mono`}
                          />
                        </FieldGroup>
                        <FieldGroup label="Schema Version (semver)" htmlFor="schema-version">
                          <input
                            id="schema-version"
                            required
                            value={schemaForm.schemaVersion}
                            onChange={(e) =>
                              setSchemaForm((p) => ({
                                ...p,
                                schemaVersion: e.target.value,
                              }))
                            }
                            placeholder="1.0.0"
                            className={`${INPUT_CLS} font-mono`}
                          />
                        </FieldGroup>
                        <FieldGroup label="Locale Profile" htmlFor="schema-locale">
                          <input
                            id="schema-locale"
                            required
                            value={schemaForm.localeProfile}
                            onChange={(e) =>
                              setSchemaForm((p) => ({
                                ...p,
                                localeProfile: e.target.value,
                              }))
                            }
                            placeholder="LOCALE-IN"
                            className={`${INPUT_CLS} font-mono`}
                          />
                        </FieldGroup>
                        <FieldGroup label="Currency Code (ISO-3)" htmlFor="schema-currency">
                          <input
                            id="schema-currency"
                            required
                            maxLength={3}
                            value={schemaForm.currencyCode}
                            onChange={(e) =>
                              setSchemaForm((p) => ({
                                ...p,
                                currencyCode: e.target.value,
                              }))
                            }
                            placeholder="INR"
                            className={`${INPUT_CLS} font-mono uppercase`}
                          />
                        </FieldGroup>
                      </div>

                      <FieldGroup label="JSON Schema (Draft 2020-12)" htmlFor="schema-json">
                        <textarea
                          id="schema-json"
                          required
                          rows={9}
                          value={schemaForm.jsonSchema}
                          onChange={(e) =>
                            setSchemaForm((p) => ({ ...p, jsonSchema: e.target.value }))
                          }
                          placeholder='{"$schema": "https://json-schema.org/draft/2020-12/schema", "type": "object", ...}'
                          className={`${INPUT_CLS} font-mono text-xs`}
                        />
                      </FieldGroup>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="submit"
                          disabled={busyAction !== null}
                          className={DARK_PILL_BTN_CLS}
                        >
                          <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {busyAction === "register-schema"
                              ? "Registering…"
                              : "Register Fact Schema"}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSchemaForm(INITIAL_SCHEMA_FORM)}
                          className={SOFT_PILL_BTN_CLS}
                        >
                          Reset
                        </button>
                      </div>
                    </fieldset>
                  </form>
                </SurfaceCard>
              </>
            }
            secondary={
              <SurfaceCard
                title="Schema Preview"
                highlightWord="Preview"
                titleIcon={<FileJson className="h-4 w-4" aria-hidden="true" />}
                subtitle="Full canonical schema fetched from /api/v1/packs/schemas/{schemaId}."
              >
                {!selectedSchemaDetail ? (
                  <SectionEmpty message="Select a Fact Schema row to inspect its Draft 2020-12 definition." />
                ) : (
                  <div className="space-y-3">
                    {schemaDetailLoading && (
                      <p className="text-[11px] font-medium text-slate-500">
                        Refreshing schema record…
                      </p>
                    )}
                    <dl className="ft-well grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl p-3.5 text-xs">
                      <div className="col-span-2">
                        <dt className="text-[11px] font-bold text-slate-500">
                          Schema Key / Version
                        </dt>
                        <dd className="mt-0.5 font-mono font-bold text-slate-900">
                          {selectedSchemaDetail.schemaKey} v
                          {selectedSchemaDetail.schemaVersion}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-bold text-slate-500">Scope</dt>
                        <dd className="mt-0.5 font-mono text-slate-800">
                          {selectedSchemaDetail.scope}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] font-bold text-slate-500">
                          Currency / Locale
                        </dt>
                        <dd className="mt-0.5 font-mono text-slate-800">
                          {selectedSchemaDetail.currencyCode} ·{" "}
                          {selectedSchemaDetail.localeProfile}
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-[11px] font-bold text-slate-500">SHA-256</dt>
                        <dd className="mt-0.5 break-all font-mono text-[11px] text-slate-800">
                          {selectedSchemaDetail.schemaSha256}
                        </dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-[11px] font-bold text-slate-500">
                          Fact Schema ID
                        </dt>
                        <dd className="mt-0.5 break-all font-mono text-[11px] text-slate-700">
                          {selectedSchemaDetail.factSchemaId}
                        </dd>
                      </div>
                    </dl>
                    <pre className="max-h-[440px] overflow-auto rounded-xl bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-slate-100">
                      {prettyJson(selectedSchemaDetail.jsonSchema)}
                    </pre>
                  </div>
                )}
              </SurfaceCard>
            }
          />
        </div>
      )}

      {/* TAB 4: Signing Keys */}
      {activeTab === "keys" && (
        <div
          id="packs-tabpanel-keys"
          role="tabpanel"
          aria-labelledby="packs-tab-keys"
        >
          <WorkspaceSplit
            ratio="7/5"
            primary={
              <SurfaceCard
                title="Ed25519 Signing Keys"
                highlightWord="Signing"
                titleIcon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
                subtitle="Trusted public keys used to verify signed jurisdiction pack manifests."
              >
                {sectionErrors.keys && (
                  <div
                    role="alert"
                    className="mb-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-2.5 text-xs font-semibold text-[#991B1B]"
                  >
                    Signing keys unavailable: {sectionErrors.keys}
                  </div>
                )}
                {loading && keys.length === 0 ? (
                  <TableSkeleton rows={3} />
                ) : keys.length === 0 ? (
                  <SectionEmpty message="No Ed25519 signing keys are registered yet. Add a public key in the form on the right." />
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[740px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          <th className="py-2 pr-3">Key ID</th>
                          <th className="py-2 pr-3">Issuer</th>
                          <th className="py-2 pr-3">Scope</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 pr-3">Fingerprint</th>
                          <th className="py-2 pr-3">Validity Window</th>
                          <th className="py-2 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {keys.map((k) => {
                          const canRevoke =
                            canManagePacks &&
                            k.scope === "TENANT" &&
                            k.status !== "REVOKED";
                          const confirming = confirmRevokeKeyId === k.keyId;
                          return (
                            <tr key={k.keyRowId} className="hover:bg-slate-50">
                              <td className="py-2.5 pr-3 font-mono font-bold text-slate-900">
                                {k.keyId}
                              </td>
                              <td className="py-2.5 pr-3 text-slate-700">{k.issuer}</td>
                              <td className="py-2.5 pr-3 font-mono text-[11px] font-semibold text-slate-700">
                                {k.scope}
                              </td>
                              <td className="py-2.5 pr-3">
                                <VerdictPill status={k.status} />
                              </td>
                              <td
                                className="py-2.5 pr-3 font-mono text-[11px] text-slate-600"
                                title={k.keyFingerprintSha256}
                              >
                                {shortHash(k.keyFingerprintSha256, 12)}
                              </td>
                              <td className="py-2.5 pr-3 text-[11px] text-slate-600">
                                <span className="block">
                                  From: {formatTimestamp(k.validFrom)}
                                </span>
                                <span className="block">
                                  Until: {formatTimestamp(k.validUntil)}
                                </span>
                                {k.revokedAt && (
                                  <span className="block font-semibold text-[#991B1B]">
                                    Revoked: {formatTimestamp(k.revokedAt)}
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 text-right">
                                {canRevoke ? (
                                  confirming ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      <button
                                        type="button"
                                        disabled={busyAction !== null}
                                        onClick={() => void handleRevokeKey(k.keyId)}
                                        className="signal-transition inline-flex min-h-[40px] cursor-pointer items-center rounded-full bg-[#991B1B] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-45"
                                      >
                                        Confirm Revoke
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmRevokeKeyId(null)}
                                        className={SOFT_PILL_BTN_CLS}
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={busyAction !== null}
                                      onClick={() => setConfirmRevokeKeyId(k.keyId)}
                                      className={SOFT_PILL_BTN_CLS}
                                    >
                                      Revoke
                                    </button>
                                  )
                                ) : (
                                  <span className="text-[11px] font-medium text-slate-400">
                                    {k.status === "REVOKED"
                                      ? "Revoked"
                                      : k.scope !== "TENANT"
                                      ? "Global"
                                      : "Read-only"}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </SurfaceCard>
            }
            secondary={
              <SurfaceCard
                title="Register Signing Key"
                highlightWord="Key"
                titleIcon={<Plus className="h-4 w-4" aria-hidden="true" />}
                subtitle="Registers a tenant-scoped Ed25519 X.509/raw Base64 public key."
              >
                {!canManagePacks && (
                  <div className="mb-3 flex items-center gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium text-[#92400E]">
                    <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      Read-only access. Requires{" "}
                      <strong className="font-mono">COMPLIANCE_OFFICER</strong> or{" "}
                      <strong className="font-mono">ADMIN</strong>.
                    </span>
                  </div>
                )}
                <form onSubmit={(e) => void handleRegisterKey(e)} className="space-y-4">
                  <fieldset disabled={!canManagePacks} className="space-y-4 disabled:opacity-65">
                    <FieldGroup label="Key ID" htmlFor="key-id">
                      <input
                        id="key-id"
                        required
                        value={keyForm.keyId}
                        onChange={(e) =>
                          setKeyForm((p) => ({ ...p, keyId: e.target.value }))
                        }
                        placeholder="pack-signer-2026-01"
                        className={`${INPUT_CLS} font-mono`}
                      />
                    </FieldGroup>
                    <FieldGroup label="Algorithm" htmlFor="key-algo">
                      <input
                        id="key-algo"
                        readOnly
                        value={keyForm.algorithm}
                        className={`${INPUT_CLS} bg-slate-50 font-mono text-slate-600`}
                      />
                    </FieldGroup>
                    <FieldGroup label="Issuer" htmlFor="key-issuer">
                      <input
                        id="key-issuer"
                        required
                        value={keyForm.issuer}
                        onChange={(e) =>
                          setKeyForm((p) => ({ ...p, issuer: e.target.value }))
                        }
                        placeholder="Compliance Engineering"
                        className={INPUT_CLS}
                      />
                    </FieldGroup>
                    <FieldGroup
                      label="Public Key (Base64)"
                      htmlFor="key-pubkey"
                      hint="Ed25519 SPKI DER public key encoded in Base64."
                    >
                      <textarea
                        id="key-pubkey"
                        required
                        rows={3}
                        value={keyForm.publicKeyBase64}
                        onChange={(e) =>
                          setKeyForm((p) => ({
                            ...p,
                            publicKeyBase64: e.target.value,
                          }))
                        }
                        placeholder="MCowBQYDK2VwAyEA..."
                        className={`${INPUT_CLS} font-mono text-xs`}
                      />
                    </FieldGroup>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <FieldGroup label="Valid From (optional)" htmlFor="key-valid-from">
                        <input
                          id="key-valid-from"
                          type="datetime-local"
                          value={keyForm.validFrom}
                          onChange={(e) =>
                            setKeyForm((p) => ({ ...p, validFrom: e.target.value }))
                          }
                          className={`${INPUT_CLS} font-mono text-xs`}
                        />
                      </FieldGroup>
                      <FieldGroup label="Valid Until (optional)" htmlFor="key-valid-until">
                        <input
                          id="key-valid-until"
                          type="datetime-local"
                          value={keyForm.validUntil}
                          onChange={(e) =>
                            setKeyForm((p) => ({ ...p, validUntil: e.target.value }))
                          }
                          className={`${INPUT_CLS} font-mono text-xs`}
                        />
                      </FieldGroup>
                    </div>
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className={DARK_PILL_BTN_CLS}
                    >
                      <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {busyAction === "register-key"
                          ? "Registering…"
                          : "Register Signing Key"}
                      </span>
                    </button>
                  </fieldset>
                </form>
              </SurfaceCard>
            }
          />
        </div>
      )}
    </div>
  );
}
