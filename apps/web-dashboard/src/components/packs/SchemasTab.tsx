import type { ChangeEvent, FormEvent } from "react";
import { FileCode2, FileJson, Lock, Upload } from "lucide-react";
import type { FactSchemaRecord } from "../../lib/api";
import {
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SUBTLE,
  CodeEditorField,
  FieldGroup,
  INPUT_CLS,
  KeyValueList,
  SectionEmpty,
  SlideOverDrawer,
  SplitPaneLayout,
  TableSkeleton,
  WorkbenchPane,
} from "../ui";
import {
  INITIAL_SCHEMA_FORM,
  getJsonEditorStatus,
  prettyJson,
  shortHash,
  type SchemaFormState,
} from "./packHelpers";

export interface SchemasTabProps {
  loading: boolean;
  busyAction: string | null;
  canManagePacks: boolean;
  schemas: FactSchemaRecord[];
  sectionError?: string;
  selectedSchemaId: string | null;
  selectedSchemaDetail: FactSchemaRecord | null;
  schemaDetailLoading: boolean;
  drawerOpen: boolean;
  schemaForm: SchemaFormState;
  onSelectSchema: (schemaId: string) => void;
  onOpenDrawer: () => void;
  onCloseDrawer: () => void;
  onSchemaFormChange: (updater: (prev: SchemaFormState) => SchemaFormState) => void;
  onSchemaFileUpload: (e: ChangeEvent<HTMLInputElement>) => Promise<void>;
  onRegisterSchema: (e: FormEvent) => Promise<void>;
}

