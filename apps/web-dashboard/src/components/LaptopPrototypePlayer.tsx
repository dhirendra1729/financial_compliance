import { useEffect, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  FileText,
  FlaskConical,
  MessageSquare,
  MousePointer2,
  Pause,
  Play,
  Scale,
  ShieldCheck,
  XCircle,
} from "lucide-react";

const TOTAL_DURATION_MS = 14000;
const TICK_MS = 50;

interface SceneMeta {
  id: string;
  tab: "rules" | "docs" | "qa" | "health";
  label: string;
  title: string;
  highlight: string;
  startMs: number;
  endMs: number;
}

const SCENES: SceneMeta[] = [
  {
    id: "compile",
    tab: "rules",
    label: "1. Compile Rule",
    title: "Rules & Approval Gate",
    highlight: "Approval Gate",
    startMs: 0,
    endMs: 3500,
  },
  {
    id: "audit",
    tab: "docs",
    label: "2. Audit KFS",
    title: "Document Audits",
    highlight: "Audits",
    startMs: 3500,
    endMs: 7000,
  },
  {
    id: "chat",
    tab: "qa",
    label: "3. Policy Chat",
    title: "Policy & Rules Chat",
    highlight: "Chat",
    startMs: 7000,
    endMs: 10500,
  },
  {
    id: "health",
    tab: "health",
    label: "4. Health & API",
    title: "System Health & Engine",
    highlight: "Health",
    startMs: 10500,
    endMs: 14000,
  },
];

function formatClock(ms: number): string {
  const sec = Math.min(14, Math.floor(ms / 1000));
  return `00:${String(sec).padStart(2, "0")}`;
}

function getCursorPose(elapsedMs: number): { x: number; y: number; clicking: boolean } {
  if (elapsedMs < 1100) return { x: 40, y: 74, clicking: elapsedMs > 820 };
  if (elapsedMs < 2450) return { x: 79, y: 54, clicking: elapsedMs > 2050 && elapsedMs < 2400 };
  if (elapsedMs < 3500) return { x: 11, y: 40, clicking: elapsedMs > 3250 };
  if (elapsedMs < 5100) return { x: 44, y: 69, clicking: elapsedMs > 4750 && elapsedMs < 5080 };
  if (elapsedMs < 7000) return { x: 11, y: 49, clicking: elapsedMs > 6750 };
  if (elapsedMs < 8900) return { x: 84, y: 86, clicking: elapsedMs > 8550 && elapsedMs < 8880 };
  if (elapsedMs < 10500) return { x: 11, y: 58, clicking: elapsedMs > 10250 };
  if (elapsedMs < 12600) return { x: 82, y: 15, clicking: elapsedMs > 12250 && elapsedMs < 12580 };
  return { x: 64, y: 62, clicking: false };
}

