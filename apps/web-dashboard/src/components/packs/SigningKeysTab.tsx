import type { FormEvent } from "react";
import { KeyRound, Lock } from "lucide-react";
import type { PackSigningKeyRecord } from "../../lib/api";
import {
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SUBTLE,
  FieldGroup,
  INPUT_CLS,
  SectionEmpty,
  SlideOverDrawer,
  TEXTAREA_CLS,
  TableSkeleton,
  VerdictPill,
  WorkbenchPane,
} from "../ui";
import {
  INITIAL_KEY_FORM,
  formatTimestamp,
  shortHash,
  type KeyFormState,
} from "./packHelpers";

export interface SigningKeysTabProps {
  loading: boolean;
  busyAction: string | null;
  canManagePacks: boolean;
  keys: PackSigningKeyRecord[];
  sectionError?: string;
  confirmRevokeKeyId: string | null;
  drawerOpen: boolean;
  keyForm: KeyFormState;
  onOpenDrawer: () => void;
  onCloseDrawer: () => void;
  onKeyFormChange: (updater: (prev: KeyFormState) => KeyFormState) => void;
  onRegisterKey: (e: FormEvent) => Promise<void>;
  onRequestRevokeKey: (keyId: string | null) => void;
  onRevokeKey: (keyId: string) => Promise<void>;
}

