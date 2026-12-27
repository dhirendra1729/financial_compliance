import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  CheckCircle2,
  FileCode2,
  KeyRound,
  Layers,
  Package,
  Plus,
  RefreshCw,
} from "lucide-react";
import {
  complianceApi,
  type CatalogPackTemplate,
  type FactSchemaRecord,
  type FixtureVerificationReport,
  type GoldenFixture,
  type JurisdictionPackRecord,
  type PackInstallResult,
  type PackSigningKeyRecord,
  type TenantPackSubscriptionRecord,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  UnderlineTabs,
  ViewToolbar,
} from "./ui";
import {
  INITIAL_KEY_FORM,
  INITIAL_PACK_FORM,
  INITIAL_SCHEMA_FORM,
  extractManifestFields,
  formatError,
  parseFixturesJsonInput,
  prettyJson,
  readUploadedText,
  toIsoOrNull,
  type KeyFormState,
  type PackFormState,
  type PacksSubTab,
  type SchemaFormState,
  type SectionErrorsMap,
} from "./packs/packHelpers";
import { PacksCatalogTab } from "./packs/PacksCatalogTab";
import { SubscriptionsTab } from "./packs/SubscriptionsTab";
import { SchemasTab } from "./packs/SchemasTab";
import { SigningKeysTab } from "./packs/SigningKeysTab";

export interface JurisdictionPacksViewProps {
  onError: (msg: string) => void;
  onDataChanged?: () => Promise<void> | void;
  onOpenRulesQueue?: () => void;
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
  const canManagePacks = roles.some(
    (r) => r === "COMPLIANCE_OFFICER" || r === "ADMIN"
  );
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

  // Server data states
  const [catalog, setCatalog] = useState<CatalogPackTemplate[]>([]);
  const [packs, setPacks] = useState<JurisdictionPackRecord[]>([]);
  const [schemas, setSchemas] = useState<FactSchemaRecord[]>([]);
  const [keys, setKeys] = useState<PackSigningKeyRecord[]>([]);
  const [subscriptions, setSubscriptions] = useState<
    TenantPackSubscriptionRecord[]
  >([]);

  // Per-section loading & error states so partial failures never blank other panels
  const [loading, setLoading] = useState(true);
  const [sectionErrors, setSectionErrors] = useState<SectionErrorsMap>({});

  // Inspector & workflow states
  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const [selectedPackDetail, setSelectedPackDetail] =
    useState<JurisdictionPackRecord | null>(null);
  const [packDetailLoading, setPackDetailLoading] = useState(false);
  const packReqSeqRef = useRef(0);

  const [statusChoice, setStatusChoice] = useState<string>("VERIFIED");
  const [confirmRevokePack, setConfirmRevokePack] = useState(false);

  const [fixturesInput, setFixturesInput] = useState("");
  const [fixtureReport, setFixtureReport] =
    useState<FixtureVerificationReport | null>(null);
  const [installResult, setInstallResult] = useState<PackInstallResult | null>(
    null
  );

  // Slide-over drawer states
  const [registerPackOpen, setRegisterPackOpen] = useState(false);
  const [addSubOpen, setAddSubOpen] = useState(false);
  const [registerSchemaOpen, setRegisterSchemaOpen] = useState(false);
  const [registerKeyOpen, setRegisterKeyOpen] = useState(false);

  const [packForm, setPackForm] = useState<PackFormState>(INITIAL_PACK_FORM);
  const [prefillNotice, setPrefillNotice] = useState<string | null>(null);

  // Subscriptions state
  const [newSubPackRowId, setNewSubPackRowId] = useState("");
  const [newSubEnabled, setNewSubEnabled] = useState(true);
  const [confirmDeleteSubId, setConfirmDeleteSubId] = useState<string | null>(
    null
  );