export function SchemasTab({
  loading,
  busyAction,
  canManagePacks,
  schemas,
  sectionError,
  selectedSchemaId,
  selectedSchemaDetail,
  schemaDetailLoading,
  drawerOpen,
  schemaForm,
  onSelectSchema,
  onOpenDrawer,
  onCloseDrawer,
  onSchemaFormChange,
  onSchemaFileUpload,
  onRegisterSchema,
}: SchemasTabProps) {
  const jsonStatus = getJsonEditorStatus(schemaForm.jsonSchema, {
    requireObject: true,
  });

  return (
    <>
      <SplitPaneLayout
        ratio="6/6"
        left={
          <WorkbenchPane
            title="Draft 2020-12 Fact Schemas"
            subtitle="Click any schema row to inspect its canonical record and JSON Schema"
            count={schemas.length}
            icon={<FileCode2 className="h-4 w-4" aria-hidden="true" />}
            bodyClassName="space-y-3 p-3.5"
          >
            {sectionError && (
              <div
                role="alert"
                className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-fail-ink)]"
              >
                Schemas unavailable: {sectionError}
              </div>
            )}

            {loading && schemas.length === 0 ? (
              <TableSkeleton rows={3} />
            ) : schemas.length === 0 ? (
              <SectionEmpty
                message="No Fact Schemas registered yet. Pre-fill one from Bundled Catalog Templates or upload a .schema.json file."
                actionLabel={canManagePacks ? "Register Fact Schema" : undefined}
                onAction={canManagePacks ? onOpenDrawer : undefined}
              />
            ) : (
              <div className="ft-table-wrap scroll-thin">
                <table className="ft-table min-w-[560px]">
                  <thead>
                    <tr>
                      <th>Schema Key</th>
                      <th>Version</th>
                      <th>Scope</th>
                      <th>Currency</th>
                      <th>Locale</th>
                      <th>SHA-256</th>
                    </tr>
                  </thead>
                  <tbody>
                    {schemas.map((s) => {
                      const selected = s.factSchemaId === selectedSchemaId;
                      return (
                        <tr
                          key={s.factSchemaId}
                          onClick={() => onSelectSchema(s.factSchemaId)}
                          className={`cursor-pointer transition ${
                            selected ? "bg-[var(--wb-accent-soft)]" : ""
                          }`}
                        >
                          <td>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectSchema(s.factSchemaId);
                              }}
                              className="font-mono font-semibold text-[var(--wb-ink)] focus:underline focus:outline-none"
                            >
                              {s.schemaKey}
                            </button>
                          </td>
                          <td className="font-mono text-[var(--wb-ink-2)]">
                            v{s.schemaVersion}
                          </td>
                          <td className="font-mono text-[11px] font-medium text-[var(--wb-ink-2)]">
                            {s.scope}
                          </td>
                          <td className="font-mono text-[var(--wb-ink-2)]">
                            {s.currencyCode}
                          </td>
                          <td className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                            {s.localeProfile}
                          </td>
                          <td
                            className="font-mono text-[11px] text-[var(--wb-ink-2)]"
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
          </WorkbenchPane>
        }
        right={
          <div className="lg:sticky lg:top-4">
            <WorkbenchPane
              title="Schema Inspector"
              subtitle="Canonical Draft 2020-12 schema fetched from /api/v1/packs/schemas/{schemaId}"
              icon={<FileJson className="h-4 w-4" aria-hidden="true" />}
              actions={
                schemaDetailLoading ? (
                  <span className="font-mono text-[11px] text-[var(--wb-ink-3)]">
                    Refreshing…
                  </span>
                ) : undefined
              }
              bodyClassName="space-y-3 p-4"
            >
              {!selectedSchemaDetail ? (
                <SectionEmpty message="Select a Fact Schema row from the left table to inspect its Draft 2020-12 definition." />
              ) : (
                <>
                  <div className="ft-well p-3">
                    <KeyValueList
                      items={[
                        {
                          label: "Schema Key",
                          value: `${selectedSchemaDetail.schemaKey} v${selectedSchemaDetail.schemaVersion}`,
                          mono: true,
                        },
                        {
                          label: "Scope",
                          value: selectedSchemaDetail.scope,
                          mono: true,
                        },
                        {
                          label: "Currency / Locale",
                          value: `${selectedSchemaDetail.currencyCode} · ${selectedSchemaDetail.localeProfile}`,
                          mono: true,
                        },
                        {
                          label: "SHA-256",
                          value: (
                            <span className="break-all">
                              {selectedSchemaDetail.schemaSha256}
                            </span>
                          ),
                          mono: true,
                        },
                        {
                          label: "Fact Schema ID",
                          value: (
                            <span className="break-all">
                              {selectedSchemaDetail.factSchemaId}
                            </span>
                          ),
                          mono: true,
                        },
                      ]}
                    />
                  </div>

                  <pre className="scroll-thin max-h-[460px] overflow-auto rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3.5 font-mono text-[11px] leading-relaxed text-[var(--wb-ink)]">
                    {prettyJson(selectedSchemaDetail.jsonSchema)}
                  </pre>
                </>
              )}
            </WorkbenchPane>
          </div>
        }
      />

      {/* Register Fact Schema SlideOverDrawer */}
      <SlideOverDrawer
        open={drawerOpen}
        onClose={onCloseDrawer}
        title="Register Fact Schema"
        subtitle="Register a JSON Schema Draft 2020-12 definition for pack validation"
        widthClass="max-w-[580px]"
        footer={
          <>
            <button
              type="button"
              onClick={() => onSchemaFormChange(() => INITIAL_SCHEMA_FORM)}
              className={BTN_SUBTLE}
            >
              Reset
            </button>
            <button
              type="button"
              onClick={onCloseDrawer}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="register-schema-form"
              disabled={!canManagePacks || busyAction !== null}
              className={BTN_PRIMARY}
            >
              <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {busyAction === "register-schema"
                  ? "Registering…"
                  : "Register Fact Schema"}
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
                Read-only access. Registering schemas requires{" "}
                <strong className="font-mono">COMPLIANCE_OFFICER</strong> or{" "}
                <strong className="font-mono">ADMIN</strong>.
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed border-[var(--wb-border)] bg-[var(--wb-bg)] px-3 py-2">
            <span className="text-xs text-[var(--wb-ink-2)]">
              Upload a{" "}
              <code className="font-mono text-[var(--wb-ink)]">
                .schema.json
              </code>{" "}
              file
            </span>
            <label className={BTN_SECONDARY}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Choose Schema</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => void onSchemaFileUpload(e)}
                disabled={!canManagePacks}
                className="sr-only"
              />
            </label>
          </div>

          <form
            id="register-schema-form"
            onSubmit={(e) => void onRegisterSchema(e)}
            className="space-y-4"
          >
            <fieldset
              disabled={!canManagePacks}
              className="space-y-4 disabled:opacity-65"
            >
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FieldGroup label="Schema Key" htmlFor="schema-key">
                  <input
                    id="schema-key"
                    required
                    value={schemaForm.schemaKey}
                    onChange={(e) =>
                      onSchemaFormChange((p) => ({
                        ...p,
                        schemaKey: e.target.value,
                      }))
                    }
                    placeholder="in_rbi_dl_kfs_2025"
                    className={`${INPUT_CLS} font-mono`}
                  />
                </FieldGroup>
                <FieldGroup
                  label="Schema Version (semver)"
                  htmlFor="schema-version"
                >
                  <input
                    id="schema-version"
                    required
                    value={schemaForm.schemaVersion}
                    onChange={(e) =>
                      onSchemaFormChange((p) => ({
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
                      onSchemaFormChange((p) => ({
                        ...p,
                        localeProfile: e.target.value,
                      }))
                    }
                    placeholder="LOCALE-IN"
                    className={`${INPUT_CLS} font-mono`}
                  />
                </FieldGroup>
                <FieldGroup
                  label="Currency Code (ISO-3)"
                  htmlFor="schema-currency"
                >
                  <input
                    id="schema-currency"
                    required
                    maxLength={3}
                    value={schemaForm.currencyCode}
                    onChange={(e) =>
                      onSchemaFormChange((p) => ({
                        ...p,
                        currencyCode: e.target.value,
                      }))
                    }
                    placeholder="INR"
                    className={`${INPUT_CLS} font-mono uppercase`}
                  />
                </FieldGroup>
              </div>

              <CodeEditorField
                id="schema-json"
                label="JSON Schema (Draft 2020-12)"
                language="JSON"
                rows={10}
                value={schemaForm.jsonSchema}
                onChange={(val) =>
                  onSchemaFormChange((p) => ({ ...p, jsonSchema: val }))
                }
                statusText={jsonStatus.statusText}
                statusTone={jsonStatus.statusTone}
                placeholder='{"$schema": "https://json-schema.org/draft/2020-12/schema", "type": "object", ...}'
              />
            </fieldset>
          </form>
        </div>
      </SlideOverDrawer>
    </>
  );
}
