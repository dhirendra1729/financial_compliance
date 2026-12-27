import { useEffect, useRef, useState } from "react";
import {
  BookOpenCheck,
  Library,
  Lock,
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
  DARK_PILL_BTN_CLS,
  FieldGroup,
  INPUT_CLS,
  SOFT_PILL_BTN_CLS,
  SectionEmpty,
  SurfaceCard,
  TableSkeleton,
  TraceDisclosure,
  VerdictPill,
  WorkspaceSplit,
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
    <div className="space-y-2">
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
                    className="mx-0.5 inline-flex h-5 min-w-[20px] cursor-pointer items-center justify-center rounded-md border border-blue-200 bg-[#EFF6FF] px-1.5 font-mono text-[10px] font-bold text-[#1D4ED8] hover:bg-blue-100"
                  >
                    [{num}]
                  </button>
                );
              }
              if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
                return (
                  <strong key={segIdx} className="font-bold text-slate-900">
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

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedTurnId, setSelectedTurnId] = useState<string | null>(null);
  const [highlightedChunkId, setHighlightedChunkId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);

  const [policyTitle, setPolicyTitle] = useState("Internal Grievance Turnaround SOP");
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
    setBusy(true);
    try {
      const res = await complianceApi.ingestPolicyChunk({
        tenantId,
        roleAcl: ["ALL"],
        validFrom: asOfDate,
        sectionTitle: policyTitle,
        content: policyBody,
      });
      setPolicySavedMsg(`Saved policy for ${res.tenantId}`);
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
    <WorkspaceSplit
      ratio="4/8"
      primary={
        <>
          <SurfaceCard
            title="Chat Filters"
            highlightWord="Filters"
            actions={
              <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF5] px-2.5 py-0.5 text-[11px] font-bold text-[#065F46] ring-1 ring-[#A7F3D0]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Private
              </span>
            }
            bodyClassName="space-y-3 p-5"
          >
            {session ? (
              <div
                aria-label="Verified workspace scope"
                className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="block text-[11px] font-semibold text-slate-500">
                      Workspace Tenant
                    </span>
                    <span className="font-mono text-xs font-bold text-slate-900">{tenantId}</span>
                  </div>
                  <div className="text-right">
                    <span className="block text-[11px] font-semibold text-slate-500">
                      Verified Role
                    </span>
                    <span className="inline-flex rounded-full bg-[#EFF6FF] px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#1D4ED8] ring-1 ring-blue-200">
                      {role}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <FieldGroup label="Company" htmlFor="qa-tenant">
                  <input
                    id="qa-tenant"
                    value={fallbackTenantId}
                    onChange={(e) => setFallbackTenantId(e.target.value)}
                    className={`${INPUT_CLS} text-xs`}
                  />
                </FieldGroup>

                <FieldGroup label="Your Role" htmlFor="qa-role">
                  <select
                    id="qa-role"
                    value={fallbackRole}
                    onChange={(e) => setFallbackRole(e.target.value)}
                    className={`${INPUT_CLS} text-xs`}
                  >
                    <option value="ALL">Everyone</option>
                    <option value="ANALYST">Analyst</option>
                    <option value="OFFICER">Officer</option>
                    <option value="ADMIN">Admin</option>
                  </select>
                </FieldGroup>
              </>
            )}

            <FieldGroup label="As-Of Date" htmlFor="qa-date">
              <input
                id="qa-date"
                type="date"
                value={asOfDate}
                onChange={(e) => setAsOfDate(e.target.value)}
                className={`${INPUT_CLS} font-mono text-xs`}
              />
            </FieldGroup>

            <label className="flex min-h-[38px] cursor-pointer items-center gap-2 pt-1 text-xs font-semibold text-slate-800">
              <input
                type="checkbox"
                checked={includeHistory}
                onChange={(e) => setIncludeHistory(e.target.checked)}
                className="h-4 w-4 shrink-0"
              />
              Include old or removed rules
            </label>
          </SurfaceCard>

          <section className="ft-card overflow-hidden rounded-2xl p-4">
            <TraceDisclosure label={`Add Company Policy (${tenantId})`}>
              <form onSubmit={handleAddPolicy} className="space-y-3">
                <FieldGroup label="Policy Title" htmlFor="qa-policy-title">
                  <input
                    id="qa-policy-title"
                    value={policyTitle}
                    onChange={(e) => setPolicyTitle(e.target.value)}
                    placeholder="Policy title"
                    className={INPUT_CLS}
                  />
                </FieldGroup>
                <FieldGroup label="Policy Text" htmlFor="qa-policy-body">
                  <textarea
                    id="qa-policy-body"
                    rows={3}
                    value={policyBody}
                    onChange={(e) => setPolicyBody(e.target.value)}
                    placeholder="Paste internal policy details"
                    className={INPUT_CLS}
                  />
                </FieldGroup>
                <button type="submit" disabled={busy} className={SOFT_PILL_BTN_CLS}>
                  <PlusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Save Policy
                </button>
                {policySavedMsg && (
                  <p className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1.5 text-xs font-bold text-[#065F46]">
                    {policySavedMsg}
                  </p>
                )}
              </form>
            </TraceDisclosure>
          </section>
        </>
      }
      secondary={
        <>
          <SurfaceCard
            title="Policy & Rules Chat"
            highlightWord="Chat"
            subtitle="Ask follow-up questions in plain English. Answers stay grounded in verified rules."
            actions={
              messages.length > 0 ? (
                <div className="flex items-center gap-2">
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                    {messages.length} {messages.length === 1 ? "message" : "messages"}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleClearChat}
                    className={SOFT_PILL_BTN_CLS}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Clear Chat</span>
                  </button>
                </div>
              ) : undefined
            }
            bodyClassName="flex flex-col p-0"
          >
            <div
              aria-label="Compliance chat transcript"
              className="max-h-[440px] min-h-[260px] space-y-4 overflow-y-auto p-5"
            >
              {messages.length === 0 ? (
                <div className="space-y-4 py-4">
                  <div className="ft-well rounded-xl p-4 text-sm text-slate-600">
                    <p className="flex items-center gap-2 font-bold text-slate-900">
                      <Sparkles className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
                      Ask anything across active rules and company policies
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Ask to explain rules simply, compare policies, or follow up on earlier answers.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        disabled={busy}
                        onClick={() => void sendMessage(prompt)}
                        className="cursor-pointer rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-left text-xs font-semibold text-slate-700 transition hover:border-[#1D4ED8] hover:bg-[#EFF6FF] hover:text-[#1D4ED8]"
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
                      <div key={msg.id} className="wb-item-enter flex justify-end">
                        <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-[#1D4ED8] px-4 py-3 text-sm font-medium leading-relaxed text-white shadow-xs">
                          {msg.content}
                        </div>
                      </div>
                    );
                  }
                  const isSelected = activeAssistantTurn?.id === msg.id;
                  const turnCits = msg.citations ?? [];
                  return (
                    <div key={msg.id} className="wb-item-enter flex justify-start">
                      <div
                        className={`max-w-[90%] rounded-2xl rounded-bl-sm border p-4 text-sm text-slate-800 ${
                          isSelected
                            ? "border-blue-200 bg-[#F8FAFC]"
                            : "border-slate-200 bg-white"
                        }`}
                      >
                        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                            {msg.grounded ? (
                              <BookOpenCheck className="h-4 w-4 text-[#059669]" aria-hidden="true" />
                            ) : (
                              <ShieldX className="h-4 w-4 text-[#DC2626]" aria-hidden="true" />
                            )}
                            <span>
                              {msg.grounded ? "Verified Answer" : "No Matching Source"}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            {msg.modelUsed && (
                              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                                {msg.modelUsed}
                              </span>
                            )}
                            {turnCits.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setSelectedTurnId(msg.id)}
                                className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                  isSelected
                                    ? "bg-[#1D4ED8] text-white"
                                    : "border border-slate-200 bg-white text-slate-700 hover:border-[#1D4ED8]"
                                }`}
                              >
                                {turnCits.length} {turnCits.length === 1 ? "source" : "sources"}
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="text-sm font-medium text-slate-800">
                          {renderHumanReply(msg.content, turnCits, (cid) => {
                            setSelectedTurnId(msg.id);
                            setHighlightedChunkId(cid);
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}

              {busy && (
                <div className="wb-item-enter flex justify-start">
                  <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-sm border border-slate-200 bg-[#F8FAFC] px-4 py-2.5 text-xs font-semibold text-slate-600">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-[#1D4ED8]" />
                    <span>Reading rules &amp; replying…</span>
                  </div>
                </div>
              )}
              <div ref={threadEndRef} />
            </div>

            <form
              onSubmit={handleFormSubmit}
              className="border-t border-slate-100 bg-[#F8FAFC] p-4"
            >
              <label className="sr-only" htmlFor="qa-question">
                Compliance chat message
              </label>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <textarea
                  id="qa-question"
                  rows={2}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void sendMessage();
                    }
                  }}
                  placeholder="Ask a question or follow up… (Enter to send)"
                  className={`${INPUT_CLS} flex-1 resize-none bg-white`}
                />
                <button
                  type="submit"
                  disabled={busy || !draft.trim()}
                  className={`${DARK_PILL_BTN_CLS} shrink-0`}
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{busy ? "Replying…" : "Send"}</span>
                </button>
              </div>
            </form>
          </SurfaceCard>

          <SurfaceCard
            title={`Sources Used (${activeCitations.length})`}
            highlightWord="Sources"
            subtitle={
              activeAssistantTurn
                ? `Exact rule excerpts for the selected answer (${activeAssistantTurn.asOfDate ?? asOfDate}).`
                : undefined
            }
          >
            {activeCitations.length === 0 ? (
              <SectionEmpty message="Rule excerpts used in an answer appear here automatically." />
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {activeCitations.map((cit, idx) => {
                  const isHighlighted = highlightedChunkId === cit.chunkId;
                  return (
                    <li
                      key={cit.chunkId}
                      className={`wb-item-enter ft-well rounded-xl p-4 text-xs transition ${
                        isHighlighted ? "ring-2 ring-[#1D4ED8]" : ""
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900">
                          [{idx + 1}] {cit.ruleId ?? "COMPANY_POLICY"} · {cit.sectionTitle}
                        </span>
                        <VerdictPill status={cit.ruleStatus} />
                      </div>
                      <p className="mt-2 font-medium leading-relaxed text-slate-600">
                        {cit.excerpt}
                      </p>
                    </li>
                  );
                })}
              </ul>
            )}
          </SurfaceCard>

          <SurfaceCard
            title={`Knowledge Base Chunks (${chunks.length})`}
            highlightWord="Knowledge Base"
            titleIcon={<Library className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />}
            subtitle={`Scoped to ${tenantId}${includeHistory ? " (including historical/repealed rules)" : " (active rules & policies only)"}.`}
            actions={
              <button
                type="button"
                disabled={loadingChunks}
                onClick={() => void refreshChunks()}
                className={SOFT_PILL_BTN_CLS}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${loadingChunks ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Refresh</span>
              </button>
            }
          >
            <TraceDisclosure
              label="Browse indexed chunks & ACL metadata"
              badge={`${chunks.length} chunks`}
            >
              {loadingChunks ? (
                <TableSkeleton rows={3} />
              ) : chunks.length === 0 ? (
                <SectionEmpty message="No knowledge base chunks indexed for this tenant and filter." />
              ) : (
                <ul className="scroll-thin max-h-96 space-y-2.5 overflow-y-auto pr-1 text-xs">
                  {chunks.map((chunk) => (
                    <li key={chunk.chunkId} className="ft-well rounded-xl p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">
                          {chunk.sectionTitle || chunk.ruleId || "Untitled Chunk"}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-bold text-slate-700">
                            {chunk.sourceKind}
                          </span>
                          <VerdictPill status={chunk.ruleStatus} />
                        </div>
                      </div>
                      <p className="mt-1 font-mono text-[11px] text-slate-500">
                        {chunk.ruleId ? `${chunk.ruleId} · ` : ""}
                        {chunk.validFrom ?? "—"} – {chunk.validTo ?? "present"} · ACL:{" "}
                        {(chunk.roleAcl ?? []).join(", ") || "ALL"}
                      </p>
                      <div className="mt-2">
                        <TraceDisclosure label="View chunk content">
                          <p className="whitespace-pre-wrap leading-relaxed text-slate-700">
                            {chunk.content}
                          </p>
                        </TraceDisclosure>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </TraceDisclosure>
          </SurfaceCard>
        </>
      }
    />
  );
}