  // Fact Schemas state
  const [selectedSchemaId, setSelectedSchemaId] = useState<string | null>(null);
  const [selectedSchemaDetail, setSelectedSchemaDetail] =
    useState<FactSchemaRecord | null>(null);
  const [schemaDetailLoading, setSchemaDetailLoading] = useState(false);
  const schemaReqSeqRef = useRef(0);
  const [schemaForm, setSchemaForm] =
    useState<SchemaFormState>(INITIAL_SCHEMA_FORM);

  // Signing Keys state
  const [keyForm, setKeyForm] = useState<KeyFormState>(INITIAL_KEY_FORM);
  const [confirmRevokeKeyId, setConfirmRevokeKeyId] = useState<string | null>(
    null
  );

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

    const nextErrors: SectionErrorsMap = {};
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
        if (prev && loadedSchemas.some((s) => s.factSchemaId === prev))
          return prev;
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

  const effectiveSelectedPack =
    selectedPackDetail ??
    (selectedPackId
      ? (packs.find((p) => p.packRowId === selectedPackId) ?? null)
      : null);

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
    const localMatch =
      schemas.find((s) => s.factSchemaId === selectedSchemaId) ?? null;
    if (localMatch) {
      setSelectedSchemaDetail(localMatch);
    }
    void fetchSchemaDetail(selectedSchemaId);
  }, [selectedSchemaId, schemas, fetchSchemaDetail]);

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
    setRegisterSchemaOpen(true);
    setActionSuccess(`Pre-filled Fact Schema drawer from ${tpl.packId}.`);
    setPrefillNotice(null);
  }

  function handlePrefillManifestAndFixtures(tpl: CatalogPackTemplate) {
    try {
      const extracted = extractManifestFields(tpl.manifestJson, schemas);
      setPackForm((prev) => ({
        ...prev,
        ...extracted,
        packId: extracted.packId ?? tpl.packId,
        packVersion:
          extracted.packVersion ?? tpl.packVersion ?? prev.packVersion,
        countryCode:
          extracted.countryCode ?? tpl.countryCode ?? prev.countryCode,
        subdivisionCode:
          extracted.subdivisionCode ?? tpl.subdivisionCode ?? "",
        regulatorCode:
          extracted.regulatorCode ?? tpl.regulatorCode ?? prev.regulatorCode,
        currencyCode:
          extracted.currencyCode ?? tpl.currencyCode ?? prev.currencyCode,
        localeProfile:
          extracted.localeProfile ?? tpl.localeProfile ?? prev.localeProfile,
        mathKernelId:
          extracted.mathKernelId ?? tpl.mathKernelId ?? prev.mathKernelId,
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
      ? `and loaded ${tpl.fixturesCount} golden fixtures into the Inspector verifier`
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
      const extracted = extractManifestFields(text, schemas);
      setPackForm((prev) => ({ ...prev, ...extracted }));
      setRegisterPackOpen(true);
      setPrefillNotice(`Loaded manifest from ${file.name}.`);
    } catch (err) {
      reportError(
        `Failed to parse manifest file "${file.name}": ${formatError(err)}`
      );
    }
  }

  async function handleFixturesFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await readUploadedText(file);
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
      onError(
        "Select a registered Ed25519 signing key before registering this pack."
      );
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
    if (!effectiveSelectedPack || !canManagePacks) return;
    if (statusChoice === "REVOKED" && !confirmRevokePack) {
      setConfirmRevokePack(true);
      return;
    }
    setBusyAction("update-pack-status");
    setActionSuccess(null);
    try {
      const updated = await complianceApi.updateJurisdictionPackStatus(
        effectiveSelectedPack.packRowId,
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
    if (!effectiveSelectedPack || !canVerifyFixtures) return;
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
        effectiveSelectedPack.packRowId,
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
    if (!effectiveSelectedPack || !canManagePacks) return;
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
        effectiveSelectedPack.packRowId,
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
      setAddSubOpen(false);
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
      setRegisterSchemaOpen(false);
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
      setRegisterKeyOpen(false);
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

  const primaryAction = useMemo(() => {
    if (activeTab === "packs") {
      return canManagePacks
        ? {
            label: "Register Signed Pack",
            onClick: () => setRegisterPackOpen(true),
          }
        : null;
    }
    if (activeTab === "subscriptions") {
      return canManageSubscriptions
        ? {
            label: "Add Subscription",
            onClick: () => setAddSubOpen(true),
          }
        : null;
    }
    if (activeTab === "schemas") {
      return canManagePacks
        ? {
            label: "Register Schema",
            onClick: () => setRegisterSchemaOpen(true),
          }
        : null;
    }
    return canManagePacks
      ? {
          label: "Register Signing Key",
          onClick: () => setRegisterKeyOpen(true),
        }
      : null;
  }, [activeTab, canManagePacks, canManageSubscriptions]);

  return (
    <div className="wb-view-enter space-y-4">
      {/* Top IDE ViewToolbar */}
      <div className="overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)]">
        <ViewToolbar
          className="border-b-0 py-0"
          left={
            <UnderlineTabs<PacksSubTab>
              ariaLabel="Jurisdiction packs sections"
              activeTab={activeTab}
              onChange={setActiveTab}
              tabs={[
                {
                  id: "packs",
                  label: "Packs & Installer",
                  count: packs.length,
                  icon: <Package className="h-3.5 w-3.5" aria-hidden="true" />,
                },
                {
                  id: "subscriptions",
                  label: "Subscriptions",
                  count: subscriptions.length,
                  icon: <Layers className="h-3.5 w-3.5" aria-hidden="true" />,
                },
                {
                  id: "schemas",
                  label: "Fact Schemas",
                  count: schemas.length,
                  icon: (
                    <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
                  ),
                },
                {
                  id: "keys",
                  label: "Signing Keys",
                  count: keys.length,
                  icon: <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />,
                },
              ]}
            />
          }
          right={
            <div className="flex flex-wrap items-center gap-2 py-1.5">
              {primaryAction && (
                <button
                  type="button"
                  onClick={primaryAction.onClick}
                  disabled={busyAction !== null}
                  className={BTN_PRIMARY}
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{primaryAction.label}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void loadAll()}
                disabled={loading || busyAction !== null}
                className={BTN_SECONDARY}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            </div>
          }
        />
      </div>

      {/* Dismissible status banner */}
      {actionSuccess && (
        <div
          role="status"
          aria-live="polite"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] px-3.5 py-2 text-xs font-medium text-[var(--wb-pass-ink)]"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{actionSuccess}</span>
          </span>
          <button
            type="button"
            onClick={() => setActionSuccess(null)}
            className="text-[11px] font-semibold underline hover:opacity-80"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: Packs & Installer */}
      {activeTab === "packs" && (
        <div role="tabpanel" aria-label="Packs & Installer">
          <PacksCatalogTab
            loading={loading}
            busyAction={busyAction}
            canManagePacks={canManagePacks}
            canVerifyFixtures={canVerifyFixtures}
            packs={packs}
            catalog={catalog}
            schemas={schemas}
            keys={keys}
            sectionErrorPacks={sectionErrors.packs}
            sectionErrorCatalog={sectionErrors.catalog}
            selectedPackId={selectedPackId}
            selectedPackDetail={effectiveSelectedPack}
            packDetailLoading={packDetailLoading}
            statusChoice={statusChoice}
            confirmRevokePack={confirmRevokePack}
            fixturesInput={fixturesInput}
            fixtureReport={fixtureReport}
            installResult={installResult}
            registerPackOpen={registerPackOpen}
            packForm={packForm}
            prefillNotice={prefillNotice}
            onSelectPack={handleSelectPackRow}
            onOpenRegisterDrawer={() => setRegisterPackOpen(true)}
            onCloseRegisterDrawer={() => setRegisterPackOpen(false)}
            onPrefillSchemaFromCatalog={handlePrefillSchemaFromCatalog}
            onPrefillManifestAndFixtures={handlePrefillManifestAndFixtures}
            onManifestFileUpload={handleManifestFileUpload}
            onFixturesFileUpload={handleFixturesFileUpload}
            onPackFormChange={setPackForm}
            onClearPrefillNotice={() => setPrefillNotice(null)}
            onRegisterPack={handleRegisterPack}
            onStatusChoiceChange={(nextStatus) => {
              setStatusChoice(nextStatus);
              setConfirmRevokePack(false);
            }}
            onCancelRevokePack={() => setConfirmRevokePack(false)}
            onUpdatePackStatus={handleUpdatePackStatus}
            onFixturesInputChange={setFixturesInput}
            onClearFixtures={() => {
              setFixturesInput("");
              setFixtureReport(null);
            }}
            onVerifyFixtures={handleVerifyFixtures}
            onInstallPack={handleInstallPack}
            onOpenRulesQueue={onOpenRulesQueue}
          />
        </div>
      )}

      {/* TAB 2: Subscriptions */}
      {activeTab === "subscriptions" && (
        <div role="tabpanel" aria-label="Subscriptions">
          <SubscriptionsTab
            loading={loading}
            busyAction={busyAction}
            canManageSubscriptions={canManageSubscriptions}
            packs={packs}
            subscriptions={subscriptions}
            sectionError={sectionErrors.subscriptions}
            drawerOpen={addSubOpen}
            newSubPackRowId={newSubPackRowId}
            newSubEnabled={newSubEnabled}
            confirmDeleteSubId={confirmDeleteSubId}
            onOpenDrawer={() => setAddSubOpen(true)}
            onCloseDrawer={() => setAddSubOpen(false)}
            onNewSubPackRowIdChange={setNewSubPackRowId}
            onNewSubEnabledChange={setNewSubEnabled}
            onAddSubscription={handleAddSubscription}
            onToggleSubscription={handleToggleSubscription}
            onRequestDeleteSub={setConfirmDeleteSubId}
            onDeleteSubscription={handleDeleteSubscription}
          />
        </div>
      )}

      {/* TAB 3: Fact Schemas */}
      {activeTab === "schemas" && (
        <div role="tabpanel" aria-label="Fact Schemas">
          <SchemasTab
            loading={loading}
            busyAction={busyAction}
            canManagePacks={canManagePacks}
            schemas={schemas}
            sectionError={sectionErrors.schemas}
            selectedSchemaId={selectedSchemaId}
            selectedSchemaDetail={selectedSchemaDetail}
            schemaDetailLoading={schemaDetailLoading}
            drawerOpen={registerSchemaOpen}
            schemaForm={schemaForm}
            onSelectSchema={setSelectedSchemaId}
            onOpenDrawer={() => setRegisterSchemaOpen(true)}
            onCloseDrawer={() => setRegisterSchemaOpen(false)}
            onSchemaFormChange={setSchemaForm}
            onSchemaFileUpload={handleSchemaFileUpload}
            onRegisterSchema={handleRegisterSchema}
          />
        </div>
      )}

      {/* TAB 4: Signing Keys */}
      {activeTab === "keys" && (
        <div role="tabpanel" aria-label="Signing Keys">
          <SigningKeysTab
            loading={loading}
            busyAction={busyAction}
            canManagePacks={canManagePacks}
            keys={keys}
            sectionError={sectionErrors.keys}
            confirmRevokeKeyId={confirmRevokeKeyId}
            drawerOpen={registerKeyOpen}
            keyForm={keyForm}
            onOpenDrawer={() => setRegisterKeyOpen(true)}
            onCloseDrawer={() => setRegisterKeyOpen(false)}
            onKeyFormChange={setKeyForm}
            onRegisterKey={handleRegisterKey}
            onRequestRevokeKey={setConfirmRevokeKeyId}
            onRevokeKey={handleRevokeKey}
          />
        </div>
      )}
    </div>
  );
}
