import { useEffect, useRef, useState } from "react";
import {
  BookOpenCheck,
  FilePlus2,
  Library,
  Lock,
  MessageSquare,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldX,
  Sparkles,
} from "lucide-react";
import {
  complianceApi,
  type AssistantChatTurn,
  type AssistantCitation,
  type KnowledgeChunk,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  BTN_ACCENT_SOFT,
  BTN_PRIMARY,
  BTN_SECONDARY,
  FieldGroup,
  INPUT_CLS,
  SELECT_CLS,
  SectionEmpty,
  SplitPaneLayout,
  TEXTAREA_CLS,
  TableSkeleton,
  TraceDisclosure,
  UnderlineTabs,
  VerdictPill,
  ViewToolbar,
  WorkbenchPane,
} from "./ui";

interface Props {
  onError: (msg: string) => void;
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  grounded?: boolean;
  refusalReason?: string | null;
  modelUsed?: string;
  asOfDate?: string;
  citations?: AssistantCitation[];
}

type InspectorTabId = "sources" | "kb" | "ingest";

const STARTER_PROMPTS = [
  "What is the maximum simple interest cap or Key Fact Statement rule?",
  "When must late fees be disclosed upfront?",
  "How long is the cooling-off period for digital loans?",
];

function renderHumanReply(
  text: string,
  citations: AssistantCitation[],
  onSelectCitation?: (chunkId: string) => void
) {
  const indexByChunkId = new Map<string, number>();
  citations.forEach((c, idx) => indexByChunkId.set(c.chunkId, idx + 1));

  const lines = text.split("\n");
  return (
    <div className="space-y-1.5">
      {lines.map((line, lineIdx) => {
        if (!line.trim()) return null;
        const segments = line.split(/(\[CIT:[A-Za-z0-9_.:-]+\]|\*\*[^*]+\*\*)/g);
        return (
          <p key={lineIdx} className="leading-relaxed">
            {segments.map((seg, segIdx) => {
              const citMatch = seg.match(/^\[CIT:([A-Za-z0-9_.:-]+)\]$/);
              if (citMatch) {
                const cid = citMatch[1];
                const num = indexByChunkId.get(cid);
                if (!num) return null;
                return (
                  <button
                    key={segIdx}
                    type="button"
                    onClick={() => onSelectCitation?.(cid)}
                    title={`Jump to source [${num}]`}
                    className="mx-0.5 inline-flex h-5 min-w-[20px] cursor-pointer items-center justify-center rounded border border-[var(--wb-accent)]/40 bg-[var(--wb-accent-soft)] px-1.5 font-mono text-[10px] font-semibold text-[var(--wb-accent-hover)] transition hover:border-[var(--wb-accent)]"
                  >
                    [{num}]
                  </button>
                );
              }
              if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
                return (
                  <strong key={segIdx} className="font-semibold text-[var(--wb-ink)]">
                    {seg.slice(2, -2)}
                  </strong>
                );
              }
              return <span key={segIdx}>{seg}</span>;
            })}
          </p>
        );
      })}
    </div>
  );
}