export function SigningKeysTab({
  loading,
  busyAction,
  canManagePacks,
  keys,
  sectionError,
  confirmRevokeKeyId,
  drawerOpen,
  keyForm,
  onOpenDrawer,
  onCloseDrawer,
  onKeyFormChange,
  onRegisterKey,
  onRequestRevokeKey,
  onRevokeKey,
}: SigningKeysTabProps) {
  return (
    <>
      <WorkbenchPane
        title="Ed25519 Signing Keys"
        subtitle="Trusted public keys used to verify signed jurisdiction pack manifests"
        count={keys.length}
        icon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
        bodyClassName="space-y-3 p-3.5"
      >
        {sectionError && (
          <div
            role="alert"
            className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-fail-ink)]"
          >
            Signing keys unavailable: {sectionError}
          </div>
        )}

        {loading && keys.length === 0 ? (
          <TableSkeleton rows={3} />
        ) : keys.length === 0 ? (
          <SectionEmpty
            message="No Ed25519 signing keys are registered yet. Register a tenant public key to verify signed manifests."
            actionLabel={
              canManagePacks ? "Register Signing Key" : undefined
            }
            onAction={canManagePacks ? onOpenDrawer : undefined}
          />
        ) : (
          <div className="ft-table-wrap scroll-thin">
            <table className="ft-table min-w-[740px]">
              <thead>
                <tr>
                  <th>Key ID</th>
                  <th>Issuer</th>
                  <th>Scope</th>
                  <th>Status</th>
                  <th>Fingerprint</th>
                  <th>Validity Window</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {keys.map((k) => {
                  const canRevoke =
                    canManagePacks &&
                    k.scope === "TENANT" &&
                    k.status !== "REVOKED";
                  const confirming = confirmRevokeKeyId === k.keyId;
                  return (
                    <tr key={k.keyRowId}>
                      <td className="font-mono font-semibold text-[var(--wb-ink)]">
                        {k.keyId}
                      </td>
                      <td className="text-[var(--wb-ink-2)]">{k.issuer}</td>
                      <td className="font-mono text-[11px] font-medium text-[var(--wb-ink-2)]">
                        {k.scope}
                      </td>
                      <td>
                        <VerdictPill status={k.status} />
                      </td>
                      <td
                        className="font-mono text-[11px] text-[var(--wb-ink-2)]"
                        title={k.keyFingerprintSha256}
                      >
                        {shortHash(k.keyFingerprintSha256, 12)}
                      </td>
                      <td className="text-[11px] text-[var(--wb-ink-2)]">
                        <span className="block">
                          From: {formatTimestamp(k.validFrom)}
                        </span>
                        <span className="block">
                          Until: {formatTimestamp(k.validUntil)}
                        </span>
                        {k.revokedAt && (
                          <span className="block font-medium text-[var(--wb-fail-ink)]">
                            Revoked: {formatTimestamp(k.revokedAt)}
                          </span>
                        )}
                      </td>
                      <td className="text-right">
                        {canRevoke ? (
                          confirming ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() => void onRevokeKey(k.keyId)}
                                className={BTN_DANGER}
                              >
                                Confirm Revoke
                              </button>
                              <button
                                type="button"
                                onClick={() => onRequestRevokeKey(null)}
                                className={BTN_SUBTLE}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={busyAction !== null}
                              onClick={() => onRequestRevokeKey(k.keyId)}
                              className={BTN_SECONDARY}
                            >
                              Revoke
                            </button>
                          )
                        ) : (
                          <span className="font-mono text-[11px] text-[var(--wb-ink-3)]">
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
      </WorkbenchPane>

      {/* Register Ed25519 Signing Key SlideOverDrawer */}
      <SlideOverDrawer
        open={drawerOpen}
        onClose={onCloseDrawer}
        title="Register Ed25519 Signing Key"
        subtitle="Registers a tenant-scoped Ed25519 X.509/raw Base64 public key"
        widthClass="max-w-[500px]"
        footer={
          <>
            <button
              type="button"
              onClick={() => onKeyFormChange(() => INITIAL_KEY_FORM)}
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
              form="register-key-form"
              disabled={!canManagePacks || busyAction !== null}
              className={BTN_PRIMARY}
            >
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {busyAction === "register-key"
                  ? "Registering…"
                  : "Register Signing Key"}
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
                Read-only access. Registering keys requires{" "}
                <strong className="font-mono">COMPLIANCE_OFFICER</strong> or{" "}
                <strong className="font-mono">ADMIN</strong>.
              </span>
            </div>
          )}

          <form
            id="register-key-form"
            onSubmit={(e) => void onRegisterKey(e)}
            className="space-y-4"
          >
            <fieldset
              disabled={!canManagePacks}
              className="space-y-4 disabled:opacity-65"
            >
              <FieldGroup label="Key ID" htmlFor="key-id">
                <input
                  id="key-id"
                  required
                  value={keyForm.keyId}
                  onChange={(e) =>
                    onKeyFormChange((p) => ({ ...p, keyId: e.target.value }))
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
                  className={`${INPUT_CLS} font-mono text-[var(--wb-ink-2)]`}
                />
              </FieldGroup>

              <FieldGroup label="Issuer" htmlFor="key-issuer">
                <input
                  id="key-issuer"
                  required
                  value={keyForm.issuer}
                  onChange={(e) =>
                    onKeyFormChange((p) => ({ ...p, issuer: e.target.value }))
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
                    onKeyFormChange((p) => ({
                      ...p,
                      publicKeyBase64: e.target.value,
                    }))
                  }
                  placeholder="MCowBQYDK2VwAyEA..."
                  className={`${TEXTAREA_CLS} font-mono text-xs`}
                />
              </FieldGroup>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <FieldGroup
                  label="Valid From (optional)"
                  htmlFor="key-valid-from"
                >
                  <input
                    id="key-valid-from"
                    type="datetime-local"
                    value={keyForm.validFrom}
                    onChange={(e) =>
                      onKeyFormChange((p) => ({
                        ...p,
                        validFrom: e.target.value,
                      }))
                    }
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </FieldGroup>
                <FieldGroup
                  label="Valid Until (optional)"
                  htmlFor="key-valid-until"
                >
                  <input
                    id="key-valid-until"
                    type="datetime-local"
                    value={keyForm.validUntil}
                    onChange={(e) =>
                      onKeyFormChange((p) => ({
                        ...p,
                        validUntil: e.target.value,
                      }))
                    }
                    className={`${INPUT_CLS} font-mono text-xs`}
                  />
                </FieldGroup>
              </div>
            </fieldset>
          </form>
        </div>
      </SlideOverDrawer>
    </>
  );
}
