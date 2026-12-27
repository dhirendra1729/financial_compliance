import type { FormEvent } from "react";
import { Layers, Lock, Plus, Trash2 } from "lucide-react";
import type {
  JurisdictionPackRecord,
  TenantPackSubscriptionRecord,
} from "../../lib/api";
import {
  BTN_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SUBTLE,
  FieldGroup,
  SELECT_CLS,
  SectionEmpty,
  SlideOverDrawer,
  TableSkeleton,
  VerdictPill,
  WorkbenchPane,
} from "../ui";
import { formatTimestamp } from "./packHelpers";

export interface SubscriptionsTabProps {
  loading: boolean;
  busyAction: string | null;
  canManageSubscriptions: boolean;
  packs: JurisdictionPackRecord[];
  subscriptions: TenantPackSubscriptionRecord[];
  sectionError?: string;
  drawerOpen: boolean;
  newSubPackRowId: string;
  newSubEnabled: boolean;
  confirmDeleteSubId: string | null;
  onOpenDrawer: () => void;
  onCloseDrawer: () => void;
  onNewSubPackRowIdChange: (packRowId: string) => void;
  onNewSubEnabledChange: (enabled: boolean) => void;
  onAddSubscription: (e: FormEvent) => Promise<void>;
  onToggleSubscription: (sub: TenantPackSubscriptionRecord) => Promise<void>;
  onRequestDeleteSub: (subscriptionId: string | null) => void;
  onDeleteSubscription: (subscriptionId: string) => Promise<void>;
}

