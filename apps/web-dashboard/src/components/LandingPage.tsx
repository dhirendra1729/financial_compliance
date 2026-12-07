import { useState } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Database,
  FileSearch,
  GitCompare,
  Lock,
  MessageSquare,
  Scale,
  ShieldCheck,
} from "lucide-react";
import type { TabId } from "./ui";

interface LandingPageProps {
  onNavigate: (tab: TabId) => void;
  activeRulesCount?: number;
  tesseraTreeSize?: number | null;
}

interface ClauseExample {
  id: string;
  label: string;
  lawTag: string;
  officialText: string;
  plainQuestion: string;
  verdict: "PASS" | "INDETERMINATE" | "FAIL";
  verdictLabel: string;
  verdictSummary: string;
  safeguardNote: string;
}

const CLAUSE_EXAMPLES: ClauseExample[] = [
  {
    id: "kfs-penal",
    label: "Late Fee Disclosure",
    lawTag: "RBI Key Facts Statement Rules · Rule 03",
    officialText:
      "Penal charges for default shall not be capitalised and the exact quantum or rate must be stated upfront inside the Key Facts Statement rather than hidden in annexures.",
    plainQuestion:
      "Does this loan sheet show the exact late fee upfront and keep it separate from compounding interest?",
    verdict: "PASS",
    verdictLabel: "PASS",
    verdictSummary:
      "Late fee (2.0% flat) is printed clearly upfront and excluded from interest compounding.",
    safeguardNote: "Checked by exact math rules, never AI guesswork.",
  },
  {
    id: "mh-cap",
    label: "Interest Cap Check",
    lawTag: "Maharashtra Money-Lending Act · Sec 31",
    officialText:
      "No licensed money-lender shall recover simple interest exceeding 18.0% per annum on unsecured retail credit facilities issued within Maharashtra jurisdiction.",
    plainQuestion:
      "When a borrower is in Maharashtra, does the contract rate stay at or below 18.0% simple interest?",
    verdict: "FAIL",
    verdictLabel: "FAIL",
    verdictSummary:
      "Contract states 21.5% annual simple interest for a Maharashtra borrower, exceeding the 18.0% ceiling.",
    safeguardNote: "Exact decimal math catches the 3.5% overcharge and prints the law clause.",
  },
  {
    id: "missing-proof",
    label: "Missing Signature or Quote",
    lawTag: "Fail-Closed Safety Rule",
    officialText:
      "Every automated evaluation requires verified disbursement figures, applicable state jurisdiction, and an explicit statutory citation before issuing a compliance pass.",
    plainQuestion:
      "What happens if an uploaded PDF is missing its monthly installment figure or tries tricky wording?",
    verdict: "INDETERMINATE",
    verdictLabel: "REVIEW NEEDED",
    verdictSummary:
      "Evaluation pauses safely, lists the missing monthly installment (EMI) figure, and routes the file to a human reviewer.",
    safeguardNote: "Missing evidence or unverified numbers never receive a silent pass.",
  },
];

const WORKSPACE_CARDS: Array<{
  tab: TabId;
  title: string;
  plainSummary: string;
  icon: typeof Scale;
}> = [
  {
    tab: "rules",
    title: "Rules & Approval Queue",
    plainSummary:
      "Turn official rule PDFs into plain checks and hold new drafts for human sign-off before going live.",
    icon: Scale,
  },
  {
    tab: "docs",
    title: "Document Audits",
    plainSummary:
      "Check any single loan sheet or Key Facts Statement line by line with clear reasons for every result.",
    icon: FileSearch,
  },
  {
    tab: "batches",
    title: "Spreadsheet Batch Checks",
    plainSummary:
      "Match messy spreadsheet columns once and check thousands of customer records accurately together.",
    icon: Database,
  },
  {
    tab: "diff",
    title: "Rule Updates & Conflict Check",
    plainSummary:
      "Compare older rules against updated versions side by side and catch contradictions before publishing.",
    icon: GitCompare,
  },
  {
    tab: "qa",
    title: "Staff Policy Q&A",
    plainSummary:
      "Ask everyday questions in plain words and get answers tied directly to active, date-verified rules.",
    icon: MessageSquare,
  },
  {
    tab: "trust",
    title: "Privacy Vault & Audit Log",
    plainSummary:
      "Store private customer details behind erasable locks while keeping tamper-proof public audit receipts.",
    icon: ShieldCheck,
  },
];