export function LaptopPrototypePlayer({
  onLaunchSandbox,
}: {
  onLaunchSandbox?: () => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [playing, setPlaying] = useState(() => {
    if (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return false;
    }
    return true;
  });
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => setInView(entry.isIntersecting));
      },
      { threshold: 0.15 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!playing || !inView) return;
    const id = window.setInterval(() => {
      setElapsedMs((prev) => (prev + TICK_MS) % TOTAL_DURATION_MS);
    }, TICK_MS);
    return () => window.clearInterval(id);
  }, [playing, inView]);

  const activeScene =
    SCENES.find((s) => elapsedMs >= s.startMs && elapsedMs < s.endMs) ?? SCENES[0];
  const cursor = getCursorPose(elapsedMs);
  const progressPct = (elapsedMs / TOTAL_DURATION_MS) * 100;

  // Scene sub-states synced to elapsedMs for crisp live-demo progression
  const draftQueued = elapsedMs >= 950 && elapsedMs < 3500;
  const draftApproved = elapsedMs >= 2150 && elapsedMs < 3500;
  const auditVerdictReady = elapsedMs >= 4900 && elapsedMs < 7000;
  const chatReplyOneReady = elapsedMs >= 7450 && elapsedMs < 10500;
  const chatFollowupSent = elapsedMs >= 8700 && elapsedMs < 10500;
  const chatReplyTwoReady = elapsedMs >= 9350 && elapsedMs < 10500;
  const byokSwitched = elapsedMs >= 12350;

  const hIdx = activeScene.title.indexOf(activeScene.highlight);
  const titlePrefix = hIdx >= 0 ? activeScene.title.slice(0, hIdx) : activeScene.title;
  const titleMark = hIdx >= 0 ? activeScene.highlight : "";
  const titleSuffix =
    hIdx >= 0 ? activeScene.title.slice(hIdx + activeScene.highlight.length) : "";

  return (
    <div ref={containerRef} className="relative z-30 mx-auto max-w-[960px] px-4 sm:px-8">
      {/* Precision Machined Laptop Lid & Display Bezel */}
      <div className="rounded-t-[22px] border border-slate-300/90 bg-gradient-to-b from-slate-800 via-slate-900 to-slate-950 p-2 shadow-[0_32px_85px_-20px_rgba(15,23,42,0.48)] sm:rounded-t-[28px] sm:p-3.5">
        {/* Centered Camera Notch Pill */}
        <div className="mx-auto mb-1.5 flex h-3 w-24 items-center justify-center rounded-b-lg bg-slate-950 sm:mb-2 sm:w-28">
          <span
            className="h-1.5 w-1.5 rounded-full bg-blue-400/75 ring-1 ring-slate-700"
            aria-hidden="true"
          />
        </div>

        {/* Live 14-Second Prototype Viewport */}
        <div
          role="region"
          aria-label="14-second interactive prototype demonstration inside laptop screen"
          className="relative aspect-[16/10] w-full overflow-hidden rounded-[10px] border border-slate-800 bg-[#F8FAFC] text-left select-none sm:rounded-[14px]"
        >
          <div className="flex h-full w-full">
            {/* Miniature Workbench Sidebar */}
            <aside className="hidden w-[168px] shrink-0 flex-col justify-between border-r border-slate-200 bg-[#F1F5F9] p-3 md:flex">
              <div>
                <div className="flex items-center gap-2 pb-3">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#1D4ED8] text-white">
                    <Scale className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <div className="leading-tight">
                    <span className="block text-[11px] font-extrabold text-slate-900">
                      Code-as-Auditor
                    </span>
                    <span className="block text-[9px] font-medium text-slate-500">
                      Verification Suite
                    </span>
                  </div>
                </div>

                <p className="mb-1 px-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                  Workspace
                </p>
                <div className="space-y-1">
                  {[
                    { id: "rules", label: "Rules & Queue", icon: Scale },
                    { id: "docs", label: "Document Audits", icon: FileText },
                    { id: "qa", label: "Employee Q&A", icon: MessageSquare },
                    { id: "health", label: "Health", icon: Activity },
                  ].map((item) => {
                    const Icon = item.icon;
                    const active = activeScene.tab === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-[10px] font-semibold transition-colors ${
                          active
                            ? "border border-slate-200 bg-white font-bold text-[#1D4ED8] shadow-2xs"
                            : "text-slate-600"
                        }`}
                      >
                        <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="truncate">{item.label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {onLaunchSandbox && (
                <button
                  type="button"
                  onClick={onLaunchSandbox}
                  className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-blue-200 bg-[#EFF6FF] px-2.5 py-1.5 text-[10px] font-bold text-[#1D4ED8] hover:bg-blue-100"
                >
                  <span className="flex items-center gap-1.5">
                    <FlaskConical className="h-3 w-3" aria-hidden="true" />
                    <span>Rule Sandbox</span>
                  </span>
                  <span>→</span>
                </button>
              )}
            </aside>

            {/* Right Main Screen Stage */}
            <div className="flex min-w-0 flex-1 flex-col">
              {/* Clean Top Header Bar (Matches Redesigned Workbench) */}
              <div className="flex items-center justify-between border-b border-slate-200 bg-white px-3 py-2 sm:px-5 sm:py-2.5">
                <p className="text-xs font-extrabold tracking-tight text-slate-900 sm:text-sm">
                  {titlePrefix}
                  {titleMark && <span className="ft-heading-mark">{titleMark}</span>}
                  {titleSuffix}
                </p>

                <div className="flex items-center gap-1.5">
                  <div className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 p-0.5 text-[9px] font-bold sm:text-[10px]">
                    <span
                      className={`rounded-full px-2 py-0.5 transition ${
                        !byokSwitched
                          ? "bg-[#1D4ED8] text-white"
                          : "text-slate-600"
                      }`}
                    >
                      Local LLM
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 transition ${
                        byokSwitched
                          ? "bg-[#1D4ED8] text-white"
                          : "text-slate-600"
                      }`}
                    >
                      API Key
                    </span>
                  </div>
                  <span className="hidden rounded-full bg-[#1D4ED8] px-2.5 py-1 text-[9px] font-bold text-white sm:inline-block">
                    + Load Rule Packs
                  </span>
                </div>
              </div>

              {/* Active Scene Canvas */}
              <div className="flex-1 overflow-hidden p-3 sm:p-4">
                {activeScene.tab === "rules" && (
                  <div className="grid h-full grid-cols-1 gap-3 sm:grid-cols-12">
                    <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-3 sm:col-span-6">
                      <div>
                        <p className="text-[11px] font-extrabold text-slate-900 sm:text-xs">
                          Compile &amp; <span className="ft-heading-mark">Queue Rule</span>
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1">
                          <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[9px] font-semibold text-slate-700">
                            + RBI KFS 2025
                          </span>
                          <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[9px] font-semibold text-slate-700">
                            + MH_MLA_2014
                          </span>
                        </div>
                        <div className="mt-2.5 rounded-lg border border-slate-200 bg-[#F8FAFC] p-2">
                          <p className="font-mono text-[9px] font-bold text-slate-500">
                            CUSTOM_RATE_CAP_2026 · Circular Sec 4
                          </p>
                          <p className="mt-1 text-[10px] font-medium leading-snug text-slate-800 sm:text-[11px]">
                            Stated APR for retail borrowers shall not exceed{" "}
                            <strong className="text-[#1D4ED8]">24.0%</strong> simple interest per
                            annum.
                          </p>
                        </div>
                      </div>
                      <div className="mt-2 flex justify-end">
                        <span
                          className={`rounded-full px-3 py-1 text-[10px] font-bold transition ${
                            draftQueued
                              ? "bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-blue-300"
                              : "bg-[#1D4ED8] text-white"
                          }`}
                        >
                          {draftQueued ? "Compiled AST ✓" : "Compile & Queue Draft"}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-3 sm:col-span-6">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] font-extrabold text-slate-900 sm:text-xs">
                          Pending Review Gate ({draftQueued && !draftApproved ? 1 : 0})
                        </p>
                        <span className="font-mono text-[9px] font-bold text-slate-500">
                          compliance-officer-1
                        </span>
                      </div>

                      {!draftQueued ? (
                        <div className="mt-3 flex flex-1 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-[#F8FAFC] p-3 text-center text-[10px] font-medium text-slate-500">
                          Compiling circular clause into verified RuleNode AST…
                        </div>
                      ) : (
                        <div
                          className={`mt-2.5 rounded-lg border p-2.5 transition-all ${
                            draftApproved
                              ? "border-[#A7F3D0] bg-[#ECFDF5]"
                              : "border-amber-200 bg-[#FFFBEB]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[10px] font-bold text-slate-900">
                              CUSTOM_RATE_CAP_2026
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 font-mono text-[9px] font-bold ${
                                draftApproved
                                  ? "bg-[#059669] text-white"
                                  : "bg-[#F59E0B] text-white"
                              }`}
                            >
                              {draftApproved ? "ACTIVE" : "REVIEW_PENDING"}
                            </span>
                          </div>
                          <p className="mt-1 font-mono text-[9px] text-slate-600">
                            DECIMAL_CMP(stated_apr_pct LTE 24.0) · Parity: 100%
                          </p>
                          <div className="mt-2.5 flex justify-end">
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[9px] font-bold ${
                                draftApproved
                                  ? "bg-white text-[#065F46]"
                                  : "bg-[#1D4ED8] text-white"
                              }`}
                            >
                              {draftApproved ? "Approved & Cached ✓" : "Approve & Activate"}
                            </span>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeScene.tab === "docs" && (
                  <div className="grid h-full grid-cols-1 gap-3 sm:grid-cols-12">
                    <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-3 sm:col-span-5">
                      <div>
                        <p className="text-[11px] font-extrabold text-slate-900 sm:text-xs">
                          Loan Packet · NBFC-DEMO-1
                        </p>
                        <div className="mt-2 space-y-1.5 rounded-lg border border-slate-200 bg-[#F8FAFC] p-2.5 font-mono text-[10px] text-slate-700">
                          <p>
                            stated_apr_pct: <strong className="text-[#DC2626]">26.5%</strong>
                          </p>
                          <p>processing_fee_pct: 1.5%</p>
                          <p>penal_capitalized: false</p>
                        </div>
                      </div>
                      <div className="mt-2 flex justify-end">
                        <span className="rounded-full bg-[#1D4ED8] px-3 py-1 text-[10px] font-bold text-white">
                          {auditVerdictReady ? "Audit Complete" : "Run Document Audit"}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-3 sm:col-span-7">
                      <div className="flex items-center justify-between">
                        <p className="text-[11px] font-extrabold text-slate-900 sm:text-xs">
                          Compliance Findings
                        </p>
                        {auditVerdictReady && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF2F2] px-2.5 py-0.5 font-mono text-[9px] font-bold text-[#991B1B] ring-1 ring-[#FECACA]">
                            <XCircle className="h-3 w-3" aria-hidden="true" />
                            FAIL · RATE CAP BREACH
                          </span>
                        )}
                      </div>

                      {!auditVerdictReady ? (
                        <div className="mt-3 flex flex-1 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-[#F8FAFC] p-3 text-[10px] font-medium text-slate-500">
                          Extracting verified quotes &amp; evaluating BigDecimal AST…
                        </div>
                      ) : (
                        <div className="mt-2.5 space-y-2">
                          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2.5 text-[10px]">
                            <p className="font-bold text-[#991B1B]">
                              RBI_KFS_2025 · Rule c1 Failed
                            </p>
                            <p className="mt-0.5 font-mono text-[9px] text-slate-700">
                              Observed 26.50 &gt; Expected max 24.00 (+2.50% over statutory cap)
                            </p>
                          </div>
                          <div className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] p-2 text-[10px]">
                            <p className="flex items-center gap-1 font-bold text-[#065F46]">
                              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                              Processing Fee &amp; Penal Disclosure Verified (PASS)
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {activeScene.tab === "qa" && (
                  <div className="flex h-full flex-col justify-between rounded-xl border border-slate-200 bg-white p-3">
                    <div className="space-y-2 overflow-hidden">
                      <div className="flex justify-end">
                        <div className="rounded-xl rounded-br-xs bg-[#1D4ED8] px-3 py-1.5 text-[10px] font-medium text-white sm:text-[11px]">
                          What does RBI require for penal charges?
                        </div>
                      </div>

                      {chatReplyOneReady && (
                        <div className="max-w-[88%] rounded-xl rounded-bl-xs border border-slate-200 bg-[#F8FAFC] px-3 py-2 text-[10px] font-medium text-slate-800 sm:text-[11px]">
                          Penal charges must be disclosed upfront in the Key Facts Statement and{" "}
                          <strong>never capitalized</strong> onto loan principal.{" "}
                          <span className="rounded border border-blue-200 bg-[#EFF6FF] px-1 font-mono text-[9px] font-bold text-[#1D4ED8]">
                            [1]
                          </span>
                        </div>
                      )}

                      {chatFollowupSent && (
                        <div className="flex justify-end">
                          <div className="rounded-xl rounded-br-xs bg-[#1D4ED8] px-3 py-1.5 text-[10px] font-medium text-white sm:text-[11px]">
                            Summarize that in one short line.
                          </div>
                        </div>
                      )}

                      {chatReplyTwoReady && (
                        <div className="max-w-[88%] rounded-xl rounded-bl-xs border border-slate-200 bg-[#F8FAFC] px-3 py-2 text-[10px] font-medium text-slate-800 sm:text-[11px]">
                          Disclose exact default fee rates inside the KFS and avoid compounding them.{" "}
                          <span className="font-mono text-[9px] text-slate-500">· 2.1s warm chat</span>
                        </div>
                      )}
                    </div>

                    <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-200 bg-[#F8FAFC] px-2.5 py-1.5">
                      <span className="flex-1 truncate text-[10px] text-slate-500">
                        {chatFollowupSent
                          ? "Full chat memory active across all turns…"
                          : "Summarize that in one short line."}
                      </span>
                      <span className="rounded-full bg-[#1D4ED8] px-2.5 py-0.5 text-[9px] font-bold text-white">
                        Send
                      </span>
                    </div>
                  </div>
                )}

                {activeScene.tab === "health" && (
                  <div className="flex h-full flex-col justify-between gap-2.5">
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                      {[
                        { name: "Spring Core", state: "UP", sub: ":8080 · Flyway v10" },
                        { name: "PostgreSQL", state: "UP", sub: "pgvector + FORCE RLS" },
                        {
                          name: "Python AI / Z3",
                          state: "UP",
                          sub: byokSwitched ? "BYOK API Key" : "qwen2.5:7b · local",
                        },
                        { name: "Tessera Log", state: "ONLINE", sub: "Merkle Tree #51" },
                      ].map((svc) => (
                        <div
                          key={svc.name}
                          className="rounded-xl border border-slate-200 bg-white p-2.5"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[10px] font-extrabold text-slate-900">
                              {svc.name}
                            </span>
                            <span className="rounded-full bg-[#ECFDF5] px-1.5 py-0.5 font-mono text-[8px] font-bold text-[#065F46]">
                              {svc.state}
                            </span>
                          </div>
                          <p className="mt-1.5 font-mono text-[9px] text-slate-600">{svc.sub}</p>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-1 flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3">
                      <div>
                        <p className="flex items-center gap-1.5 text-[11px] font-extrabold text-slate-900 sm:text-xs">
                          <ShieldCheck className="h-4 w-4 text-[#059669]" aria-hidden="true" />
                          <span>
                            {byokSwitched
                              ? "External BYOK Vault Active (AES-256-GCM)"
                              : "Air-Gapped Local Engine Verified"}
                          </span>
                        </p>
                        <p className="mt-0.5 font-mono text-[9px] text-slate-600 sm:text-[10px]">
                          Active Rules: 9 · Approval Gate: 0 · Verified Chains: 51 · Tessera Root:
                          abaf7046…
                        </p>
                      </div>
                      <span className="rounded-full border border-blue-200 bg-[#EFF6FF] px-3 py-1 font-mono text-[9px] font-bold text-[#1D4ED8]">
                        {byokSwitched ? "OPEN_AI / ANTHROPIC / GEMINI" : "OLLAMA WARM (2.1s)"}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Animated Demo Pointer Cursor */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute z-30 transition-all duration-700 ease-out"
            style={{
              left: `${cursor.x}%`,
              top: `${cursor.y}%`,
              transform: cursor.clicking ? "scale(0.86)" : "scale(1)",
            }}
          >
            {cursor.clicking && (
              <span className="absolute -top-2 -left-2 h-7 w-7 animate-ping rounded-full bg-[#1D4ED8]/35" />
            )}
            <MousePointer2 className="h-5 w-5 fill-[#1D4ED8] text-white drop-shadow-md" />
          </div>
        </div>
      </div>

      {/* Machined Aluminum Laptop Base Deck & Hinge Notch */}
      <div className="-mx-2.5 h-3.5 rounded-t-[3px] rounded-b-[14px] border border-slate-300 bg-gradient-to-b from-slate-100 via-slate-300 to-slate-400 shadow-[0_20px_40px_-10px_rgba(15,23,42,0.38)] sm:-mx-6 sm:h-5 sm:rounded-b-[18px]">
        <div className="mx-auto h-1.5 w-20 rounded-b-full bg-slate-500/45 sm:h-2 sm:w-28" />
      </div>

      {/* Interactive Video Playback Controls (14-Second Walkthrough) */}
      <div className="mx-auto mt-4 flex max-w-[760px] flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 px-3.5 py-2.5 shadow-sm backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setPlaying((p) => !p)}
            aria-label={playing ? "Pause prototype video" : "Play prototype video"}
            className="inline-flex min-h-[36px] min-w-[36px] cursor-pointer items-center justify-center rounded-full bg-[#1D4ED8] text-white transition hover:bg-[#1E40AF]"
          >
            {playing ? (
              <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5 translate-x-[0.5px]" aria-hidden="true" />
            )}
          </button>
          <span className="font-mono text-[11px] font-bold text-slate-700 tabular-nums">
            {formatClock(elapsedMs)} / 00:14
          </span>
        </div>

        <div className="flex flex-1 flex-wrap items-center justify-center gap-1.5">
          {SCENES.map((scene) => {
            const isActive = scene.id === activeScene.id;
            return (
              <button
                key={scene.id}
                type="button"
                onClick={() => {
                  setElapsedMs(scene.startMs + 150);
                  setPlaying(true);
                }}
                className={`min-h-[32px] cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-bold transition ${
                  isActive
                    ? "bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-blue-200"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                {scene.label}
              </button>
            );
          })}
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-[#1D4ED8] transition-[width] duration-75"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}

