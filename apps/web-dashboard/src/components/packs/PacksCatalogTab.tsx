import type { ChangeEvent, FormEvent } from "react";
import {
  FileCode2,
  FileJson,
  Lock,
  Package,
  Play,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from "lucide-react";
import type {
  CatalogPackTemplate,
  FactSchemaRecord,
  FixtureVerificationReport,
  JurisdictionPackRecord,
  PackInstallResult,
  PackSigningKeyRecord,
} from "../../lib/api";
import {
  BTN_ACCENT_SOFT,
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SUBTLE,
  CodeEditorField,
  FieldGroup,
  INPUT_CLS,
  KeyValueList,
  SELECT_CLS,
  SectionEmpty,
  SlideOverDrawer,
  SplitPaneLayout,
  StatTile,
  TEXTAREA_CLS,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  WorkbenchPane,
} from "../ui";
import {
  DAY_COUNT_OPTIONS,
  INITIAL_PACK_FORM,
  MATH_KERNEL_OPTIONS,
  PACK_STATUS_OPTIONS,
  getJsonEditorStatus,
  prettyJson,
  shortHash,
  type PackFormState,
} from "./packHelpers";

export interface PacksCatalogTabProps {
  loading: boolean;
  busyAction: string | null;
  canManagePacks: boolean;
  canVerifyFixtures: boolean;
  packs: JurisdictionPackRecord[];
  catalog: CatalogPackTemplate[];
  schemas: FactSchemaRecord[];
  keys: PackSigningKeyRecord[];
  sectionErrorPacks?: string;
  sectionErrorCatalog?: string;
  selectedPackId: string | null;
  selectedPackDetail: JurisdictionPackRecord | null;
  packDetailLoading: boolean;
  statusChoice: string;
  confirmRevokePack: boolean;
  fixturesInput: string;
  fixtureReport: FixtureVerificationReport | null;
  installResult: PackInstallResult | null;
  registerPackOpen: boolean;
  packForm: PackFormState;
  prefillNotice: string | null;
  onSelectPack: (packRowId: string) => void;
  onOpenRegisterDrawer: () => void;
  onCloseRegisterDrawer: () => void;
  onPrefillSchemaFromCatalog: (tpl: CatalogPackTemplate) => void;
  onPrefillManifestAndFixtures: (tpl: CatalogPackTemplate) => void;
  onManifestFileUpload: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
  onFixturesFileUpload: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
  onPackFormChange: (updater: (prev: PackFormState) => PackFormState) => void;
  onClearPrefillNotice: () => void;
  onRegisterPack: (e: FormEvent) => Promise<void>;
  onStatusChoiceChange: (nextStatus: string) => void;
  onCancelRevokePack: () => void;
  onUpdatePackStatus: () => Promise<void>;
  onFixturesInputChange: (val: string) => void;
  onClearFixtures: () => void;
  onVerifyFixtures: () => Promise<void>;
  onInstallPack: () => Promise<void>;
  onOpenRulesQueue?: () => void;
}

export function PacksCatalogTab({
  loading,
  busyAction,
  canManagePacks,
  canVerifyFixtures,
  packs,
  catalog,
  schemas,
  keys,
  sectionErrorPacks,
  sectionErrorCatalog,
  selectedPackId,
  selectedPackDetail,
  packDetailLoading,
  statusChoice,
  confirmRevokePack,
  fixturesInput,
  fixtureReport,
  installResult,
  registerPackOpen,
  packForm,
  prefillNotice,
  onSelectPack,
  onOpenRegisterDrawer,
  onCloseRegisterDrawer,
  onPrefillSchemaFromCatalog,
  onPrefillManifestAndFixtures,
  onManifestFileUpload,
  onFixturesFileUpload,
  onPackFormChange,
  onClearPrefillNotice,
  onRegisterPack,
  onStatusChoiceChange,
  onCancelRevokePack,
  onUpdatePackStatus,
  onFixturesInputChange,
  onClearFixtures,
  onVerifyFixtures,
  onInstallPack,
  onOpenRulesQueue,
}: PacksCatalogTabProps) {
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

  const fixturesStatus = getJsonEditorStatus(fixturesInput, {
    allowBlank: true,
    blankLabel: "Embedded manifest fixtures",
  });
  const manifestStatus = getJsonEditorStatus(packForm.manifestJcsJson, {
    requireObject: true,
  });

  const selectedJurisdiction = selectedPackDetail
    ? [
        selectedPackDetail.countryCode,
        selectedPackDetail.subdivisionCode,
        selectedPackDetail.regulatorCode,
      ]
        .filter(Boolean)
        .join(" / ")
    : "";

  const hasUnregisteredSigningKey =
    Boolean(packForm.signingKeyId) &&
    !keys.some((k) => k.keyId === packForm.signingKeyId);

  return (
    <>
      <SplitPaneLayout
        ratio="6/6"
        left={
          <>
            {/* Registered Signed Packs Table */}
            <WorkbenchPane
              title="Registered Signed Packs"
              subtitle="Click any pack row to inspect manifest metadata, verify fixtures, or stage rules"
              count={packs.length}
              icon={<ShieldCheck className="h-4 w-4" aria-hidden="true" />}
              bodyClassName="space-y-3 p-3.5"
            >
              {sectionErrorPacks && (
                <div
                  role="alert"
                  className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-fail-ink)]"
                >
                  Packs unavailable: {sectionErrorPacks}
                </div>
              )}

              {loading && packs.length === 0 ? (
                <TableSkeleton rows={4} />
              ) : packs.length === 0 ? (
                <SectionEmpty
                  message="No signed jurisdiction packs registered yet. Register a signing key, Fact Schema, and Ed25519-signed manifest."
                  actionLabel={canManagePacks ? "Register Signed Pack" : undefined}
                  onAction={canManagePacks ? onOpenRegisterDrawer : undefined}
                />
              ) : (
                <div className="ft-table-wrap scroll-thin">
                  <table className="ft-table min-w-[560px]">
                    <thead>
                      <tr>
                        <th>Pack / Version</th>
                        <th>Scope</th>
                        <th>Jurisdiction</th>
                        <th className="text-right">Rules</th>
                        <th>Status</th>
                        <th>Signing Key</th>
                      </tr>
                    </thead>
                    <tbody>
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
                            onClick={() => onSelectPack(pack.packRowId)}
                            className={`cursor-pointer transition ${
                              isSelected ? "bg-[var(--wb-accent-soft)]" : ""
                            }`}
                          >
                            <td>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectPack(pack.packRowId);
                                }}
                                className="text-left focus:underline focus:outline-none"
                              >
                                <span className="block font-mono font-semibold text-[var(--wb-ink)]">
                                  {pack.packId}
                                </span>
                                <span className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                                  v{pack.packVersion}
                                </span>
                              </button>
                            </td>
                            <td className="font-mono text-[11px] font-medium text-[var(--wb-ink-2)]">
                              {pack.scope}
                            </td>
                            <td className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                              {jurisdiction}
                            </td>
                            <td className="text-right font-mono font-semibold text-[var(--wb-ink)]">
                              {pack.rulesCount}
                            </td>
                            <td>
                              <VerdictPill status={pack.packStatus} />
                            </td>
                            <td className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                              {pack.signingKeyId}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </WorkbenchPane>

            {/* Bundled Catalog Templates */}
            <WorkbenchPane
              title="Bundled Catalog Templates"
              subtitle={
                catalog.length > 0
                  ? `${indiaCatalogCount} India commercial · ${globalAlphaCount} global alpha — read-only templates for pre-filling`
                  : "Read-only catalog templates bundled under rule-packs/catalog"
              }
              count={catalog.length}
              icon={<Package className="h-4 w-4" aria-hidden="true" />}
              bodyClassName="space-y-3 p-3.5"
            >
              {sectionErrorCatalog && (
                <div
                  role="alert"
                  className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-fail-ink)]"
                >
                  Catalog unavailable: {sectionErrorCatalog}
                </div>
              )}

              {loading && catalog.length === 0 ? (
                <TableSkeleton rows={3} />
              ) : catalog.length === 0 ? (
                <SectionEmpty message="No bundled catalog templates were returned by /api/v1/packs/catalog." />
              ) : (
                <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-2">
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
                        className="ft-well flex flex-col justify-between gap-2.5 p-3"
                      >
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <h3 className="truncate font-mono text-xs font-semibold text-[var(--wb-ink)]">
                                {tpl.packId}
                              </h3>
                              <p className="mt-0.5 font-mono text-[11px] text-[var(--wb-ink-2)]">
                                v{tpl.packVersion ?? "—"} · {jurisdiction || "—"}
                              </p>
                            </div>
                            <VerdictPill
                              status={tpl.legalReviewStatus ?? "DRAFT"}
                            />
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-[var(--wb-ink-2)]">
                            <span>
                              Rules:{" "}
                              <strong className="text-[var(--wb-ink)]">
                                {tpl.rulesCount}
                              </strong>
                            </span>
                            <span>
                              Fixtures:{" "}
                              <strong className="text-[var(--wb-ink)]">
                                {tpl.fixturesCount}
                              </strong>
                            </span>
                            <span
                              className="truncate"
                              title={tpl.factSchemaSha256 ?? ""}
                            >
                              SHA: {shortHash(tpl.factSchemaSha256, 10)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <button
                            type="button"
                            onClick={() => onPrefillSchemaFromCatalog(tpl)}
                            disabled={!tpl.schemaJson}
                            title={
                              tpl.schemaJson
                                ? "Switch to Fact Schemas tab and open Schema drawer pre-filled"
                                : "No bundled schema JSON available for this template"
                            }
                            className={BTN_SECONDARY}
                          >
                            <FileCode2
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>Pre-fill Schema</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onPrefillManifestAndFixtures(tpl)}
                            className={BTN_ACCENT_SOFT}
                          >
                            <FileJson
                              className="h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span>Pre-fill Pack &amp; Fixtures</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </WorkbenchPane>
          </>
        }
        right={
          <div className="lg:sticky lg:top-4">
            <WorkbenchPane
              title="Pack Inspector & Installer"
              subtitle="Re-verify Ed25519 signature & golden fixtures before staging rules"
              icon={<ShieldAlert className="h-4 w-4" aria-hidden="true" />}
              actions={
                selectedPackDetail ? (
                  <VerdictPill status={selectedPackDetail.packStatus} />
                ) : undefined
              }
              bodyClassName="space-y-4 p-4"
            >
              {!selectedPackDetail ? (
                <SectionEmpty message="Select a registered jurisdiction pack from the left table to inspect its manifest, verify fixtures, or stage rules." />
              ) : (
                <>
                  {/* Identity strip */}
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--wb-border-subtle)] pb-2.5">
                    <div className="min-w-0">
                      <h3 className="truncate font-mono text-sm font-semibold text-[var(--wb-ink)]">
                        {selectedPackDetail.packId}
                      </h3>
                      <p className="mt-0.5 font-mono text-[11px] text-[var(--wb-ink-2)]">
                        v{selectedPackDetail.packVersion} · {selectedPackDetail.scope} ·{" "}
                        {selectedJurisdiction}
                      </p>
                    </div>
                    {packDetailLoading && (
                      <span className="font-mono text-[11px] text-[var(--wb-ink-3)]">
                        Refreshing…
                      </span>
                    )}
                  </div>

                  {/* Metadata KeyValueList */}
                  <div className="ft-well p-3">
                    <KeyValueList
                      items={[
                        {
                          label: "Pack ID",
                          value: selectedPackDetail.packId,
                          mono: true,
                        },
                        {
                          label: "Pack Version",
                          value: `v${selectedPackDetail.packVersion}`,
                          mono: true,
                        },
                        {
                          label: "Jurisdiction",
                          value: selectedJurisdiction,
                          mono: true,
                        },
                        {
                          label: "Math Kernel",
                          value: selectedPackDetail.mathKernelId,
                          mono: true,
                        },
                        {
                          label: "Day Count",
                          value: selectedPackDetail.dayCountConvention,
                          mono: true,
                        },
                        {
                          label: "Effective Date",
                          value: selectedPackDetail.effectiveDate ?? "—",
                          mono: true,
                        },
                        {
                          label: "Signing Key",
                          value: selectedPackDetail.signingKeyId,
                          mono: true,
                        },
                        {
                          label: "Manifest SHA-256",
                          value: (
                            <span
                              className="break-all"
                              title={selectedPackDetail.manifestSha256}
                            >
                              {selectedPackDetail.manifestSha256}
                            </span>
                          ),
                          mono: true,
                        },
                        {
                          label: "Fact Schema ID",
                          value: (
                            <span className="break-all">
                              {selectedPackDetail.factSchemaId}
                            </span>
                          ),
                          mono: true,
                        },
                      ]}
                    />
                  </div>

                  {/* Expandable Manifest JCS JSON */}
                  <TraceDisclosure
                    label="Manifest JCS JSON"
                    badge={`${selectedPackDetail.rulesCount} rules`}
                  >
                    <pre className="scroll-thin max-h-60 overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3 font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                      {prettyJson(selectedPackDetail.manifestJcsJson)}
                    </pre>
                  </TraceDisclosure>

                  {/* Compact Pack Status Control */}
                  <div className="ft-well space-y-2 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--wb-ink)]">
                        Pack Status Control
                      </span>
                      <span className="font-mono text-[10px] uppercase text-[var(--wb-ink-3)]">
                        {selectedPackDetail.scope}
                      </span>
                    </div>
                    {!canManagePacks ? (
                      <p className="text-[11px] text-[var(--wb-ink-2)]">
                        Requires{" "}
                        <code className="font-mono text-[var(--wb-ink)]">
                          COMPLIANCE_OFFICER
                        </code>{" "}
                        or{" "}
                        <code className="font-mono text-[var(--wb-ink)]">
                          ADMIN
                        </code>
                        .
                      </p>
                    ) : selectedPackDetail.scope !== "TENANT" ? (
                      <p className="text-[11px] text-[var(--wb-ink-2)]">
                        GLOBAL-scoped packs are immutable from tenant workspaces.
                      </p>
                    ) : selectedPackDetail.packStatus === "REVOKED" ? (
                      <p className="text-[11px] font-medium text-[var(--wb-fail-ink)]">
                        This pack is permanently revoked and cannot be reactivated.
                      </p>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Pack status"
                          value={statusChoice}
                          onChange={(e) => onStatusChoiceChange(e.target.value)}
                          className={`${SELECT_CLS} h-8 w-auto min-w-[148px] py-1 font-mono text-xs`}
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
                          onClick={() => void onUpdatePackStatus()}
                          className={
                            confirmRevokePack ? BTN_DANGER : BTN_SECONDARY
                          }
                        >
                          {confirmRevokePack
                            ? "Confirm Permanent Revoke"
                            : "Update Status"}
                        </button>
                        {confirmRevokePack && (
                          <button
                            type="button"
                            onClick={onCancelRevokePack}
                            className={BTN_SUBTLE}
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Golden Fixtures Verifier */}
                  <div className="space-y-3 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3">
                    <CodeEditorField
                      id="pack-golden-fixtures"
                      label="Golden Fixtures Verifier"
                      language="JSON"
                      value={fixturesInput}
                      onChange={onFixturesInputChange}
                      rows={6}
                      statusText={fixturesStatus.statusText}
                      statusTone={fixturesStatus.statusTone}
                      placeholder='Leave blank to use embedded manifest fixtures, or paste JSON array / {"fixtures": [...]}'
                      hint='Upload or paste [...] or {"fixtures": [...]}, or leave empty to run embedded manifest fixtures.'
                      actions={
                        <>
                          <label className={BTN_SECONDARY}>
                            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Upload .fixtures.json</span>
                            <input
                              type="file"
                              accept=".json,application/json"
                              onChange={(e) => void onFixturesFileUpload(e)}
                              className="sr-only"
                            />
                          </label>
                          {fixturesInput && (
                            <button
                              type="button"
                              onClick={onClearFixtures}
                              className={BTN_SUBTLE}
                            >
                              Clear
                            </button>
                          )}
                        </>
                      }
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!canVerifyFixtures || busyAction !== null}
                        onClick={() => void onVerifyFixtures()}
                        className={BTN_SECONDARY}
                      >
                        <Play className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {busyAction === "verify-fixtures"
                            ? "Verifying…"
                            : "Verify Golden Fixtures"}
                        </span>
                      </button>
                      {!canVerifyFixtures && (
                        <span className="text-[11px] text-[var(--wb-ink-2)]">
                          Requires COMPLIANCE_OFFICER, APPROVER, AUDITOR, or ADMIN.
                        </span>
                      )}
                    </div>

                    {fixtureReport && (
                      <div className="space-y-2.5 pt-1">
                        <div className="grid grid-cols-3 gap-2">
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
                          <div className="space-y-1.5">
                            <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--wb-fail-ink)]">
                              Failure Diagnostics ({fixtureReport.failures.length})
                            </p>
                            <ul className="space-y-1.5">
                              {fixtureReport.failures.map((f, idx) => (
                                <li
                                  key={`${f.fixtureId}-${f.targetRuleId}-${idx}`}
                                  className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] p-2.5 text-xs"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-mono font-semibold text-[var(--wb-fail-ink)]">
                                      {f.fixtureId} · {f.targetRuleId}
                                    </span>
                                    <span className="flex items-center gap-1.5 text-[10px] text-[var(--wb-ink-2)]">
                                      <span>exp</span>
                                      <VerdictPill status={f.expectedVerdict} />
                                      <span>got</span>
                                      <VerdictPill status={f.actualVerdict} />
                                    </span>
                                  </div>
                                  <p className="mt-1 text-[11px] text-[var(--wb-fail-ink)]">
                                    {f.detail}
                                  </p>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : fixtureReport.totalFixtures > 0 ? (
                          <p className="rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-pass-ink)]">
                            100% golden fixtures passed. Safe to run fail-closed install.
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>

                  {/* Safe Pack Installer */}
                  <div className="space-y-3 rounded-md border border-[var(--wb-accent)]/40 bg-[var(--wb-accent-soft)] p-3.5">
                    <div className="space-y-1">
                      <h4 className="text-xs font-semibold text-[var(--wb-ink)]">
                        Safe Pack Installer
                      </h4>
                      <p className="text-xs leading-relaxed text-[var(--wb-ink-2)]">
                        Fail-closed install re-verifies Ed25519 signature + 100%
                        golden fixtures, and ALWAYS stages rules as{" "}
                        <code className="font-mono font-semibold text-[var(--wb-ink)]">
                          REVIEW_PENDING
                        </code>{" "}
                        (never auto-activating).
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={
                          !canManagePacks ||
                          busyAction !== null ||
                          selectedPackDetail.packStatus !== "VERIFIED"
                        }
                        onClick={() => void onInstallPack()}
                        className={BTN_PRIMARY}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {busyAction === "install-pack"
                            ? "Installing…"
                            : "Install Pack (Stage REVIEW_PENDING)"}
                        </span>
                      </button>
                      {!canManagePacks && (
                        <span className="text-[11px] text-[var(--wb-ink-2)]">
                          Requires COMPLIANCE_OFFICER or ADMIN.
                        </span>
                      )}
                    </div>

                    {installResult && (
                      <div className="space-y-2.5 rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] p-3 text-xs text-[var(--wb-pass-ink)]">
                        <p className="font-semibold">
                          Installed {installResult.packId} v
                          {installResult.packVersion} —{" "}
                          {installResult.stagedRuleIds.length} rule(s) staged as{" "}
                          <span className="font-mono">REVIEW_PENDING</span> (
                          {installResult.fixtureReport.passedFixtures}/
                          {installResult.fixtureReport.totalFixtures} fixtures
                          passed).
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {installResult.stagedRuleIds.map((rid) => (
                            <span
                              key={rid}
                              className="rounded border border-[var(--wb-pass-border)] bg-[var(--wb-surface)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--wb-pass-ink)]"
                            >
                              {rid}
                            </span>
                          ))}
                        </div>
                        {onOpenRulesQueue && (
                          <button
                            type="button"
                            onClick={onOpenRulesQueue}
                            className={BTN_ACCENT_SOFT}
                          >
                            Review Staged Rules
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </WorkbenchPane>
          </div>
        }
      />

      {/* Register Signed Pack SlideOverDrawer */}
      <SlideOverDrawer
        open={registerPackOpen}
        onClose={onCloseRegisterDrawer}
        title="Register Signed Pack"
        subtitle="Ed25519 signature over canonical RFC 8785 JCS manifest JSON and matching Fact Schema"
        widthClass="max-w-[640px]"
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                onPackFormChange(() => INITIAL_PACK_FORM);
                onClearPrefillNotice();
              }}
              className={BTN_SUBTLE}
            >
              Reset
            </button>
            <button
              type="button"
              onClick={onCloseRegisterDrawer}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="register-pack-form"
              disabled={!canManagePacks || busyAction !== null}
              className={BTN_PRIMARY}
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {busyAction === "register-pack"
                  ? "Verifying & Registering…"
                  : "Register Signed Pack"}
              </span>
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {!canManagePacks && (
            <div className="flex items-center gap-2 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-3 py-2 text-xs text-[var(--wb-warn-ink)]">
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Read-only access. Registering signed packs requires{" "}
                <strong className="font-mono">COMPLIANCE_OFFICER</strong> or{" "}
                <strong className="font-mono">ADMIN</strong>.
              </span>
            </div>
          )}

          {prefillNotice && (
            <div className="rounded-md border border-[var(--wb-accent)]/40 bg-[var(--wb-accent-soft)] px-3 py-2 text-xs text-[var(--wb-ink)]">
              {prefillNotice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-[var(--wb-border)] bg-[var(--wb-bg)] px-3 py-2">
            <span className="text-xs text-[var(--wb-ink-2)]">
              Upload a{" "}
              <code className="font-mono text-[var(--wb-ink)]">
                .manifest.json
              </code>{" "}
              file to auto-fill metadata
            </span>
            <label className={BTN_SECONDARY}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Choose Manifest</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => void onManifestFileUpload(e)}
                disabled={!canManagePacks}
                className="sr-only"
              />
            </label>
          </div>

          <form
            id="register-pack-form"
            onSubmit={(e) => void onRegisterPack(e)}
            className="space-y-4"
          >
            <fieldset
              disabled={!canManagePacks}
              className="space-y-4 disabled:opacity-65"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FieldGroup label="Pack ID" htmlFor="pack-id">
                  <input
                    id="pack-id"
                    required
                    value={packForm.packId}
                    onChange={(e) =>
                      onPackFormChange((p) => ({
                        ...p,
                        packId: e.target.value,
                      }))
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
                      onPackFormChange((p) => ({
                        ...p,
                        packVersion: e.target.value,
                      }))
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
                      onPackFormChange((p) => ({
                        ...p,
                        countryCode: e.target.value,
                      }))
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
                      onPackFormChange((p) => ({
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
                      onPackFormChange((p) => ({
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
                      onPackFormChange((p) => ({
                        ...p,
                        currencyCode: e.target.value,
                      }))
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
                      onPackFormChange((p) => ({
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
                      onPackFormChange((p) => ({
                        ...p,
                        mathKernelId: e.target.value,
                      }))
                    }
                    className={`${SELECT_CLS} font-mono`}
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
                      onPackFormChange((p) => ({
                        ...p,
                        dayCountConvention: e.target.value,
                      }))
                    }
                    className={`${SELECT_CLS} font-mono`}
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
                      onPackFormChange((p) => ({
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
                      onPackFormChange((p) => ({
                        ...p,
                        factSchemaId: e.target.value,
                      }))
                    }
                    className={SELECT_CLS}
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
                <FieldGroup
                  label="Signing Key ID"
                  htmlFor="pack-signing-key"
                  hint={
                    hasUnregisteredSigningKey
                      ? "Pre-filled key is not yet registered under Signing Keys."
                      : undefined
                  }
                >
                  <select
                    id="pack-signing-key"
                    required
                    value={packForm.signingKeyId}
                    onChange={(e) =>
                      onPackFormChange((p) => ({
                        ...p,
                        signingKeyId: e.target.value,
                      }))
                    }
                    className={`${SELECT_CLS} font-mono`}
                  >
                    <option value="">Select Ed25519 key…</option>
                    {hasUnregisteredSigningKey && (
                      <option value={packForm.signingKeyId}>
                        {packForm.signingKeyId} (unregistered)
                      </option>
                    )}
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
                      onPackFormChange((p) => ({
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
                  hint="64-char hex digest of the canonical RFC 8785 JCS manifest."
                >
                  <input
                    id="pack-sha256"
                    required
                    value={packForm.manifestSha256}
                    onChange={(e) =>
                      onPackFormChange((p) => ({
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
                    onPackFormChange((p) => ({
                      ...p,
                      signatureBase64: e.target.value,
                    }))
                  }
                  placeholder="Base64-encoded detached Ed25519 signature"
                  className={`${TEXTAREA_CLS} font-mono text-xs`}
                />
              </FieldGroup>

              <CodeEditorField
                id="pack-manifest-json"
                label="Manifest JCS JSON"
                language="JSON"
                rows={8}
                value={packForm.manifestJcsJson}
                onChange={(val) =>
                  onPackFormChange((p) => ({ ...p, manifestJcsJson: val }))
                }
                statusText={manifestStatus.statusText}
                statusTone={manifestStatus.statusTone}
                placeholder='{"pack_id": "...", "rules": [...]}'
              />
            </fieldset>
          </form>
        </div>
      </SlideOverDrawer>
    </>
  );
}