function BrandEmblem() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.1" aria-hidden="true">
      <circle cx="8" cy="16" r="2.5" />
      <circle cx="16" cy="8" r="2.5" />
      <path d="M9.8 14.2 14.2 9.8" />
      <path d="M16 10.5v5a2 2 0 0 1-2 2h-1" />
    </svg>
  );
}

export function LandingPage({
  onNavigate,
  activeRulesCount = 0,
  tesseraTreeSize = null,
}: LandingPageProps) {
  const [selectedExampleId, setSelectedExampleId] = useState<string>(CLAUSE_EXAMPLES[0].id);
  const currentExample =
    CLAUSE_EXAMPLES.find((ex) => ex.id === selectedExampleId) ?? CLAUSE_EXAMPLES[0];

  const verdictBadgeClass =
    currentExample.verdict === "PASS"
      ? "bg-(--sage-pass-tint) text-(--sage-pass)"
      : currentExample.verdict === "FAIL"
        ? "bg-(--brick-fail-tint) text-(--brick-fail)"
        : "bg-(--amber-warn-tint) text-(--amber-warn)";

  return (
    <div className="min-h-dvh px-0 py-0 sm:px-6 sm:py-6">
      <div className="mx-auto max-w-[1320px] overflow-hidden rounded-none bg-white shadow-none sm:rounded-[28px] sm:shadow-[0_28px_72px_-22px_rgba(25,35,28,0.12)]">
        {/* Centered Floating Navigation Pill (Single-Row Responsive Header) */}
        <div className="px-4 pt-4 sm:px-10 sm:pt-6">
          <header className="mx-auto flex max-w-[820px] items-center justify-between gap-2 rounded-2xl bg-white px-3 py-1.5 shadow-[0_8px_28px_-8px_rgba(25,35,28,0.10)] sm:rounded-[18px] sm:px-4 sm:py-2">
            <a
              href="#overview"
              className="inline-flex min-h-[44px] min-w-0 items-center gap-2 rounded-xl px-1 text-[15px] font-semibold tracking-tight text-(--ink-pine)"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#3d5245] text-white">
                <BrandEmblem />
              </span>
              <span className="truncate">Code-as-Auditor</span>
            </a>

            <nav aria-label="Landing sections" className="hidden items-center gap-6 md:flex">
              <a
                href="#overview"
                className="signal-transition inline-flex min-h-[44px] items-center text-sm font-medium text-[#36473d] hover:text-(--ink-pine)"
              >
                Overview
              </a>
              <a
                href="#how-it-works"
                className="signal-transition inline-flex min-h-[44px] items-center text-sm font-medium text-[#36473d] hover:text-(--ink-pine)"
              >
                How It Works
              </a>
              <a
                href="#workspaces"
                className="signal-transition inline-flex min-h-[44px] items-center text-sm font-medium text-[#36473d] hover:text-(--ink-pine)"
              >
                Workspaces
              </a>
              <a
                href="#privacy"
                className="signal-transition inline-flex min-h-[44px] items-center text-sm font-medium text-[#36473d] hover:text-(--ink-pine)"
              >
                Privacy
              </a>
            </nav>

            <button
              type="button"
              onClick={() => onNavigate("rules")}
              className="signal-transition inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-(--ink-pine) px-3.5 py-2 text-sm font-semibold text-white hover:bg-(--ink-pine-hover) sm:px-4"
            >
              <span className="sm:hidden">Open App</span>
              <span className="hidden sm:inline">Open Workbench</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </header>

          {/* Compact Single-Row Section Links on Mobile (< md) */}
          <nav
            aria-label="Mobile section navigation"
            className="mt-2 flex items-center justify-center gap-4 overflow-x-auto px-1 text-[13.5px] font-medium text-[#3c4f43] md:hidden"
          >
            <a href="#how-it-works" className="inline-flex min-h-[44px] shrink-0 items-center hover:text-(--ink-pine)">
              How It Works
            </a>
            <a href="#workspaces" className="inline-flex min-h-[44px] shrink-0 items-center hover:text-(--ink-pine)">
              Workspaces
            </a>
            <a href="#privacy" className="inline-flex min-h-[44px] shrink-0 items-center hover:text-(--ink-pine)">
              Privacy
            </a>
          </nav>
        </div>

        {/* Hero Section + Lower Workbench Showcase Tray */}
        <main>
          <section id="overview" className="landing-enter px-5 pt-6 sm:px-12 sm:pt-9 lg:px-16">
            <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[1.08fr_0.92fr] lg:gap-12">
              <div>
                <h1 className="max-w-[540px] text-balance text-[2.25rem] font-bold leading-[1.08] tracking-[-0.03em] text-(--ink-pine) sm:text-[3.0rem] lg:text-[3.35rem]">
                  Plain-English Checks
                  <br />
                  <span className="zova-highlight inline-block px-1.5">for Modern Rules</span>
                </h1>

                <div className="mt-6 flex flex-wrap items-center gap-3.5">
                  <button
                    id="hero-primary-cta"
                    type="button"
                    onClick={() => onNavigate("rules")}
                    className="signal-transition inline-flex min-h-[46px] cursor-pointer items-center gap-2.5 rounded-xl bg-(--ink-pine) px-6 py-3 text-[15px] font-semibold text-white shadow-sm hover:bg-(--ink-pine-hover)"
                  >
                    <span>Open Workbench</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate("docs")}
                    className="signal-transition inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl border border-[#19231c]/16 bg-white px-5 py-3 text-[15px] font-semibold text-(--ink-pine) hover:bg-[#f4f8f5]"
                  >
                    <FileSearch className="h-4 w-4 text-[#3d5245]" aria-hidden="true" />
                    <span>Check a Loan Sheet</span>
                  </button>
                </div>

                {/* Grounded Standards Bar (Real Statutes & Plain Proof Standards Only) */}
                <div
                  aria-label="Supported regulatory rule packs and proof standards"
                  className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13.5px] font-semibold tracking-tight text-[#4c5e53]"
                >
                  <span>RBI KFS 2025</span>
                  <span>MH Money-Lending Act</span>
                  <span>MH Shops Act</span>
                  <span>Tamper-Proof Audit Log</span>
                </div>
              </div>

              <div className="flex flex-col items-start lg:pl-4">
                <img
                  src="/plates/editorial-desk-art.png"
                  alt="Pen-and-ink editorial drawing of an open laptop, verified Key Facts sheet, ink pen, and proof stamp"
                  className="mb-3 w-full max-w-[400px] object-contain"
                  width={1280}
                  height={720}
                />
                <p className="max-w-[440px] text-pretty text-[15.5px] leading-[1.55] text-[#425348]">
                  Turn dense government and RBI rule PDFs into clear pass or fail checks anyone can
                  verify, right on your own computer without uploading files.
                </p>
                <p className="mt-2.5 text-[14px] font-semibold text-(--sage-pass)">
                  Private offline checks · Missing proof pauses safely for human review
                </p>
              </div>
            </div>

            {/* Zova Signature Lower Tinted Tray Framing the Real Live Workbench */}
            <div className="zova-dotted-tray mt-8 rounded-t-[26px] px-4 pt-5 sm:px-10 sm:pt-7">
              <div className="landing-showcase-frame mx-auto max-w-[1060px] overflow-hidden rounded-t-[20px] bg-white shadow-[0_24px_60px_-18px_rgba(25,35,28,0.18)]">
                <div className="flex items-center justify-between gap-2 border-b border-[#19231c]/8 bg-white px-4 py-2.5 sm:px-6">
                  <div className="flex min-w-0 items-center gap-2 text-[13.5px] font-semibold text-(--ink-pine)">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#3d5245] text-white">
                      <BrandEmblem />
                    </span>
                    <span className="truncate">Live Compliance Workbench</span>
                    {activeRulesCount > 0 && (
                      <span className="hidden rounded-full bg-[#ebf4ee] px-2.5 py-0.5 font-mono text-[13px] font-medium text-(--sage-pass) sm:inline-block">
                        {activeRulesCount} active rules
                      </span>
                    )}
                    {tesseraTreeSize !== null && (
                      <span className="hidden rounded-full bg-[#f4f7f5] px-2.5 py-0.5 font-mono text-[13px] text-[#45564c] md:inline-block">
                        Receipt #{tesseraTreeSize}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate("rules")}
                    className="signal-transition inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-semibold text-[#2d4837] hover:bg-[#edf4ef]"
                  >
                    <span>Enter App</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate("rules")}
                  aria-label="Open live Code-as-Auditor workbench"
                  className="block w-full cursor-pointer overflow-hidden text-left"
                >
                  <img
                    src="/plates/workbench-preview.png"
                    alt="Preview of Code-as-Auditor live workbench with rule reader, active rule readiness dial, and review queue"
                    className="block h-auto w-full"
                    width={1368}
                    height={585}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* Plain-English Workflow + Live Interactive Clause Translator */}
          <section
            id="how-it-works"
            className="border-t border-[#19231c]/8 bg-[#fafcfa] px-5 py-14 sm:px-12 lg:px-16 lg:py-16"
          >
            <div className="mx-auto max-w-[1120px]">
              <div className="max-w-[660px]">
                <h2 className="text-balance text-[1.9rem] font-bold leading-[1.15] tracking-[-0.025em] text-(--ink-pine) sm:text-[2.25rem]">
                  How it turns legal PDFs into clear everyday checks
                </h2>
                <p className="mt-3 text-pretty text-[16px] leading-[1.6] text-[#45564c]">
                  You do not need legal or engineering training to follow an audit. Local AI handles
                  the heavy reading, humans approve the rules, and exact math makes every final call.
                </p>
              </div>

              <div className="mt-9 grid grid-cols-1 gap-8 md:grid-cols-3">
                <article className="border-t border-[#19231c]/12 pt-5">
                  <div className="flex items-center gap-2.5">
                    <BookOpen className="h-5 w-5 shrink-0 text-(--sage-pass)" aria-hidden="true" />
                    <h3 className="text-[17px] font-bold text-(--ink-pine)">Read official PDFs locally</h3>
                  </div>
                  <p className="mt-2.5 text-pretty text-[14.5px] leading-[1.55] text-[#4a5b51]">
                    Paste circular text or load built-in RBI and Maharashtra packs. Local AI drafts
                    structured checks cleanly inside your own machine.
                  </p>
                </article>

                <article className="border-t border-[#19231c]/12 pt-5">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="h-5 w-5 shrink-0 text-(--sage-pass)" aria-hidden="true" />
                    <h3 className="text-[17px] font-bold text-(--ink-pine)">Approve before going live</h3>
                  </div>
                  <p className="mt-2.5 text-pretty text-[14.5px] leading-[1.55] text-[#4a5b51]">
                    New rule drafts stay in a holding queue until a person checks their boundary math
                    and clicks approve. Nothing evaluates unreviewed.
                  </p>
                </article>

                <article className="border-t border-[#19231c]/12 pt-5">
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="h-5 w-5 shrink-0 text-(--sage-pass)" aria-hidden="true" />
                    <h3 className="text-[17px] font-bold text-(--ink-pine)">Verify with real citations</h3>
                  </div>
                  <p className="mt-2.5 text-pretty text-[14.5px] leading-[1.55] text-[#4a5b51]">
                    Every loan sheet or spreadsheet row gets a clear Pass, Fail, or Review Needed
                    verdict backed by the exact statute clause.
                  </p>
                </article>
              </div>

              {/* Signature Interactive Specimen: Switch Real Regulatory Scenarios */}
              <div className="mt-11 border-t border-[#19231c]/10 pt-9">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-[19px] font-bold text-(--ink-pine)">
                      See what happens on a real check
                    </h3>
                    <p className="mt-1 text-pretty text-[14.5px] text-[#4b5d52]">
                      Pick an everyday scenario to compare the dense rule wording with what Code-as-Auditor checks.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2" role="tablist" aria-label="Sample compliance scenarios">
                    {CLAUSE_EXAMPLES.map((ex) => {
                      const active = ex.id === currentExample.id;
                      return (
                        <button
                          key={ex.id}
                          id={`clause-tab-${ex.id}`}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          aria-controls="clause-tabpanel"
                          onClick={() => setSelectedExampleId(ex.id)}
                          className={`signal-transition min-h-[44px] cursor-pointer rounded-xl px-4 py-2 text-[14px] font-semibold ${
                            active
                              ? "bg-(--ink-pine) text-white"
                              : "bg-white text-[#324339] shadow-xs hover:bg-[#edf4ef]"
                          }`}
                        >
                          {ex.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div
                  id="clause-tabpanel"
                  role="tabpanel"
                  aria-labelledby={`clause-tab-${currentExample.id}`}
                  className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-2"
                >
                  <div className="rounded-[20px] bg-[#f3f6f4] p-6">
                    <p className="text-[13.5px] font-semibold text-[#42554a]">
                      {currentExample.lawTag}
                    </p>
                    <p className="mt-2.5 text-pretty text-[15px] leading-[1.6] text-[#29382f]">
                      “{currentExample.officialText}”
                    </p>
                  </div>

                  <div className="rounded-[20px] bg-[#eaf4ed] p-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13.5px] font-semibold text-[#234131]">
                        Plain Check Output
                      </span>
                      <span
                        className={`rounded-full px-3 py-1 font-mono text-[13px] font-bold ${verdictBadgeClass}`}
                      >
                        {currentExample.verdictLabel}
                      </span>
                    </div>
                    <p className="mt-2.5 text-[15.5px] font-semibold text-(--ink-pine)">
                      {currentExample.plainQuestion}
                    </p>
                    <p className="mt-2 text-pretty text-[14.5px] leading-[1.55] text-[#2f4539]">
                      {currentExample.verdictSummary}
                    </p>
                    <p className="mt-3 text-[13.5px] font-medium text-(--sage-pass)">
                      {currentExample.safeguardNote}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* All 6 Workspaces in Everyday Terms */}
          <section
            id="workspaces"
            className="border-t border-[#19231c]/8 bg-white px-5 py-14 sm:px-12 lg:px-16 lg:py-16"
          >
            <div className="mx-auto max-w-[1120px]">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="max-w-[660px]">
                  <h2 className="text-balance text-[1.9rem] font-bold leading-[1.15] tracking-[-0.025em] text-(--ink-pine) sm:text-[2.25rem]">
                    Six focused tools inside one quiet workspace
                  </h2>
                  <p className="mt-3 text-pretty text-[16px] leading-[1.6] text-[#45564c]">
                    Pick whichever task you need right now. Every tool opens inside the same clean
                    workbench without extra logins or setup steps.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate("qa")}
                  className="signal-transition inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-[#19231c]/16 bg-white px-4 py-2.5 text-sm font-semibold text-(--ink-pine) hover:bg-[#f4f8f5]"
                >
                  <MessageSquare className="h-4 w-4 text-[#3d5245]" aria-hidden="true" />
                  <span>Ask Policy Q&amp;A</span>
                </button>
              </div>

              <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {WORKSPACE_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.tab}
                      type="button"
                      onClick={() => onNavigate(card.tab)}
                      className="signal-transition flex min-h-[44px] cursor-pointer flex-col justify-between rounded-[20px] bg-[#f7faf8] p-6 text-left hover:bg-[#edf5ef]"
                    >
                      <div>
                        <div className="flex items-center gap-2.5">
                          <Icon className="h-5 w-5 shrink-0 text-[#3d5245]" aria-hidden="true" />
                          <h3 className="text-[17px] font-bold text-(--ink-pine)">{card.title}</h3>
                        </div>
                        <p className="mt-2.5 text-pretty text-[14.5px] leading-[1.55] text-[#4a5b51]">
                          {card.plainSummary}
                        </p>
                      </div>
                      <span className="mt-4 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#2d4837]">
                        <span>Open workspace</span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Privacy & Grounded Guarantees */}
          <section
            id="privacy"
            className="border-t border-[#19231c]/8 bg-[#f4f8f5] px-5 py-14 sm:px-12 lg:px-16 lg:py-16"
          >
            <div className="mx-auto grid max-w-[1120px] grid-cols-1 items-center gap-8 lg:grid-cols-[1.05fr_0.95fr]">
              <div>
                <h2 className="text-balance text-[1.9rem] font-bold leading-[1.15] tracking-[-0.025em] text-(--ink-pine) sm:text-[2.2rem]">
                  Built so private customer details stay separate from audit proof
                </h2>
                <p className="mt-3 text-pretty text-[16px] leading-[1.6] text-[#45564c]">
                  Everyday compliance should never trade away customer privacy or silently fill in
                  missing facts. Code-as-Auditor isolates sensitive records and anchors verifiable
                  proof locally.
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigate("trust")}
                    className="signal-transition inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl bg-(--ink-pine) px-5 py-3 text-[15px] font-semibold text-white hover:bg-(--ink-pine-hover)"
                  >
                    <Lock className="h-4 w-4" aria-hidden="true" />
                    <span>Inspect Trust &amp; Vault</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate("batches")}
                    className="signal-transition inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl border border-[#19231c]/15 bg-white px-5 py-3 text-[15px] font-semibold text-(--ink-pine) hover:bg-[#f7faf8]"
                  >
                    <span>Try Batch Check</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className="rounded-[18px] bg-white p-5">
                  <h3 className="text-[15.5px] font-bold text-(--ink-pine)">Runs on Standard Hardware</h3>
                  <p className="mt-1.5 text-pretty text-[14px] leading-[1.55] text-[#4b5c52]">
                    Runs PDF scanning and local language models on a 16 GB laptop without cloud API keys.
                  </p>
                </div>
                <div className="rounded-[18px] bg-white p-5">
                  <h3 className="text-[15.5px] font-bold text-(--ink-pine)">Strict Tenant Separation</h3>
                  <p className="mt-1.5 text-pretty text-[14px] leading-[1.55] text-[#4b5c52]">
                    Database row locks keep each organization’s private policies and draft rules isolated.
                  </p>
                </div>
                <div className="rounded-[18px] bg-white p-5">
                  <h3 className="text-[15.5px] font-bold text-(--ink-pine)">Erasable Customer Vault</h3>
                  <p className="mt-1.5 text-pretty text-[14px] leading-[1.55] text-[#4b5c52]">
                    Personal details can be permanently erased on request without breaking your public proof chain.
                  </p>
                </div>
                <div className="rounded-[18px] bg-white p-5">
                  <h3 className="text-[15.5px] font-bold text-(--ink-pine)">Tamper-Evident Receipts</h3>
                  <p className="mt-1.5 text-pretty text-[14px] leading-[1.55] text-[#4b5c52]">
                    Every verified audit anchors into signed cryptographic checkpoints you can check offline.
                  </p>
                </div>
              </div>
            </div>
          </section>
        </main>

        {/* Quiet Editorial Close */}
        <footer className="flex flex-wrap items-center justify-between gap-4 border-t border-[#19231c]/10 bg-white px-5 py-6 text-[14px] text-[#4c5e53] sm:px-12 lg:px-16">
          <div className="flex items-center gap-2.5 font-semibold text-(--ink-pine)">
            <span className="text-[#3d5245]">
              <BrandEmblem />
            </span>
            <span>Code-as-Auditor · Verifiable Local Compliance Workbench</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => onNavigate("rules")}
              className="signal-transition min-h-[44px] cursor-pointer font-medium hover:text-(--ink-pine)"
            >
              Rules &amp; Queue
            </button>
            <button
              type="button"
              onClick={() => onNavigate("docs")}
              className="signal-transition min-h-[44px] cursor-pointer font-medium hover:text-(--ink-pine)"
            >
              Document Audits
            </button>
            <button
              type="button"
              onClick={() => onNavigate("qa")}
              className="signal-transition min-h-[44px] cursor-pointer font-medium hover:text-(--ink-pine)"
            >
              Employee Q&amp;A
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
