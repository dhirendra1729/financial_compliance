import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  FileText,
  Paperclip,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
  XCircle,
} from "lucide-react";
import {
  approveAgentAction,
  listAgentTools,
  sendAgentTurn,
  sendAgentTurnMultipart,
  type AgentChatTurn,
  type AgentDeepLink,
  type AgentMode,
  type AgentPendingApproval,
  type AgentToolCatalogEntry,
  type AgentToolTraceStep,
  type AgentTurnResponse,
} from "../lib/api";
import type { RouteView } from "./ui";

const ALLOWED_EXTENSIONS = [".pdf", ".txt", ".csv"] as const;
const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15 MiB (matches AgentAttachmentStore.MAX_FILE_BYTES)

const KNOWN_ROUTES: ReadonlySet<RouteView> = new Set<RouteView>([
  "home",
  "demo",
  "gate",
  "docs",
  "batches",
  "cases",
  "diff",
  "rules",
  "packs",
  "qa",
  "trust",
  "webhooks",
  "jobs",
  "health",
  "settings",
]);

interface StarterPrompt {
  id: string;
  label: string;
  prompt: string;
  hint: string;
  suggestsFile?: boolean;
}

const STARTER_PROMPTS: readonly StarterPrompt[] = [
  {
    id: "audit-kfs-pdf",
    label: "Audit this KFS PDF",
    prompt: "Audit the attached KFS document against active RBI rules and highlight any violations.",
    hint: "Attach a .pdf, .txt, or .csv",
    suggestsFile: true,
  },
  {
    id: "check-loan",
    label: "Check a loan before disbursal",
    prompt: "Run a pre-disbursal compliance check on a sample personal loan with 26% APR and 2% processing fee.",
    hint: "Decision gate",
  },
  {
    id: "open-exceptions",
    label: "What exceptions are open?",
    prompt: "List all open compliance exceptions sorted by severity and SLA urgency.",
    hint: "Cases & waivers",
  },
  {
    id: "draft-apr-rule",
    label: "Draft a new RBI APR cap rule",
    prompt: "Draft a new RBI rule capping annual percentage rate at 24% for digital personal loans.",
    hint: "Needs approval",
  },
  {
    id: "verify-proofs",
    label: "Verify audit log proofs",
    prompt: "Verify our latest audit chain integrity and report the current Tessera Merkle checkpoint.",
    hint: "Logs & privacy",
  },
];

type ApprovalDecision = "pending" | "submitting" | "approved" | "cancelled";

interface AgentMessage {
  id: string;
  role: "user" | "assistant" | "error";
  content: string;
  attachmentName?: string;
  status?: string;
  reasoning?: string;
  modelUsed?: string;
  steps?: AgentToolTraceStep[];
  pendingApproval?: AgentPendingApproval | null;
  approvalDecision?: ApprovalDecision;
  deepLinks?: AgentDeepLink[];
  suggestedFollowUps?: string[];
  retryPrompt?: string;
}

export interface AgentChatPanelProps {
  backendOnline: boolean;
  onNavigate: (route: RouteView) => void;
  onOpenCase?: (caseId: string) => void;
  onOpenChain?: (chainId: string) => void;
  onDataChanged?: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function validateAttachment(file: File): string | null {
  const lowerName = file.name.toLowerCase();
  const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
  if (!hasAllowedExt) {
    return `Unsupported file "${file.name}". Only .pdf, .txt, and .csv files are accepted.`;
  }
  if (file.size === 0) {
    return `File "${file.name}" is empty. Choose a file with content.`;
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return `File "${file.name}" (${formatFileSize(file.size)}) exceeds the 15 MiB limit.`;
  }
  return null;
}

function normalizeRoute(rawRoute: string): RouteView | null {
  const cleaned = rawRoute.trim().replace(/^#/, "").replace(/^\//, "") as RouteView;
  return KNOWN_ROUTES.has(cleaned) ? cleaned : null;
}

function riskBadgeClasses(riskLevel: string): string {
  if (riskLevel === "HIGH_IMPACT_WRITE") {
    return "bg-[var(--wb-fail-bg)] text-[var(--wb-fail-ink)]";
  }
  if (riskLevel === "SAFE_WRITE") {
    return "bg-[var(--wb-warn-bg)] text-[var(--wb-warn-ink)]";
  }
  return "bg-[var(--wb-pass-bg)] text-[var(--wb-pass-ink)]";
}

function riskCategoryLabel(riskLevel: string): string {
  if (riskLevel === "READ_ONLY") return "READ_ONLY";
  if (riskLevel === "SAFE_WRITE") return "SAFE_WRITE";
  if (riskLevel === "HIGH_IMPACT_WRITE") return "HIGH_IMPACT_WRITE";
  return riskLevel || "READ_ONLY";
}

function safeFormatJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? {}, null, 2);
  } catch {
    return String(value ?? "");
  }
}