export function SubscriptionsTab({
  loading,
  busyAction,
  canManageSubscriptions,
  packs,
  subscriptions,
  sectionError,
  drawerOpen,
  newSubPackRowId,
  newSubEnabled,
  confirmDeleteSubId,
  onOpenDrawer,
  onCloseDrawer,
  onNewSubPackRowIdChange,
  onNewSubEnabledChange,
  onAddSubscription,
  onToggleSubscription,
  onRequestDeleteSub,
  onDeleteSubscription,
}: SubscriptionsTabProps) {
  return (
    <>
      <WorkbenchPane
        title="Tenant Pack Subscriptions"
        subtitle="Control which verified jurisdiction packs are active for this tenant"
        count={subscriptions.length}
        icon={<Layers className="h-4 w-4" aria-hidden="true" />}
        bodyClassName="space-y-3 p-3.5"
      >
        {sectionError && (
          <div
            role="alert"
            className="rounded-md border border-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3 py-2 text-xs font-medium text-[var(--wb-fail-ink)]"
          >
            Subscriptions unavailable: {sectionError}
          </div>
        )}

        {loading && subscriptions.length === 0 ? (
          <TableSkeleton rows={3} />
        ) : subscriptions.length === 0 ? (
          <SectionEmpty
            message="No tenant pack subscriptions exist yet. Add a subscription to enable a verified jurisdiction pack for this tenant."
            actionLabel={canManageSubscriptions ? "Add Subscription" : undefined}
            onAction={canManageSubscriptions ? onOpenDrawer : undefined}
          />
        ) : (
          <div className="ft-table-wrap scroll-thin">
            <table className="ft-table min-w-[660px]">
              <thead>
                <tr>
                  <th>Pack ID</th>
                  <th>Version</th>
                  <th>Status</th>
                  <th>Subscribed By</th>
                  <th>Subscribed At</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {subscriptions.map((sub) => {
                  const confirmingDelete =
                    confirmDeleteSubId === sub.subscriptionId;
                  return (
                    <tr key={sub.subscriptionId}>
                      <td className="font-mono font-semibold text-[var(--wb-ink)]">
                        {sub.packId}
                      </td>
                      <td className="font-mono text-[var(--wb-ink-2)]">
                        v{sub.packVersion}
                      </td>
                      <td>
                        <VerdictPill status={sub.enabled ? "ACTIVE" : "PAUSED"} />
                      </td>
                      <td className="font-mono text-[11px] text-[var(--wb-ink-2)]">
                        {sub.subscribedBy}
                      </td>
                      <td className="text-[11px] text-[var(--wb-ink-2)]">
                        {formatTimestamp(sub.subscribedAt)}
                      </td>
                      <td className="text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={
                              !canManageSubscriptions || busyAction !== null
                            }
                            onClick={() => void onToggleSubscription(sub)}
                            className={BTN_SECONDARY}
                          >
                            {sub.enabled ? "Disable" : "Enable"}
                          </button>
                          {confirmingDelete ? (
                            <>
                              <button
                                type="button"
                                disabled={busyAction !== null}
                                onClick={() =>
                                  void onDeleteSubscription(sub.subscriptionId)
                                }
                                className={BTN_DANGER}
                              >
                                Confirm Remove
                              </button>
                              <button
                                type="button"
                                onClick={() => onRequestDeleteSub(null)}
                                className={BTN_SUBTLE}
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
                                onRequestDeleteSub(sub.subscriptionId)
                              }
                              className={BTN_SECONDARY}
                            >
                              <Trash2
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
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
      </WorkbenchPane>

      <SlideOverDrawer
        open={drawerOpen}
        onClose={onCloseDrawer}
        title="Add Pack Subscription"
        subtitle="Enable or pause a verified jurisdiction pack for this tenant"
        widthClass="max-w-[460px]"
        footer={
          <>
            <button
              type="button"
              onClick={onCloseDrawer}
              className={BTN_SECONDARY}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="add-subscription-form"
              disabled={
                !canManageSubscriptions ||
                !newSubPackRowId ||
                busyAction !== null
              }
              className={BTN_PRIMARY}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {busyAction === "add-subscription"
                  ? "Saving…"
                  : "Save Subscription"}
              </span>
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {!canManageSubscriptions && (
            <div className="flex items-center gap-2 rounded-md border border-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-3 py-2 text-xs text-[var(--wb-warn-ink)]">
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                Read-only access. Managing subscriptions requires{" "}
                <strong className="font-mono">COMPLIANCE_OFFICER</strong>,{" "}
                <strong className="font-mono">APPROVER</strong>, or{" "}
                <strong className="font-mono">ADMIN</strong>.
              </span>
            </div>
          )}

          <form
            id="add-subscription-form"
            onSubmit={(e) => void onAddSubscription(e)}
            className="space-y-4"
          >
            <fieldset
              disabled={!canManageSubscriptions}
              className="space-y-4 disabled:opacity-65"
            >
              <FieldGroup
                label="Registered Jurisdiction Pack"
                htmlFor="sub-pack-select"
                hint="Only VERIFIED packs with active signing keys can be enabled."
              >
                <select
                  id="sub-pack-select"
                  value={newSubPackRowId}
                  disabled={!canManageSubscriptions || packs.length === 0}
                  onChange={(e) => onNewSubPackRowIdChange(e.target.value)}
                  className={SELECT_CLS}
                >
                  <option value="">Select a registered pack…</option>
                  {packs.map((p) => (
                    <option key={p.packRowId} value={p.packRowId}>
                      {p.packId} v{p.packVersion} · {p.packStatus} · {p.scope}
                    </option>
                  ))}
                </select>
              </FieldGroup>

              <label className="ft-well flex cursor-pointer items-center justify-between gap-3 p-3 text-xs">
                <div>
                  <span className="block font-semibold text-[var(--wb-ink)]">
                    Enable Immediately
                  </span>
                  <span className="mt-0.5 block text-[11px] text-[var(--wb-ink-2)]">
                    Uncheck to stage the subscription in a paused state.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={newSubEnabled}
                  disabled={!canManageSubscriptions}
                  onChange={(e) => onNewSubEnabledChange(e.target.checked)}
                  className="h-4 w-4 rounded border-[var(--wb-input-border)]"
                />
              </label>
            </fieldset>
          </form>
        </div>
      </SlideOverDrawer>
    </>
  );
}