export function EmployeeQaView({ onError }: Props) {
  const { session } = useAuth();
  const [fallbackTenantId, setFallbackTenantId] = useState("TENANT_ALPHA");
  const [fallbackRole, setFallbackRole] = useState("ANALYST");
  const tenantId = session?.tenantId ?? fallbackTenantId;
  const role = session?.primaryRole ?? fallbackRole;
  const [asOfDate, setAsOfDate] = useState(new Date().toISOString().slice(0, 10));
  const [includeHistory, setIncludeHistory] = useState(false);

  const [rightTab, setRightTab] = useState<InspectorTabId>("sources");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedTurnId, setSelectedTurnId] = useState<string | null>(null);
  const [highlightedChunkId, setHighlightedChunkId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  // Add Policy Chunk form state
  const [policyTitle, setPolicyTitle] = useState("Internal Grievance Turnaround SOP");
  const [policyRoleAcl, setPolicyRoleAcl] = useState("ALL");
  const [policyValidFrom, setPolicyValidFrom] = useState(new Date().toISOString().slice(0, 10));
  const [policyBody, setPolicyBody] = useState(
    `${tenantId} internal escalation requires resolving customer KFS disputes within 48 business hours.`
  );
  const [policySavedMsg, setPolicySavedMsg] = useState<string | null>(null);

  // Knowledge Base Chunks Browser
  const [chunks, setChunks] = useState<KnowledgeChunk[]>([]);
  const [loadingChunks, setLoadingChunks] = useState(false);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const msgSeqRef = useRef(0);

  async function refreshChunks() {
    setLoadingChunks(true);
    try {
      setChunks(await complianceApi.listAssistantChunks(tenantId, includeHistory));
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setLoadingChunks(false);
    }
  }

  useEffect(() => {
    void refreshChunks();
  }, [tenantId, includeHistory]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length, busy]);

  async function sendMessage(textOverride?: string) {
    const cleanText = (textOverride ?? draft).trim();
    if (!cleanText || busy) return;

    const historyPayload: AssistantChatTurn[] = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const userMsg: ChatMessage = {
      id: `u-${++msgSeqRef.current}`,
      role: "user",
      content: cleanText,
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!textOverride) setDraft("");
    setBusy(true);

    try {
      const res = await complianceApi.queryAssistant({
        question: cleanText,
        tenantId,
        role,
        asOfDate,
        includeHistory,
        topK: 6,
        history: historyPayload,
      });

      const assistantMsg: ChatMessage = {
        id: `a-${++msgSeqRef.current}`,
        role: "assistant",
        content: res.answer,
        grounded: res.grounded,
        refusalReason: res.refusalReason,
        modelUsed: res.modelUsed,
        asOfDate: res.asOfDate,
        citations: res.citations,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      setSelectedTurnId(assistantMsg.id);
      setHighlightedChunkId(null);
      setRightTab("sources");
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void sendMessage();
  }

  function handleClearChat() {
    setMessages([]);
    setSelectedTurnId(null);
    setHighlightedChunkId(null);
  }

  async function handleAddPolicy(e: React.FormEvent) {
    e.preventDefault();
    const parsedAcl = policyRoleAcl
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    setBusy(true);
    setPolicySavedMsg(null);
    try {
      const res = await complianceApi.ingestPolicyChunk({
        tenantId,
        roleAcl: parsedAcl.length > 0 ? parsedAcl : ["ALL"],
        validFrom: policyValidFrom || asOfDate,
        sectionTitle: policyTitle,
        content: policyBody,
      });
      setPolicySavedMsg(`Saved policy chunk for ${res.tenantId} (${policyTitle}).`);
      await refreshChunks();
    } catch (err) {
      onError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const assistantTurns = messages.filter((m) => m.role === "assistant");
  const activeAssistantTurn =
    assistantTurns.find((m) => m.id === selectedTurnId) ??
    assistantTurns[assistantTurns.length - 1] ??
    null;
  const activeCitations = activeAssistantTurn?.citations ?? [];

  return (
    <div className="wb-view-enter space-y-4">
      <div className="overflow-hidden rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface)]">
        <ViewToolbar
          className="border-b-0"
          left={
            <div className="flex flex-wrap items-center gap-2">
              {session ? (
                <div
                  aria-label="Verified workspace scope"
                  className="inline-flex h-8 items-center gap-2 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2.5 text-xs"
                >
                  <Lock
                    className="h-3.5 w-3.5 shrink-0 text-[var(--wb-pass-ink)]"
                    aria-hidden="true"
                  />
                  <span className="font-mono font-semibold text-[var(--wb-ink)]">{tenantId}</span>
                  <span className="text-[var(--wb-border)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="rounded border border-[var(--wb-accent)]/35 bg-[var(--wb-accent-soft)] px-1.5 py-0.25 font-mono text-[10px] font-semibold text-[var(--wb-accent-hover)]">
                    {role}
                  </span>
                </div>
              ) : (
                <>
                  <label htmlFor="qa-tenant" className="sr-only">
                    Company
                  </label>
                  <input
                    id="qa-tenant"
                    aria-label="Company"
                    value={fallbackTenantId}
                    onChange={(e) => setFallbackTenantId(e.target.value)}
                    className={`${INPUT_CLS} h-8 w-36 py-1 font-mono text-xs`}
                  />
                  <label htmlFor="qa-role" className="sr-only">
                    Your Role
                  </label>
                  <select
                    id="qa-role"
                    aria-label="Your Role"
                    value={fallbackRole}
                    onChange={(e) => setFallbackRole(e.target.value)}
                    className={`${SELECT_CLS} h-8 w-auto min-w-[110px] py-1 text-xs`}
                  >
                    <option value="ALL">Everyone</option>
                    <option value="ANALYST">Analyst</option>
                    <option value="OFFICER">Officer</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </>
              )}

              <div className="inline-flex items-center gap-1.5">
                <label
                  htmlFor="qa-date"
                  className="text-[11px] font-medium text-[var(--wb-ink-2)]"
                >
                  As-Of
                </label>
                <input
                  id="qa-date"
                  type="date"
                  value={asOfDate}
                  onChange={(e) => setAsOfDate(e.target.value)}
                  className={`${INPUT_CLS} h-8 w-auto py-1 font-mono text-xs`}
                />
              </div>

              <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2.5 text-xs font-medium text-[var(--wb-ink-2)] hover:text-[var(--wb-ink)]">
                <input
                  type="checkbox"
                  checked={includeHistory}
                  onChange={(e) => setIncludeHistory(e.target.checked)}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span>Include historical</span>
              </label>
            </div>
          }
          right={
            <div className="flex flex-wrap items-center gap-2">
              {messages.length > 0 && (
                <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-bg)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--wb-ink-2)] tabular-nums">
                  {messages.length} {messages.length === 1 ? "msg" : "msgs"}
                </span>
              )}
              <button
                type="button"
                disabled={busy || messages.length === 0}
                onClick={handleClearChat}
                className={BTN_SECONDARY}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Clear Chat</span>
              </button>
            </div>
          }
        />
      </div>

      <SplitPaneLayout
        ratio="7/5"
        left={
          <WorkbenchPane
            title="Policy Chat"
            subtitle="Ask follow-up questions in plain English. Every response is grounded in verified rules and SOPs."
            icon={<MessageSquare className="h-4 w-4 text-[var(--wb-accent-hover)]" aria-hidden="true" />}
            bodyClassName="flex flex-col p-0"
          >
            <div
              aria-label="Compliance chat transcript"
              className="scroll-thin max-h-[500px] min-h-[340px] flex-1 space-y-3 overflow-y-auto p-4"
            >
              {messages.length === 0 ? (
                <div className="space-y-4 py-2">
                  <div className="ft-well rounded-md p-4 text-xs text-[var(--wb-ink-2)]">
                    <p className="flex items-center gap-2 text-[13px] font-semibold text-[var(--wb-ink)]">
                      <Sparkles
                        className="h-4 w-4 text-[var(--wb-accent-hover)]"
                        aria-hidden="true"
                      />
                      <span>Ask anything across active rules and company policies</span>
                    </p>
                    <p className="mt-1 leading-relaxed">
                      Query rate ceilings, disclosure clauses, cooling-off windows, or tenant SOPs.
                      Citations link directly to indexed excerpts in the inspector pane.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        disabled={busy}
                        onClick={() => void sendMessage(prompt)}
                        className="signal-transition cursor-pointer rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-3 py-1.5 text-left text-xs font-medium text-[var(--wb-ink-2)] hover:border-[var(--wb-accent)] hover:bg-[var(--wb-accent-soft)] hover:text-[var(--wb-ink)] disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  if (msg.role === "user") {
                    return (
                      <div
                        key={msg.id}
                        className="wb-item-enter rounded-md border border-[var(--wb-border)] border-l-2 border-l-[var(--wb-accent)] bg-[var(--wb-surface-2)] px-3.5 py-2.5 text-[13px] text-[var(--wb-ink)]"
                      >
                        <div className="mb-1 flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--wb-ink-3)]">
                          <span>You · {role}</span>
                          <span className="font-mono">{asOfDate}</span>
                        </div>
                        <p className="leading-relaxed">{msg.content}</p>
                      </div>
                    );
                  }

                  const isSelected = activeAssistantTurn?.id === msg.id;
                  const turnCits = msg.citations ?? [];
                  return (
                    <div
                      key={msg.id}
                      className={`wb-item-enter rounded-md border border-l-2 bg-[var(--wb-bg)] px-3.5 py-3 text-[13px] text-[var(--wb-ink)] ${
                        msg.grounded
                          ? "border-l-[var(--wb-pass-ink)]"
                          : "border-l-[var(--wb-fail-ink)]"
                      } ${
                        isSelected
                          ? "border-[var(--wb-accent)]/60"
                          : "border-[var(--wb-border)]"
                      }`}
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--wb-ink)]">
                            {msg.grounded ? (
                              <BookOpenCheck
                                className="h-3.5 w-3.5 text-[var(--wb-pass-ink)]"
                                aria-hidden="true"
                              />
                            ) : (
                              <ShieldX
                                className="h-3.5 w-3.5 text-[var(--wb-fail-ink)]"
                                aria-hidden="true"
                              />
                            )}
                            <span>
                              {msg.grounded ? "Verified Answer" : "No Matching Source"}
                            </span>
                          </span>
                          <VerdictPill
                            status={msg.grounded ? "GROUNDED" : "REFUSED_UNGROUNDED"}
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {msg.modelUsed && (
                            <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--wb-ink-2)]">
                              {msg.modelUsed}
                            </span>
                          )}
                          {turnCits.length > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedTurnId(msg.id);
                                setRightTab("sources");
                              }}
                              className={isSelected ? BTN_ACCENT_SOFT : BTN_SECONDARY}
                            >
                              {turnCits.length} {turnCits.length === 1 ? "source" : "sources"}
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="text-[13px] text-[var(--wb-ink)]">
                        {renderHumanReply(msg.content, turnCits, (cid) => {
                          setSelectedTurnId(msg.id);
                          setHighlightedChunkId(cid);
                          setRightTab("sources");
                        })}
                      </div>
                    </div>
                  );
                })
              )}

              {busy && (
                <div className="wb-item-enter inline-flex items-center gap-2 rounded-md border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-3 py-2 text-xs font-medium text-[var(--wb-ink-2)]">
                  <span
                    className="h-2 w-2 animate-pulse rounded-full bg-[var(--wb-accent)]"
                    aria-hidden="true"
                  />
                  <span>Retrieving grounded rules &amp; composing answer…</span>
                </div>
              )}
              <div ref={threadEndRef} />
            </div>

            <form
              onSubmit={handleFormSubmit}
              className="sticky bottom-0 border-t border-[var(--wb-border)] bg-[var(--wb-surface-2)]/75 p-3"
            >
              <label className="sr-only" htmlFor="qa-question">
                Compliance chat message
              </label>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <textarea
                  id="qa-question"
                  aria-label="Compliance chat message"
                  rows={2}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void sendMessage();
                    }
                  }}
                  placeholder="Ask a compliance question or follow up… (Enter to send, Shift+Enter for newline)"
                  className={`${TEXTAREA_CLS} flex-1 resize-none text-xs`}
                />
                <button
                  type="submit"
                  disabled={busy || !draft.trim()}
                  className={`${BTN_PRIMARY} shrink-0`}
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{busy ? "Replying…" : "Send"}</span>
                </button>
              </div>
            </form>
          </WorkbenchPane>
        }
        right={
          <WorkbenchPane
            title="Evidence & Knowledge Inspector"
            subtitle={`Scoped to ${tenantId}${includeHistory ? " · including historical" : " · active only"}`}
            icon={<Library className="h-4 w-4 text-[var(--wb-accent-hover)]" aria-hidden="true" />}
            bodyClassName="flex flex-col p-0"
          >
            <div className="bg-[var(--wb-surface-2)]/40 px-3 pt-1">
              <UnderlineTabs<InspectorTabId>
                ariaLabel="Policy chat inspector tabs"
                activeTab={rightTab}
                onChange={setRightTab}
                tabs={[
                  {
                    id: "sources",
                    label: "Sources Used",
                    count: activeCitations.length,
                    icon: <BookOpenCheck className="h-3.5 w-3.5" aria-hidden="true" />,
                  },
                  {
                    id: "kb",
                    label: "Knowledge Base",
                    count: chunks.length,
                    icon: <Library className="h-3.5 w-3.5" aria-hidden="true" />,
                  },
                  {
                    id: "ingest",
                    label: "Add Policy Chunk",
                    icon: <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />,
                  },
                ]}
              />
            </div>

            <div className="p-4">
              {rightTab === "sources" && (
                <div className="space-y-3">
                  {activeAssistantTurn && (
                    <p className="text-[11px] text-[var(--wb-ink-2)]">
                      Cited excerpts for the selected response (as of{" "}
                      <span className="font-mono font-semibold text-[var(--wb-ink)]">
                        {activeAssistantTurn.asOfDate ?? asOfDate}
                      </span>
                      ).
                    </p>
                  )}
                  {activeCitations.length === 0 ? (
                    <SectionEmpty message="Rule and SOP excerpts cited by an answer appear here automatically. Click any [1] chip to jump to its source." />
                  ) : (
                    <ul className="space-y-2.5">
                      {activeCitations.map((cit, idx) => {
                        const isHighlighted = highlightedChunkId === cit.chunkId;
                        return (
                          <li
                            key={cit.chunkId}
                            className={`wb-item-enter rounded-md border bg-[var(--wb-bg)] p-3 text-xs transition ${
                              isHighlighted
                                ? "border-[var(--wb-accent)] ring-2 ring-[var(--wb-accent-soft)]"
                                : "border-[var(--wb-border)]"
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-[var(--wb-ink)]">
                                [{idx + 1}] {cit.ruleId ?? "COMPANY_POLICY"} · {cit.sectionTitle}
                              </span>
                              <VerdictPill status={cit.ruleStatus} />
                            </div>
                            <p className="mt-2 leading-relaxed text-[var(--wb-ink-2)]">
                              {cit.excerpt}
                            </p>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              {rightTab === "kb" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-[var(--wb-ink-2)]">
                      Indexed chunks for{" "}
                      <span className="font-mono font-semibold text-[var(--wb-ink)]">
                        {tenantId}
                      </span>
                    </p>
                    <button
                      type="button"
                      disabled={loadingChunks}
                      onClick={() => void refreshChunks()}
                      className={BTN_SECONDARY}
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${loadingChunks ? "animate-spin" : ""}`}
                        aria-hidden="true"
                      />
                      <span>Refresh</span>
                    </button>
                  </div>

                  {loadingChunks ? (
                    <TableSkeleton rows={3} />
                  ) : chunks.length === 0 ? (
                    <SectionEmpty message="No knowledge base chunks indexed for this tenant and filter." />
                  ) : (
                    <ul className="scroll-thin max-h-[440px] space-y-2.5 overflow-y-auto pr-1 text-xs">
                      {chunks.map((chunk) => (
                        <li
                          key={chunk.chunkId}
                          className="rounded-md border border-[var(--wb-border)] bg-[var(--wb-bg)] p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--wb-ink)]">
                              {chunk.sectionTitle || chunk.ruleId || "Untitled Chunk"}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded border border-[var(--wb-border)] bg-[var(--wb-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--wb-ink-2)]">
                                {chunk.sourceKind}
                              </span>
                              <VerdictPill status={chunk.ruleStatus} />
                            </div>
                          </div>
                          <p className="mt-1 font-mono text-[11px] text-[var(--wb-ink-2)]">
                            {chunk.ruleId ? `${chunk.ruleId} · ` : ""}
                            {chunk.validFrom ?? "—"} – {chunk.validTo ?? "present"} · ACL:{" "}
                            {(chunk.roleAcl ?? []).join(", ") || "ALL"}
                          </p>
                          <div className="mt-2">
                            <TraceDisclosure label="View chunk content">
                              <p className="whitespace-pre-wrap leading-relaxed text-[var(--wb-ink-2)]">
                                {chunk.content}
                              </p>
                            </TraceDisclosure>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {rightTab === "ingest" && (
                <form onSubmit={(e) => void handleAddPolicy(e)} className="space-y-3">
                  <FieldGroup label="Policy Title" htmlFor="qa-policy-title">
                    <input
                      id="qa-policy-title"
                      value={policyTitle}
                      onChange={(e) => setPolicyTitle(e.target.value)}
                      placeholder="Policy title"
                      required
                      className={`${INPUT_CLS} text-xs`}
                    />
                  </FieldGroup>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <FieldGroup
                      label="Role ACL"
                      htmlFor="qa-policy-acl"
                      hint="Comma-separated roles or ALL."
                    >
                      <input
                        id="qa-policy-acl"
                        value={policyRoleAcl}
                        onChange={(e) => setPolicyRoleAcl(e.target.value)}
                        placeholder="ALL"
                        className={`${INPUT_CLS} font-mono text-xs`}
                      />
                    </FieldGroup>

                    <FieldGroup label="Valid From" htmlFor="qa-policy-valid-from">
                      <input
                        id="qa-policy-valid-from"
                        type="date"
                        value={policyValidFrom}
                        onChange={(e) => setPolicyValidFrom(e.target.value)}
                        required
                        className={`${INPUT_CLS} font-mono text-xs`}
                      />
                    </FieldGroup>
                  </div>

                  <FieldGroup label="Policy Content" htmlFor="qa-policy-body">
                    <textarea
                      id="qa-policy-body"
                      rows={5}
                      value={policyBody}
                      onChange={(e) => setPolicyBody(e.target.value)}
                      placeholder="Paste internal SOP or compliance policy details"
                      required
                      className={`${TEXTAREA_CLS} text-xs`}
                    />
                  </FieldGroup>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="font-mono text-[11px] text-[var(--wb-ink-3)]">
                      Tenant: {tenantId}
                    </span>
                    <button type="submit" disabled={busy} className={BTN_PRIMARY}>
                      <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{busy ? "Saving…" : "Save Policy"}</span>
                    </button>
                  </div>

                  {policySavedMsg && (
                    <p
                      role="status"
                      className="rounded-md border border-[var(--wb-pass-border)] bg-[var(--wb-pass-bg)] px-3 py-2 text-xs font-semibold text-[var(--wb-pass-ink)]"
                    >
                      {policySavedMsg}
                    </p>
                  )}
                </form>
              )}
            </div>
          </WorkbenchPane>
        }
      />
    </div>
  );
}