export function AgentChatPanel({
  backendOnline,
  onNavigate,
  onOpenCase,
  onOpenChain,
  onDataChanged,
}: AgentChatPanelProps) {
  const [mode, setMode] = useState<AgentMode>("AGENT_CONFIRM_WRITES");
  const [tools, setTools] = useState<AgentToolCatalogEntry[]>([]);
  const [toolsLoaded, setToolsLoaded] = useState(false);
  const [toolsUnavailable, setToolsUnavailable] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [toolSearch, setToolSearch] = useState("");
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [input, setInput] = useState("");
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  const msgSeqRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const nextId = useCallback((prefix: string): string => {
    msgSeqRef.current += 1;
    return `${prefix}-${msgSeqRef.current}`;
  }, []);

  useEffect(() => {
    let active = true;
    listAgentTools()
      .then((result) => {
        if (!active) return;
        if (Array.isArray(result)) {
          setTools(result);
          setToolsUnavailable(false);
        } else {
          setTools([]);
        }
        setToolsLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setTools([]);
        setToolsUnavailable(true);
        setToolsLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (messages.length > 0 && typeof scrollEndRef.current?.scrollIntoView === "function") {
      scrollEndRef.current.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages.length, busy]);

  const groupedTools = useMemo(() => {
    const query = toolSearch.trim().toLowerCase();
    const filtered = query
      ? tools.filter(
          (t) =>
            t.name.toLowerCase().includes(query) ||
            t.description.toLowerCase().includes(query) ||
            t.category.toLowerCase().includes(query)
        )
      : tools;
    const map = new Map<string, AgentToolCatalogEntry[]>();
    for (const tool of filtered) {
      const key = tool.category || "General";
      const bucket = map.get(key);
      if (bucket) {
        bucket.push(tool);
      } else {
        map.set(key, [tool]);
      }
    }
    return Array.from(map.entries());
  }, [tools, toolSearch]);

  const buildHistory = useCallback((items: AgentMessage[]): AgentChatTurn[] => {
    return items
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(-16)
      .map((m) => ({
        role: m.role,
        content: m.content,
      }));
  }, []);

  const appendTurnResponse = useCallback(
    (res: AgentTurnResponse) => {
      setMessages((prev) => [
        ...prev,
        {
          id: nextId("assistant"),
          role: "assistant",
          content: res.answer || "Completed.",
          status: res.status,
          reasoning: res.reasoning,
          modelUsed: res.modelUsed,
          steps: Array.isArray(res.steps) ? res.steps : [],
          pendingApproval: res.pendingApproval ?? null,
          approvalDecision: res.pendingApproval ? "pending" : undefined,
          deepLinks: Array.isArray(res.deepLinks) ? res.deepLinks : [],
          suggestedFollowUps: Array.isArray(res.suggestedFollowUps) ? res.suggestedFollowUps : [],
        },
      ]);
    },
    [nextId]
  );

  const handleSelectFile = useCallback((file: File | null) => {
    if (!file) return;
    const err = validateAttachment(file);
    if (err) {
      setFileError(err);
      return;
    }
    setFileError(null);
    setAttachedFile(file);
  }, []);

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragging(false);
      const dropped = e.dataTransfer.files?.[0] ?? null;
      if (dropped) {
        handleSelectFile(dropped);
      }
    },
    [handleSelectFile]
  );

  const submitPrompt = useCallback(
    async (rawPrompt?: string) => {
      if (busy) return;
      const trimmed = (rawPrompt ?? input).trim();
      const fileToSend = rawPrompt === undefined ? attachedFile : null;

      if (!trimmed && !fileToSend) return;

      const messageText =
        trimmed ||
        `Please analyze the attached file (${fileToSend?.name ?? "document"}) and summarize compliance findings.`;

      const historySnapshot = buildHistory(messages);

      setFileError(null);
      if (rawPrompt === undefined) {
        setInput("");
        setAttachedFile(null);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: nextId("user"),
          role: "user",
          content: messageText,
          attachmentName: fileToSend?.name,
        },
      ]);
      setBusy(true);

      try {
        const request = {
          message: messageText,
          mode,
          history: historySnapshot,
        };
        const response = fileToSend
          ? await sendAgentTurnMultipart(request, fileToSend)
          : await sendAgentTurn(request);
        appendTurnResponse(response);
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : String(err);
        setMessages((prev) => [
          ...prev,
          {
            id: nextId("err"),
            role: "error",
            content: rawErr || "Could not reach the compliance agent service (:8080).",
            retryPrompt: messageText,
          },
        ]);
      } finally {
        setBusy(false);
      }
    },
    [attachedFile, appendTurnResponse, buildHistory, busy, input, messages, mode, nextId]
  );

  const handleApprovalDecision = useCallback(
    async (messageId: string, approval: AgentPendingApproval, approve: boolean) => {
      if (busy) return;
      setBusy(true);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, approvalDecision: "submitting" } : m
        )
      );

      const historySnapshot = buildHistory(messages);
      try {
        const response = await approveAgentAction({
          approvalToken: approval.approvalToken,
          approve,
          history: historySnapshot,
          mode,
        });

        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, approvalDecision: approve ? "approved" : "cancelled" }
              : m
          )
        );
        appendTurnResponse(response);

        if (approve && response.status !== "ERROR") {
          onDataChanged?.();
        }
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : String(err);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId ? { ...m, approvalDecision: "pending" } : m
          )
        );
        setMessages((prev) => [
          ...prev,
          {
            id: nextId("err"),
            role: "error",
            content: rawErr || "Approval request failed. The token may have expired.",
          },
        ]);
      } finally {
        setBusy(false);
      }
    },
    [appendTurnResponse, buildHistory, busy, messages, mode, nextId, onDataChanged]
  );

  const handleDeepLinkClick = useCallback(
    (link: AgentDeepLink) => {
      const target = normalizeRoute(link.route);
      if (!target) return;
      if (target === "cases" && link.entityId && onOpenCase) {
        onOpenCase(link.entityId);
        return;
      }
      if (target === "trust" && link.entityId && onOpenChain) {
        onOpenChain(link.entityId);
        return;
      }
      onNavigate(target);
    },
    [onNavigate, onOpenCase, onOpenChain]
  );

  const handleStarterClick = useCallback(
    (starter: StarterPrompt) => {
      if (starter.suggestsFile && !attachedFile) {
        setInput(starter.prompt);
        textareaRef.current?.focus();
        fileInputRef.current?.click();
        return;
      }
      void submitPrompt(starter.prompt);
    },
    [attachedFile, submitPrompt]
  );

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void submitPrompt();
    }
  };

  const handleResetChat = () => {
    if (busy) return;
    setMessages([]);
    setInput("");
    setAttachedFile(null);
    setFileError(null);
    textareaRef.current?.focus();
  };

  const canSend = !busy && (input.trim().length > 0 || attachedFile !== null);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col bg-[var(--wb-surface)] text-[var(--wb-ink)]"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
      data-testid="agent-chat-panel"
    >
      {/* Compact top sub-bar: Mode switch + Tools pill + New Chat */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--wb-hairline)] bg-[var(--wb-surface)] px-3 py-1.5">
        <div
          role="group"
          aria-label="Agent execution mode"
          className="inline-flex shrink-0 items-center rounded-[4px] bg-[var(--wb-hover-fill)] p-0.5"
        >
          <button
            type="button"
            onClick={() => setMode("AGENT_CONFIRM_WRITES")}
            aria-pressed={mode === "AGENT_CONFIRM_WRITES"}
            className={`h-5 cursor-pointer rounded-[3px] px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              mode === "AGENT_CONFIRM_WRITES"
                ? "bg-[var(--wb-active-fill)] text-[var(--wb-ink)]"
                : "bg-transparent text-[var(--wb-ink-3)] hover:text-[var(--wb-ink)]"
            }`}
            title="Runs read-only checks automatically and pauses for approval before any write"
          >
            Agent
          </button>
          <button
            type="button"
            onClick={() => setMode("ASK_ONLY")}
            aria-pressed={mode === "ASK_ONLY"}
            className={`h-5 cursor-pointer rounded-[3px] px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              mode === "ASK_ONLY"
                ? "bg-[var(--wb-active-fill)] text-[var(--wb-ink)]"
                : "bg-transparent text-[var(--wb-ink-3)] hover:text-[var(--wb-ink)]"
            }`}
            title="Read-only answers; mutating actions stay proposed for manual review"
          >
            Ask Only
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setToolsOpen((prev) => !prev)}
            aria-expanded={toolsOpen}
            aria-controls="agent-tools-drawer"
            className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
              toolsOpen
                ? "bg-[var(--wb-accent-soft)] text-[var(--wb-accent-hover)]"
                : "bg-[var(--wb-hover-fill)] text-[var(--wb-ink-2)] hover:bg-[var(--wb-active-fill)] hover:text-[var(--wb-ink)]"
            }`}
          >
            <Wrench className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span>
              {toolsLoaded && !toolsUnavailable
                ? `${tools.length} tools`
                : "Tools"}
            </span>
          </button>

          <button
            type="button"
            onClick={handleResetChat}
            disabled={busy || (messages.length === 0 && !attachedFile && !input)}
            aria-label="New chat"
            title="New chat"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[4px] bg-transparent text-[var(--wb-ink-3)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Expandable RBAC-filtered Tools Drawer */}
      {toolsOpen && (
        <div
          id="agent-tools-drawer"
          aria-label="Available compliance tools"
          className="flex max-h-60 shrink-0 flex-col border-b border-[var(--wb-hairline)] bg-[var(--wb-surface-2)]"
        >
          <div className="flex items-center gap-2 border-b border-[var(--wb-hairline)] px-3 py-1.5">
            <Search className="h-3 w-3 shrink-0 text-[var(--wb-ink-3)]" aria-hidden="true" />
            <input
              type="text"
              value={toolSearch}
              onChange={(e) => setToolSearch(e.target.value)}
              placeholder="Filter available tools…"
              aria-label="Filter available tools"
              className="w-full bg-transparent text-[12px] text-[var(--wb-ink)] placeholder:text-[var(--wb-ink-3)] focus:outline-none"
            />
            {toolSearch && (
              <button
                type="button"
                onClick={() => setToolSearch("")}
                aria-label="Clear tool filter"
                className="cursor-pointer bg-transparent text-[var(--wb-ink-3)] hover:text-[var(--wb-ink)]"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>

          <div className="scroll-thin flex-1 overflow-y-auto px-3 py-2">
            {toolsUnavailable ? (
              <p className="text-[12px] text-[var(--wb-ink-3)]">
                Tools could not be loaded. Start the backend service (:8080) to inspect your role&apos;s tools.
              </p>
            ) : groupedTools.length === 0 ? (
              <p className="text-[12px] text-[var(--wb-ink-3)]">
                {tools.length === 0
                  ? "No tools reported for this session."
                  : `No tools match "${toolSearch}".`}
              </p>
            ) : (
              <div className="space-y-2.5">
                {groupedTools.map(([category, items]) => (
                  <div key={category}>
                    <div className="mb-1 text-[11px] font-medium text-[var(--wb-ink-3)]">
                      {category}
                    </div>
                    <ul className="divide-y divide-[var(--wb-hairline)]">
                      {items.map((tool) => (
                        <li key={tool.name} className="py-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <code className="text-[11px] font-medium text-[var(--wb-ink)]">
                              {tool.name}
                            </code>
                            <span
                              className={`shrink-0 rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] font-medium ${riskBadgeClasses(
                                tool.riskLevel
                              )}`}
                            >
                              {tool.riskLevel === "READ_ONLY" ? "READ_ONLY" : "WRITE"}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-snug text-[var(--wb-ink-2)]">
                            {tool.description}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Drag-and-drop visual overlay */}
      {isDragging && (
        <div className="pointer-events-none mx-3 mt-2 border-l-2 border-l-[var(--wb-accent)] bg-[var(--wb-accent-soft)] px-3 py-2 text-[12px] font-medium text-[var(--wb-ink)]">
          Drop a .pdf, .txt, or .csv file to attach it to your next prompt
        </div>
      )}

      {/* Conversation Stream */}
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        {messages.length === 0 ? (
          <div className="px-3.5 py-4">
            <div className="flex items-center gap-2 text-[var(--wb-ink)]">
              <Sparkles className="h-4 w-4 shrink-0 text-[var(--wb-accent)]" aria-hidden="true" />
              <h2 className="text-[13px] font-semibold">Compliance Agent</h2>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--wb-ink-2)]">
              Ask about rules, exceptions, or uploaded documents. Read-only checks run right away;
              changes pause for your approval.
            </p>

            {!backendOnline && (
              <p className="mt-2.5 border-l-2 border-l-[var(--wb-warn-border)] bg-[var(--wb-warn-bg)] px-2.5 py-1.5 text-[11px] text-[var(--wb-warn-ink)]">
                Backend service (:8080) looks offline. Start the server before sending live prompts.
              </p>
            )}

            <div className="mt-4">
              <div className="mb-1 text-[11px] font-medium text-[var(--wb-ink-3)]">
                Try asking
              </div>
              <div className="divide-y divide-[var(--wb-hairline)] border-t border-b border-[var(--wb-hairline)]">
                {STARTER_PROMPTS.map((starter) => (
                  <button
                    key={starter.id}
                    type="button"
                    onClick={() => handleStarterClick(starter)}
                    className="group flex w-full cursor-pointer items-center justify-between gap-2 bg-transparent py-2 text-left transition-colors hover:bg-[var(--wb-hover-fill)]"
                  >
                    <span className="min-w-0">
                      <span className="block text-[12px] font-medium text-[var(--wb-ink)] group-hover:text-[var(--wb-accent-hover)]">
                        {starter.label}
                      </span>
                      <span className="block text-[11px] text-[var(--wb-ink-3)]">
                        {starter.hint}
                      </span>
                    </span>
                    <ChevronRight
                      className="h-3.5 w-3.5 shrink-0 text-[var(--wb-ink-3)] group-hover:text-[var(--wb-accent)]"
                      aria-hidden="true"
                    />
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[var(--wb-hairline)]">
            {messages.map((msg) => {
              if (msg.role === "user") {
                return (
                  <div
                    key={msg.id}
                    className="border-l-2 border-l-[var(--wb-accent)] bg-[var(--wb-surface-2)] px-3.5 py-2.5"
                  >
                    <div className="text-[11px] font-medium text-[var(--wb-ink-3)]">You</div>
                    <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-[var(--wb-ink)]">
                      {msg.content}
                    </p>
                    {msg.attachmentName && (
                      <div className="mt-2 inline-flex items-center gap-1.5 rounded-[3px] bg-[var(--wb-active-fill)] px-2 py-0.5 font-mono text-[11px] text-[var(--wb-ink-2)]">
                        <FileText className="h-3 w-3 shrink-0 text-[var(--wb-accent)]" aria-hidden="true" />
                        <span>{msg.attachmentName}</span>
                      </div>
                    )}
                  </div>
                );
              }

              if (msg.role === "error") {
                return (
                  <div
                    key={msg.id}
                    role="alert"
                    className="border-l-2 border-l-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--wb-fail-ink)]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Agent error</span>
                    </div>
                    <p className="mt-1 text-[12px] leading-relaxed text-[var(--wb-ink)]">
                      {msg.content}
                    </p>
                    <div className="mt-2 flex items-center gap-2 text-[11px] text-[var(--wb-ink-2)]">
                      <span>Check that Spring Core (:8080) is running and try again.</span>
                      {msg.retryPrompt && (
                        <button
                          type="button"
                          onClick={() => void submitPrompt(msg.retryPrompt)}
                          disabled={busy}
                          className="cursor-pointer rounded-[3px] bg-[var(--wb-hover-fill)] px-2 py-0.5 font-medium text-[var(--wb-ink)] hover:bg-[var(--wb-active-fill)] disabled:opacity-40"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              const steps = msg.steps ?? [];
              const deepLinks = msg.deepLinks ?? [];
              const followUps = msg.suggestedFollowUps ?? [];
              const pending = msg.pendingApproval;
              const isHighImpact = pending?.riskLevel === "HIGH_IMPACT_WRITE";
              const decision = msg.approvalDecision ?? "pending";
              const decided = decision === "approved" || decision === "cancelled";

              return (
                <div key={msg.id} className="px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--wb-ink-3)]">
                    <span className="font-medium text-[var(--wb-ink-2)]">Agent</span>
                    {msg.modelUsed && (
                      <span className="font-mono text-[10px]">{msg.modelUsed}</span>
                    )}
                  </div>

                  {/* Collapsible Tool Traces */}
                  {steps.length > 0 && (
                    <div className="mt-2 divide-y divide-[var(--wb-hairline)] border-t border-b border-[var(--wb-hairline)]">
                      {steps.map((step, idx) => (
                        <details key={`${msg.id}-step-${idx}`} className="group py-1">
                          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-0.5 text-[11px] hover:bg-[var(--wb-hover-fill)]">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <ChevronRight
                                className="h-3 w-3 shrink-0 text-[var(--wb-ink-3)] transition-transform duration-150 group-open:rotate-90"
                                aria-hidden="true"
                              />
                              <code className="truncate font-medium text-[var(--wb-ink)]">
                                {step.toolName}
                              </code>
                              <span
                                className={`shrink-0 rounded-[3px] px-1 py-0.25 font-mono text-[10px] ${riskBadgeClasses(
                                  step.riskLevel
                                )}`}
                              >
                                {riskCategoryLabel(step.riskLevel)}
                              </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px]">
                              {step.ok ? (
                                <span className="inline-flex items-center gap-0.5 text-[var(--wb-pass-ink)]">
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                  ok
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-0.5 text-[var(--wb-fail-ink)]">
                                  <XCircle className="h-3 w-3" aria-hidden="true" />
                                  error
                                </span>
                              )}
                              <span className="text-[var(--wb-ink-3)]">{step.latencyMs}ms</span>
                            </span>
                          </summary>
                          <div className="mt-1.5 space-y-1.5 pl-4 pb-1">
                            <div>
                              <div className="text-[10px] font-medium text-[var(--wb-ink-3)]">
                                Arguments
                              </div>
                              <pre className="mt-0.5 overflow-x-auto bg-[var(--wb-input-bg)] p-2 font-mono text-[10.5px] leading-snug text-[var(--wb-ink-2)]">
                                {safeFormatJson(step.arguments)}
                              </pre>
                            </div>
                            {step.summary && (
                              <div>
                                <div className="text-[10px] font-medium text-[var(--wb-ink-3)]">
                                  Result summary
                                </div>
                                <p className="mt-0.5 text-[11px] leading-snug text-[var(--wb-ink-2)]">
                                  {step.summary}
                                </p>
                              </div>
                            )}
                          </div>
                        </details>
                      ))}
                    </div>
                  )}

                  {/* Assistant Answer */}
                  <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-[var(--wb-ink)]">
                    {msg.content}
                  </p>

                  {/* Signed Write-Approval Card (Single-axis semantic left rail) */}
                  {pending && (
                    <div
                      data-testid="approval-card"
                      className={`mt-3 border-l-2 bg-[var(--wb-surface-2)] px-3 py-2.5 ${
                        isHighImpact
                          ? "border-l-[var(--wb-fail-border)]"
                          : "border-l-[var(--wb-warn-border)]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--wb-ink)]">
                          {isHighImpact ? (
                            <ShieldAlert
                              className="h-3.5 w-3.5 shrink-0 text-[var(--wb-fail-ink)]"
                              aria-hidden="true"
                            />
                          ) : (
                            <ShieldCheck
                              className="h-3.5 w-3.5 shrink-0 text-[var(--wb-warn-ink)]"
                              aria-hidden="true"
                            />
                          )}
                          <span>Approval required</span>
                        </div>
                        <span
                          className={`shrink-0 rounded-[3px] px-1.5 py-0.5 font-mono text-[10px] font-medium ${riskBadgeClasses(
                            pending.riskLevel
                          )}`}
                        >
                          {riskCategoryLabel(pending.riskLevel)}
                        </span>
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                        <code className="font-semibold text-[var(--wb-ink)]">
                          {pending.toolName}
                        </code>
                        {pending.category && (
                          <span className="text-[var(--wb-ink-3)]">{pending.category}</span>
                        )}
                      </div>

                      {pending.reasoning && (
                        <p className="mt-1 text-[11.5px] leading-snug text-[var(--wb-ink-2)]">
                          {pending.reasoning}
                        </p>
                      )}

                      {pending.attachmentFilename && (
                        <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-[3px] bg-[var(--wb-active-fill)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--wb-ink-2)]">
                          <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>{pending.attachmentFilename}</span>
                        </div>
                      )}

                      <pre className="mt-2 overflow-x-auto bg-[var(--wb-input-bg)] p-2 font-mono text-[10.5px] leading-snug text-[var(--wb-ink-2)]">
                        {safeFormatJson(pending.arguments)}
                      </pre>

                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={decided || decision === "submitting" || busy}
                          onClick={() => void handleApprovalDecision(msg.id, pending, true)}
                          className="inline-flex h-7 cursor-pointer items-center justify-center rounded-[4px] bg-[var(--wb-accent)] px-2.5 text-[11.5px] font-medium text-[var(--wb-accent-ink)] hover:bg-[var(--wb-accent-btn-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {decision === "submitting" ? "Working…" : "Approve & Execute"}
                        </button>
                        <button
                          type="button"
                          disabled={decided || decision === "submitting" || busy}
                          onClick={() => void handleApprovalDecision(msg.id, pending, false)}
                          className="inline-flex h-7 cursor-pointer items-center justify-center rounded-[4px] bg-[var(--wb-hover-fill)] px-2.5 text-[11.5px] font-medium text-[var(--wb-ink-2)] hover:bg-[var(--wb-active-fill)] hover:text-[var(--wb-ink)] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          Cancel
                        </button>
                        {decision === "approved" && (
                          <span className="text-[11px] font-medium text-[var(--wb-pass-ink)]">
                            Approved and executed
                          </span>
                        )}
                        {decision === "cancelled" && (
                          <span className="text-[11px] font-medium text-[var(--wb-ink-3)]">
                            Cancelled
                          </span>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Clickable Deep-Link Chips */}
                  {deepLinks.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {deepLinks.map((link, idx) => (
                        <button
                          key={`${msg.id}-link-${idx}`}
                          type="button"
                          onClick={() => handleDeepLinkClick(link)}
                          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[3px] bg-[var(--wb-accent-soft)] px-2 text-[11px] font-medium text-[var(--wb-accent-hover)] transition-colors hover:bg-[var(--wb-active-fill)] hover:text-[var(--wb-ink)]"
                        >
                          <span>{link.label}</span>
                          <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Suggested Follow-Up Chips */}
                  {followUps.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {followUps.map((followUp, idx) => (
                        <button
                          key={`${msg.id}-fu-${idx}`}
                          type="button"
                          disabled={busy}
                          onClick={() => void submitPrompt(followUp)}
                          className="cursor-pointer rounded-[3px] bg-[var(--wb-hover-fill)] px-2 py-1 text-left text-[11px] text-[var(--wb-ink-2)] transition-colors hover:bg-[var(--wb-active-fill)] hover:text-[var(--wb-ink)] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {followUp}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {busy && (
              <div className="px-3.5 py-2.5 text-[12px] text-[var(--wb-ink-3)]">
                Working through compliance tools…
              </div>
            )}
          </div>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Composer Footer */}
      <div className="shrink-0 border-t border-[var(--wb-hairline)] bg-[var(--wb-surface-2)] p-2.5">
        {fileError && (
          <div
            role="alert"
            className="mb-2 flex items-start justify-between gap-2 border-l-2 border-l-[var(--wb-fail-border)] bg-[var(--wb-fail-bg)] px-2.5 py-1.5 text-[11px] text-[var(--wb-fail-ink)]"
          >
            <span>{fileError}</span>
            <button
              type="button"
              onClick={() => setFileError(null)}
              aria-label="Dismiss file error"
              className="cursor-pointer bg-transparent text-[var(--wb-ink-3)] hover:text-[var(--wb-ink)]"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        )}

        {attachedFile && (
          <div className="mb-2 flex items-center justify-between gap-2 bg-[var(--wb-active-fill)] px-2.5 py-1 text-[11px] text-[var(--wb-ink)]">
            <span className="flex min-w-0 items-center gap-1.5 font-mono">
              <FileText className="h-3 w-3 shrink-0 text-[var(--wb-accent)]" aria-hidden="true" />
              <span className="truncate">{attachedFile.name}</span>
              <span className="shrink-0 text-[var(--wb-ink-3)]">
                ({formatFileSize(attachedFile.size)})
              </span>
            </span>
            <button
              type="button"
              onClick={() => setAttachedFile(null)}
              aria-label="Remove attachment"
              title="Remove attachment"
              className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[3px] bg-transparent text-[var(--wb-ink-3)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.txt,.csv,application/pdf,text/plain,text/csv"
          aria-label="Attach document file"
          className="sr-only"
          onChange={(e) => {
            const picked = e.target.files?.[0] ?? null;
            handleSelectFile(picked);
            e.target.value = "";
          }}
        />

        <div className="wb-input flex flex-col rounded-[4px]">
          <textarea
            ref={textareaRef}
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            placeholder="Ask the compliance agent or drop .pdf, .txt, .csv…"
            aria-label="Message compliance agent"
            disabled={busy}
            className="w-full resize-none bg-transparent px-2.5 pt-2 pb-1 text-[12.5px] leading-snug text-[var(--wb-ink)] placeholder:text-[var(--wb-ink-3)] focus:outline-none disabled:opacity-55"
          />

          <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
                aria-label="Attach file"
                title="Attach .pdf, .txt, or .csv (max 15 MiB)"
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-[4px] bg-transparent text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="text-[10.5px] text-[var(--wb-ink-3)]">
                Enter sends, Shift+Enter newline
              </span>
            </div>

            <button
              type="button"
              onClick={() => void submitPrompt()}
              disabled={!canSend}
              aria-label="Send to agent"
              title="Send message"
              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[4px] bg-[var(--wb-accent)] px-2 text-[11px] font-medium text-[var(--wb-accent-ink)] hover:bg-[var(--wb-accent-btn-hover)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Send className="h-3 w-3" aria-hidden="true" />
              <span>Send</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
