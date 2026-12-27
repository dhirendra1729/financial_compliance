import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Cpu,
  Database,
  Eye,
  FileSearch,
  FlaskConical,
  GitCompare,
  KeyRound,
  ListTodo,
  Lock,
  MessageSquare,
  Package,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Webhook,
  Zap,
} from "lucide-react";
import { LaptopPrototypePlayer } from "./LaptopPrototypePlayer";
import type { TabId } from "./ui";

const NeobrutalistBg3D = lazy(() => import("./NeobrutalistBg3D"));

interface LandingPageProps {
  onNavigate: (tab: TabId) => void;
  activeRulesCount?: number;
  tesseraTreeSize?: number | null;
}

type SpecimenVerdict = "FAIL" | "PASS";

const SPECIMEN_STATES: Record<
  SpecimenVerdict,
  {
    badge: string;
    rule: string;
    observed: string;
    expected: string;
    note: string;
  }
> = {
  FAIL: {
    badge: "FAIL",
    rule: "RBI KFS Interest Cap (Sec 29)",
    observed: "26.50% annual rate",
    expected: "<= 24.00% maximum",
    note: "Caught +2.50% overcharge with exact rule citation.",
  },
  PASS: {
    badge: "PASS",
    rule: "RBI KFS Interest Cap (Sec 29)",
    observed: "18.40% annual rate",
    expected: "<= 24.00% maximum",
    note: "Exact decimal IRR parity verified cleanly.",
  },
};

const HERO_SCRUB_CAPTIONS = [
  {
    phase: "01 · READ LAWS",
    headline: "Turns dense RBI circulars into clear numeric checks",
    detail: "Extracts interest limits, fee bans, and grace windows once—then saves every test case.",
  },
  {
    phase: "02 · AUDIT LOANS",
    headline: "Checks every agreement line-by-line with zero guesswork",
    detail: "Flags overcharges, hidden fees, and missing borrower disclosures before loans ship.",
  },
  {
    phase: "03 · PROVE RECEIPTS",
    headline: "Anchors tamper-proof compliance receipts on every check",
    detail: "Run 100% offline on Local Ollama or connect your own OpenAI, Anthropic, or Gemini key.",
  },
];

const STICKY_BENEFITS: Array<{
  num: string;
  title: string;
  plainCopy: string;
  proofBadge: string;
  icon: typeof FileSearch;
  boxCls: string;
  stickyTopCls: string;
}> = [
  {
    num: "01",
    title: "Turns Law PDFs Into Exact Checklists",
    plainCopy:
      "Instead of reading 80-page RBI circulars by hand before every audit, let the software extract each rate limit, fee rule, and waiting period into clear decimal math checks.",
    proofBadge: "Exact Circular Citation Kept",
    icon: BookOpen,
    boxCls: "ft-brutal-box-blue",
    stickyTopCls: "lg:top-[88px]",
  },
  {
    num: "02",
    title: "Catches Bad Numbers Before Loans Go Out",
    plainCopy:
      "Upload a loan agreement or Key Facts Statement. If an interest rate, processing fee, or cooling-off date violates a rule—or is missing—it stops immediately with the exact failing number.",
    proofBadge: "Stops Safely When Proof Is Missing",
    icon: ShieldCheck,
    boxCls: "ft-brutal-box-mint",
    stickyTopCls: "lg:top-[116px]",
  },
  {
    num: "03",
    title: "Keeps Humans in Control Every Time",
    plainCopy:
      "AI never decides whether a loan passes or fails, and no new rule goes live without an officer clicking Approve. You get automation speed without giving up accountability.",
    proofBadge: "Mandatory Reviewer Sign-Off",
    icon: Scale,
    boxCls: "ft-brutal-box",
    stickyTopCls: "lg:top-[144px]",
  },
];

const SOFTWARE_MODULES: Array<{
  title: string;
  plainDesc: string;
  tag: string;
  tab: TabId;
  icon: typeof Scale;
}> = [
  {
    title: "Pre-Disbursal Decision Gate",
    plainDesc:
      "Idempotent real-time allow/block/hold decisions before funds disburse, linked directly to opened cases and proof chains.",
    tag: "Live Gate",
    tab: "gate",
    icon: Zap,
  },
  {
    title: "Rules & Approval Gate",
    plainDesc:
      "Paste circular text, author manual AST drafts, or load RBI packs. Draft rules require 4-eyes approval before going live.",
    tag: "Human Sign-Off",
    tab: "rules",
    icon: Scale,
  },
  {
    title: "Document Compliance Audits",
    plainDesc:
      "Scan loan contracts and Key Facts Statements. Every figure is checked against active rules with quoted evidence and history.",
    tag: "PDF & Text Scan",
    tab: "docs",
    icon: FileSearch,
  },
  {
    title: "Bulk CSV & JSON Batch Checker",
    plainDesc:
      "Paste CSV, upload spreadsheets, or ingest JSON payloads with JSONata mapping and inspect quarantined rows cleanly.",
    tag: "Spreadsheet Scale",
    tab: "batches",
    icon: Database,
  },
  {
    title: "Exceptions & Waivers",
    plainDesc:
      "Triage SLA-tracked failure cases, generate Z3 minimal fixes, and manage dual-control time-bounded waivers.",
    tag: "Case Workflow",
    tab: "cases",
    icon: ShieldAlert,
  },
  {
    title: "Rule Change-Diff & Conflict Check",
    plainDesc:
      "When regulations change, compare the old rule against the new version and detect contradictions automatically.",
    tag: "Impact Preview",
    tab: "diff",
    icon: GitCompare,
  },
  {
    title: "Jurisdiction Packs",
    plainDesc:
      "Register Ed25519 signing keys, FactSchemas, golden fixtures, and signed multi-jurisdiction rule pack installers.",
    tag: "Signed Packs",
    tab: "packs",
    icon: Package,
  },
  {
    title: "Policy Q&A Chat With Memory",
    plainDesc:
      "Ask follow-up questions across company policies and laws, backed by clickable citations and indexed chunk browser.",
    tag: "Multi-Turn Chat",
    tab: "qa",
    icon: MessageSquare,
  },
  {
    title: "Audit Proofs & Vault",
    plainDesc:
      "Verify tamper-evident SHA-256 chains, export .kfsproof.json bundles, and operate the erasable PII privacy vault.",
    tag: "Crypto Proofs",
    tab: "trust",
    icon: ShieldCheck,
  },
  {
    title: "Webhooks & DLQ",
    plainDesc:
      "Manage HMAC-signed outbound webhooks, dispatch deliveries immediately, rotate secrets, and replay dead-lettered events.",
    tag: "Event Delivery",
    tab: "webhooks",
    icon: Webhook,
  },
  {
    title: "Async Jobs",
    plainDesc:
      "Enqueue and monitor durable background worker jobs for batch audits, rule compilation, change-diffs, and document scans.",
    tag: "Worker Queue",
    tab: "jobs",
    icon: ListTodo,
  },
  {
    title: "Local AI or Your Own API Key",
    plainDesc:
      "Run completely offline on your laptop with Ollama, or switch anytime to your encrypted OpenAI, Anthropic, or Gemini key.",
    tag: "Your Choice",
    tab: "settings",
    icon: KeyRound,
  },
];

const CAPABILITY_CARDS: Array<{
  tab: TabId;
  title: string;
  summary: string;
  actionLabel: string;
  iconBg: string;
  iconColor: string;
  icon: typeof Scale;
}> = [
  {
    tab: "rules",
    title: "Draft & Approve Rules",
    summary:
      "Turn RBI & state circulars into decimal checks held in quarantine until your reviewer signs off.",
    actionLabel: "Rules & Queue",
    iconBg: "bg-[#EFF6FF] border border-slate-900",
    iconColor: "text-[#1D4ED8]",
    icon: Scale,
  },
  {
    tab: "docs",
    title: "Audit Loan Sheets",
    summary:
      "Verify KFS disclosures and CSV rows line by line. Missing evidence pauses cleanly as Review Needed.",
    actionLabel: "Document Audits",
    iconBg: "bg-[#ECFDF5] border border-slate-900",
    iconColor: "text-[#059669]",
    icon: FileSearch,
  },
  {
    tab: "demo",
    title: "Test Rules Live",
    summary:
      "Edit loan numbers or type plain-English checks in a safe sandbox that never touches your database.",
    actionLabel: "Try Rule Demo",
    iconBg: "bg-[#EDE9FE] border border-slate-900",
    iconColor: "text-[#5B21B6]",
    icon: FlaskConical,
  },
];

const PIPELINE_STAGES: Array<{
  step: string;
  title: string;
  detail: string;
  chipCls: string;
}> = [
  {
    step: "01",
    title: "Read Circulars & Documents",
    detail:
      "PDFs and text pass prompt-injection checks first, then local Ollama or your API key pulls out numbers and rule thresholds.",
    chipCls: "bg-[#EFF6FF] text-[#1D4ED8] border-slate-900",
  },
  {
    step: "02",
    title: "Officer Review Gate",
    detail:
      "Every AI-drafted rule stays paused in a review queue until a compliance officer verifies sample pass/fail cases.",
    chipCls: "bg-[#EDE9FE] text-[#5B21B6] border-slate-900",
  },
  {
    step: "03",
    title: "Exact Decimal Math",
    detail:
      "Java calculates exact decimal interest rates, fee caps, and day windows. If proof is missing, it stops instead of guessing.",
    chipCls: "bg-[#ECFDF5] text-[#047857] border-slate-900",
  },
  {
    step: "04",
    title: "Vaulted Privacy & Proof Log",
    detail:
      "Customer details stay locked in an erasable privacy vault while every audit decision gets a tamper-proof receipt.",
    chipCls: "bg-[#FFFBEB] text-[#B45309] border-slate-900",
  },
];

const HOW_TO_USE_STEPS: Array<{
  id: string;
  shortTitle: string;
  heading: string;
  instructions: string;
  exampleText: string;
  ctaLabel: string;
  targetTab: TabId;
  icon: typeof KeyRound;
}> = [
  {
    id: "engine",
    shortTitle: "Pick Local LLM or API Key",
    heading: "Choose offline privacy or bring your own provider key",
    instructions:
      "Run strictly offline on Local Ollama (qwen2.5:7b) or switch the header toggle to API Key and store OpenAI, Anthropic, Gemini, or Groq keys inside the encrypted vault.",
    exampleText:
      "Header Toggle: [Local LLM] | [API Key]  ->  Settings (#settings)  ->  Key Hint: sk-pro...9999",
    ctaLabel: "Configure LLM Settings",
    targetTab: "settings",
    icon: KeyRound,
  },
  {
    id: "sandbox",
    shortTitle: "Try a Check in Rule Demo",
    heading: "Edit rules or borrower numbers and trace exact violations",
    instructions:
      "Open the standalone sandbox to pick a preset, tweak interest rates, or write plain-English scenarios with zero database writes.",
    exampleText:
      "Rule: interest <= 24%  |  Input: 26.5%  ->  Verdict: FAIL (Observed 26.5 vs Expected <= 24)",
    ctaLabel: "Launch Rule Demo",
    targetTab: "demo",
    icon: FlaskConical,
  },
  {
    id: "audit",
    shortTitle: "Load Packs & Audit Loans",
    heading: "Activate statutory rules and evaluate agreements or CSVs",
    instructions:
      "Load built-in RBI KFS 2025 and Maharashtra rule packs in Rules & Queue, approve drafts, and run document audits or bulk CSV batches.",
    exampleText:
      "Packs: RBI_KFS_2025 + MH_MLA_2014  ->  Document Audits (#docs) / CSV Batch (#batches)",
    ctaLabel: "Open Rules & Queue",
    targetTab: "rules",
    icon: Cpu,
  },
  {
    id: "verify",
    shortTitle: "Query Policies & Verify Receipts",
    heading: "Ask cited policy questions and check tamper-evident logs",
    instructions:
      "Ask compliance questions grounded in cited active clauses and verify Merkle inclusion proofs across audit chains.",
    exampleText:
      "Q&A (#qa): Strict [CIT:...] citations  |  Vault (#trust): SHA-256 chain + crypto-shredding",
    ctaLabel: "Open Policy Q&A",
    targetTab: "qa",
    icon: MessageSquare,
  },
];

function BrandMark() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      aria-hidden="true"
    >
      <circle cx="8" cy="16" r="2.5" />
      <circle cx="16" cy="8" r="2.5" />
      <path d="M9.8 14.2 14.2 9.8" />
      <path d="M16 10.5v5a2 2 0 0 1-2 2h-1" />
    </svg>
  );
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function measurePinProgress(el: HTMLElement | null): number {
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  const maxTravel = Math.max(1, rect.height - window.innerHeight);
  return clamp01(-rect.top / maxTravel);
}

function measureMaskProgress(el: HTMLElement | null): number {
  if (!el) return 1;
  const rect = el.getBoundingClientRect();
  const vh = Math.max(1, window.innerHeight);
  // Sweeps 0 -> 1 cleanly as heading travels from 92% down viewport to 36% from top
  return clamp01((vh * 0.92 - rect.top) / (vh * 0.56));
}

export function LandingPage({
  onNavigate,
  activeRulesCount = 0,
  tesseraTreeSize = null,
}: LandingPageProps) {
  const [specimenMode, setSpecimenMode] = useState<SpecimenVerdict>("FAIL");
  const [activeGuideIdx, setActiveGuideIdx] = useState(0);
  const [scrollPct, setScrollPct] = useState(0);
  const [heroCaptionIdx, setHeroCaptionIdx] = useState(0);
  const [railIdx, setRailIdx] = useState(0);

  const heroPinRef = useRef<HTMLDivElement | null>(null);
  const laptopScrubRef = useRef<HTMLDivElement | null>(null);
  const railPinRef = useRef<HTMLDivElement | null>(null);
  const railTrackRef = useRef<HTMLDivElement | null>(null);
  const stackCardRefs = useRef<Array<HTMLDivElement | null>>([]);
  const maskRefs = useRef<Array<HTMLDivElement | null>>([]);
  const compareSectionRef = useRef<HTMLDivElement | null>(null);

  const specimen = SPECIMEN_STATES[specimenMode];
  const currentGuide = HOW_TO_USE_STEPS[activeGuideIdx] ?? HOW_TO_USE_STEPS[0];
  const GuideIcon = currentGuide.icon;

  // Continuous Scroll-Driven Animation Engine (Pinned Scrub + Sticky Stack + Horizontal Rail + Text/Mask Scrub)
  useEffect(() => {
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let rafPending = false;

    const updateAllScrubs = () => {
      rafPending = false;
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      setScrollPct(clamp01(window.scrollY / maxScroll) * 100);

      if (reduced) {
        laptopScrubRef.current?.style.setProperty("--hero-p", "1");
        railTrackRef.current?.style.setProperty("--rail-p", "0");
        railTrackRef.current?.style.setProperty("--rail-x", "0px");
        compareSectionRef.current?.style.setProperty("--pair-p", "1");
        maskRefs.current.forEach((m) => m?.style.setProperty("--mask-p", "1"));
        stackCardRefs.current.forEach((c) => c?.style.setProperty("--overlap", "0"));
        return;
      }

      // 1. Pinned Hero 3D Laptop Scrub + Caption Stepper
      const heroP = measurePinProgress(heroPinRef.current);
      laptopScrubRef.current?.style.setProperty("--hero-p", heroP.toFixed(4));
      const nextCaption = Math.min(2, Math.floor(heroP * 3));
      setHeroCaptionIdx((prev) => (prev !== nextCaption ? nextCaption : prev));

      // 2. Sticky Stack Overlap Dimming & Scaling
      const stackEls = stackCardRefs.current;
      for (let i = 0; i < stackEls.length; i++) {
        const cur = stackEls[i];
        const next = stackEls[i + 1];
        if (!cur) continue;
        if (!next) {
          cur.style.setProperty("--overlap", "0");
          continue;
        }
        const curTop = cur.getBoundingClientRect().top;
        const nextTop = next.getBoundingClientRect().top;
        const dist = nextTop - curTop;
        const overlap = clamp01(1 - dist / 260);
        cur.style.setProperty("--overlap", overlap.toFixed(4));
      }

      // 3. Horizontal Rail Scrub
      const railP = measurePinProgress(railPinRef.current);
      const railEl = railTrackRef.current;
      if (railEl) {
        const containerWidth = railEl.parentElement?.clientWidth ?? 1280;
        const maxShift = Math.max(0, railEl.scrollWidth - containerWidth);
        railEl.style.setProperty("--rail-p", railP.toFixed(4));
        railEl.style.setProperty("--rail-x", `${(-railP * maxShift).toFixed(1)}px`);
      }
      const nextRailIdx = Math.min(
        SOFTWARE_MODULES.length - 1,
        Math.floor(railP * SOFTWARE_MODULES.length)
      );
      setRailIdx((prev) => (prev !== nextRailIdx ? nextRailIdx : prev));

      // 4. Text / Mask Clip Scrub tied to Scroll Depth
      maskRefs.current.forEach((m) => {
        if (!m) return;
        const mp = measureMaskProgress(m);
        m.style.setProperty("--mask-p", mp.toFixed(4));
      });

      // 5. Dual Comparison Converge Scrub
      if (compareSectionRef.current) {
        const cp = measureMaskProgress(compareSectionRef.current);
        compareSectionRef.current.style.setProperty("--pair-p", cp.toFixed(4));
      }
    };

    const scheduleUpdate = () => {
      if (rafPending) return;
      rafPending = true;
      window.requestAnimationFrame(updateAllScrubs);
    };

    updateAllScrubs();
    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });
    return () => {
      window.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
    };
  }, []);

  const heroCaption = HERO_SCRUB_CAPTIONS[heroCaptionIdx] ?? HERO_SCRUB_CAPTIONS[0];

  return (
    <div className="ft-canvas min-h-dvh w-full overflow-x-clip bg-white">
      {/* Sticky Header + Continuous Scroll Depth Progress Bar */}
      <header className="sticky top-0 z-40 w-full border-b-2 border-slate-900 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-4 px-5 py-3.5 sm:px-10 lg:px-14">
          <a
            href="#home"
            className="flex min-h-[42px] items-center gap-2.5 text-sm font-extrabold tracking-tight text-slate-900"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl border-2 border-slate-900 bg-[#1D4ED8] text-white shadow-[2px_2px_0_#0F172A]">
              <BrandMark />
            </span>
            <span className="ft-display text-base font-extrabold">code-as-auditor</span>
          </a>

          <nav
            aria-label="Primary landing links"
            className="hidden items-center gap-1 rounded-full border-2 border-slate-900 bg-slate-50 p-1 md:inline-flex"
          >
            <a
              href="#what-it-does"
              className="rounded-full px-3.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-white hover:text-slate-900"
            >
              Why Math
            </a>
            <a
              href="#rail-modules"
              className="rounded-full px-3.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-white hover:text-slate-900"
            >
              Modules
            </a>
            <a
              href="#capabilities"
              className="rounded-full px-3.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-white hover:text-slate-900"
            >
              Specimen
            </a>
            <a
              href="#the-working"
              className="rounded-full px-3.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-white hover:text-slate-900"
            >
              Workflow
            </a>
            <a
              href="#how-to-use"
              className="rounded-full px-3.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-white hover:text-slate-900"
            >
              Guide
            </a>
            <button
              type="button"
              onClick={() => onNavigate("demo")}
              className="cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-extrabold text-[#1D4ED8] transition hover:bg-blue-50"
            >
              Rule Demo
            </button>
          </nav>

          <button
            type="button"
            onClick={() => onNavigate("rules")}
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-2.5 rounded-full border-2 border-slate-900 bg-[#1D4ED8] py-1.5 pr-2 pl-4 text-xs font-extrabold text-white shadow-[3px_3px_0_#0F172A] transition hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#1E40AF]"
          >
            <span>Open Workbench</span>
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-[#1D4ED8]">
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </button>
        </div>

        <div className="h-[3px] w-full bg-slate-100" aria-hidden="true">
          <div className="h-full bg-[#1D4ED8]" style={{ width: `${scrollPct}%` }} />
        </div>
      </header>

      <main id="home" className="w-full">
        {/* Hero Intro */}
        <section className="w-full bg-linear-to-b from-[#EFF6FF]/75 via-white to-white pt-10 pb-4 sm:pt-14">
          <div className="mx-auto max-w-[1360px] px-5 sm:px-10 lg:px-14">
            <div className="grid grid-cols-1 items-end gap-8 lg:grid-cols-12">
              <div className="lg:col-span-7">
                <h1 className="ft-display text-balance text-[2.65rem] font-extrabold leading-[1.04] tracking-[-0.03em] text-slate-900 sm:text-[3.6rem]">
                  Verify Rules.
                  <span className="mt-1.5 block font-bold text-slate-700">
                    Prove <span className="ft-heading-mark">Every Audit.</span>
                  </span>
                </h1>

                <div className="mt-7 flex flex-wrap items-center gap-3.5">
                  <button
                    type="button"
                    onClick={() => onNavigate("demo")}
                    className="inline-flex min-h-[46px] cursor-pointer items-center gap-2.5 rounded-full border-2 border-slate-900 bg-[#1D4ED8] py-1.5 pr-2 pl-5 text-sm font-extrabold text-white shadow-[4px_4px_0_#0F172A] transition hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#1E40AF]"
                  >
                    <span>Try Live Sandbox</span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#1D4ED8]">
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onNavigate("rules")}
                    className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full border-2 border-slate-900 bg-white px-5 py-2 text-sm font-extrabold text-slate-900 shadow-[4px_4px_0_#0F172A] transition hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#EFF6FF]"
                  >
                    <span>Explore Workbench</span>
                    <ArrowRight className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5 lg:pb-1">
                <div className="ft-brutal-box rounded-2xl p-5">
                  <p className="text-pretty text-sm font-semibold leading-relaxed text-slate-800 sm:text-[15px]">
                    Check loan agreements and borrower spreadsheets against RBI rules using exact
                    math instead of risky AI guesses—offline on your machine or with your API key.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-6 border-t-2 border-slate-900/15 pt-3.5">
                    <div>
                      <span className="ft-display block text-2xl font-extrabold text-slate-900">
                        {activeRulesCount > 0 ? `${activeRulesCount} Active` : "16 GB"}
                      </span>
                      <span className="text-xs font-bold text-slate-600">
                        {activeRulesCount > 0 ? "Loaded Statutory Rules" : "Runs Offline Locally"}
                      </span>
                    </div>
                    <span className="h-8 w-0.5 bg-slate-900/20" aria-hidden="true" />
                    <div>
                      <span className="ft-display block text-2xl font-extrabold text-slate-900">
                        {tesseraTreeSize !== null ? `${tesseraTreeSize} Leaves` : "0-Write"}
                      </span>
                      <span className="text-xs font-bold text-slate-600">
                        {tesseraTreeSize !== null ? "Signed Proof Log" : "Safe Practice Sandbox"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* MECHANIC 1: PINNED SCRUB — Lock section while 3D Laptop tilts/zooms & steps through captions */}
          <div ref={heroPinRef} className="relative mt-8 w-full lg:h-[168dvh]">
            <div className="lg:sticky lg:top-[76px] lg:pb-6">
              <div ref={laptopScrubRef} className="ft-pinned-laptop">
                <LaptopPrototypePlayer onLaunchSandbox={() => onNavigate("demo")} />
              </div>

              {/* Dynamic Pinned Caption Strip stepping through 3 captions as vertical scroll advances */}
              <div className="mx-auto mt-5 max-w-[960px] px-4 sm:px-8">
                <div className="ft-brutal-box-blue flex flex-wrap items-center justify-between gap-4 rounded-2xl px-5 py-3.5">
                  <div className="min-w-0 flex-1">
                    <span className="inline-block rounded-md border border-slate-900 bg-white px-2 py-0.5 font-mono text-[10px] font-extrabold text-[#1D4ED8]">
                      {heroCaption.phase}
                    </span>
                    <p className="ft-display mt-1 text-sm font-extrabold text-slate-900 sm:text-base">
                      {heroCaption.headline}
                    </p>
                    <p className="text-xs font-medium text-slate-700">{heroCaption.detail}</p>
                  </div>
                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    {HERO_SCRUB_CAPTIONS.map((cap, idx) => (
                      <span
                        key={cap.phase}
                        className={`h-2 rounded-full border border-slate-900 transition-all ${
                          heroCaptionIdx === idx ? "w-7 bg-[#1D4ED8]" : "w-2 bg-white"
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Full-Bleed Royal Cobalt Banner */}
          <div className="ft-banner relative z-10 w-full border-t-2 border-b-2 border-slate-900 px-5 py-12 text-center text-white sm:px-10 sm:py-14">
            <div className="mx-auto max-w-[1280px]">
              <p
                aria-hidden="true"
                className="ft-display pointer-events-none select-none overflow-hidden text-ellipsis whitespace-nowrap text-2xl font-black tracking-[0.16em] text-white/15 uppercase sm:text-[2.75rem]"
              >
                COMPLIANCE VERIFICATION
              </p>
              <p className="relative z-10 mx-auto mt-2 max-w-[60ch] text-sm font-semibold text-blue-50 sm:text-base">
                Built for NBFCs, fintech lenders, and internal audit teams that need reliable,
                explainable checks on every loan sheet.
              </p>

              <div className="relative z-10 mt-6 flex flex-wrap items-center justify-center gap-3 text-xs font-extrabold tracking-wide text-slate-900">
                {[
                  "RBI KFS 2025",
                  "MH MLA 2014",
                  "MH SHOPS 2017",
                  "Z3 FORMAL PROOF",
                  "TESSERA C2SP",
                ].map((pill) => (
                  <span
                    key={pill}
                    className="rounded-full border-2 border-slate-900 bg-white px-4 py-1.5 shadow-[3px_3px_0_#0F172A]"
                  >
                    {pill}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* MECHANIC 2: STICKY STACK + TEXT MASK SCRUB (#what-it-does) */}
        <section id="what-it-does" className="relative w-full bg-white px-5 py-16 sm:px-10 sm:py-24 lg:px-14">
          <div className="mx-auto grid max-w-[1280px] grid-cols-1 gap-10 lg:grid-cols-12">
            {/* Left Pinned Column with Text/Mask Scrub */}
            <div className="lg:col-span-5">
              <div className="lg:sticky lg:top-[104px]">
                <div
                  ref={(el) => {
                    maskRefs.current[0] = el;
                  }}
                  className="border-b-2 border-slate-900 pb-5"
                >
                  <h2 className="ft-display relative text-3xl font-extrabold leading-tight tracking-tight text-slate-300 sm:text-4xl">
                    <span>A compliance safety net explained simply</span>
                    <span
                      aria-hidden="true"
                      className="ft-mask-scrub-overlay pointer-events-none absolute inset-0 text-slate-900"
                    >
                      A <span className="ft-heading-mark">compliance safety net</span> explained
                      simply
                    </span>
                  </h2>
                </div>
                <p className="mt-4 text-base font-medium leading-relaxed text-slate-700">
                  Lending laws cap interest rates, prohibit hidden charges, and set strict notice
                  periods. Checking every loan manually is exhausting, and ordinary chatbots fail on
                  arithmetic. Scroll to stack the three core safeguards.
                </p>
              </div>
            </div>

            {/* Right Column: Sticky Stack Cards scaling/dimming cleanly as the next overlaps */}
            <div className="space-y-6 lg:col-span-7 lg:pb-16">
              {STICKY_BENEFITS.map((item, idx) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    ref={(el) => {
                      stackCardRefs.current[idx] = el;
                    }}
                    className={`ft-sticky-card ${item.boxCls} ${item.stickyTopCls} rounded-3xl p-6 lg:sticky`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl border-2 border-slate-900 bg-white text-[#1D4ED8] shadow-[3px_3px_0_#0F172A]">
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="rounded-full border-2 border-slate-900 bg-white px-3 py-1 font-mono text-xs font-extrabold text-slate-900">
                        {item.num} · {item.proofBadge}
                      </span>
                    </div>
                    <h3 className="ft-display mt-5 text-xl font-extrabold text-slate-900">
                      {item.title}
                    </h3>
                    <p className="mt-2.5 text-sm font-medium leading-relaxed text-slate-800">
                      {item.plainCopy}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* MECHANIC 3: HORIZONTAL RAIL — Pin tall wrapper and translate flex track along X on vertical scroll */}
        <section
          id="rail-modules"
          ref={railPinRef}
          className="relative w-full border-t-2 border-slate-900 bg-[#F1F5F9] lg:h-[320dvh]"
        >
          <div className="px-5 py-16 sm:px-10 lg:sticky lg:top-[76px] lg:flex lg:h-[calc(100dvh-76px)] lg:flex-col lg:justify-center lg:overflow-hidden lg:px-14 lg:py-8">
            <div className="mx-auto w-full max-w-[1280px]">
              <div
                ref={(el) => {
                  maskRefs.current[1] = el;
                }}
                className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-slate-900 pb-4"
              >
                <div>
                  <h2 className="ft-display relative text-3xl font-extrabold tracking-tight text-slate-300 sm:text-4xl">
                    <span>Everything built into the software</span>
                    <span
                      aria-hidden="true"
                      className="ft-mask-scrub-overlay pointer-events-none absolute inset-0 text-slate-900"
                    >
                      Everything built into <span className="ft-heading-mark">the software</span>
                    </span>
                  </h2>
                  <p className="mt-1.5 max-w-[58ch] text-sm font-medium text-slate-700">
                    Scroll down on desktop to glide horizontally across all twelve compliance
                    workspaces.
                  </p>
                </div>

                <span className="rounded-full border-2 border-slate-900 bg-white px-3.5 py-1 font-mono text-xs font-extrabold text-[#1D4ED8] shadow-[3px_3px_0_#0F172A]">
                  {String(railIdx + 1).padStart(2, "0")} /{" "}
                  {String(SOFTWARE_MODULES.length).padStart(2, "0")}
                </span>
              </div>

              <div className="mt-8 overflow-visible">
                <div
                  ref={railTrackRef}
                  className="ft-rail-track grid grid-cols-1 gap-5 md:grid-cols-2 lg:flex lg:w-max lg:flex-nowrap lg:gap-6"
                >
                  {SOFTWARE_MODULES.map((mod) => {
                    const Icon = mod.icon;
                    return (
                      <button
                        key={mod.tab}
                        type="button"
                        onClick={() => onNavigate(mod.tab)}
                        className="ft-brutal-interactive group w-full cursor-pointer text-left lg:w-[350px] lg:shrink-0"
                      >
                        <div className="ft-brutal-surface ft-brutal-box flex h-full flex-col justify-between rounded-3xl p-6">
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl border-2 border-slate-900 bg-[#EFF6FF] text-[#1D4ED8]">
                                <Icon className="h-5 w-5" aria-hidden="true" />
                              </span>
                              <span className="rounded-full border-2 border-slate-900 bg-slate-100 px-3 py-0.5 font-mono text-[11px] font-extrabold text-slate-800">
                                {mod.tag}
                              </span>
                            </div>
                            <h3 className="ft-display mt-5 text-xl font-extrabold text-slate-900">
                              {mod.title}
                            </h3>
                            <p className="mt-2.5 text-sm font-medium leading-relaxed text-slate-700">
                              {mod.plainDesc}
                            </p>
                          </div>
                          <div className="mt-5 flex items-center gap-1.5 pt-2 text-xs font-extrabold text-[#1D4ED8] group-hover:underline">
                            <span>Open workspace</span>
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Core Platform Workflows & Interactive Specimen */}
        <section
          id="capabilities"
          className="w-full border-t-2 border-slate-900 bg-white px-5 py-16 sm:px-10 sm:py-20 lg:px-14"
        >
          <div className="mx-auto max-w-[1280px]">
            <div
              ref={(el) => {
                maskRefs.current[2] = el;
              }}
              className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-slate-900 pb-5"
            >
              <div>
                <h2 className="ft-display relative text-3xl font-extrabold tracking-tight text-slate-300 sm:text-4xl">
                  <span>See Deterministic Math in Action</span>
                  <span
                    aria-hidden="true"
                    className="ft-mask-scrub-overlay pointer-events-none absolute inset-0 text-slate-900"
                  >
                    See <span className="ft-heading-mark">Deterministic Math</span> in Action
                  </span>
                </h2>
                <p className="mt-2 max-w-[58ch] text-sm font-medium leading-relaxed text-slate-700">
                  Toggle Fail/Pass below to trace exact statutory comparison, or jump straight into
                  any workflow.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("rules")}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border-2 border-slate-900 bg-[#1D4ED8] px-5 py-2 text-xs font-extrabold text-white shadow-[3px_3px_0_#0F172A] transition hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#1E40AF]"
              >
                <span>Open Compliance Workbench</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-7 lg:grid-cols-12">
              <div className="ft-brutal-box rounded-3xl p-6 lg:col-span-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="ft-display text-xl font-extrabold text-slate-900">
                    {specimen.rule}
                  </h3>

                  <div
                    className="inline-flex rounded-full border-2 border-slate-900 bg-slate-100 p-1"
                    role="group"
                    aria-label="Test specimen verdict"
                  >
                    <button
                      type="button"
                      aria-pressed={specimenMode === "FAIL"}
                      onClick={() => setSpecimenMode("FAIL")}
                      className={`min-h-[36px] cursor-pointer rounded-full px-3.5 py-1 text-xs font-extrabold transition ${
                        specimenMode === "FAIL"
                          ? "bg-[#DC2626] text-white shadow-xs"
                          : "text-slate-700 hover:text-slate-900"
                      }`}
                    >
                      Fail Case
                    </button>
                    <button
                      type="button"
                      aria-pressed={specimenMode === "PASS"}
                      onClick={() => setSpecimenMode("PASS")}
                      className={`min-h-[36px] cursor-pointer rounded-full px-3.5 py-1 text-xs font-extrabold transition ${
                        specimenMode === "PASS"
                          ? "bg-[#059669] text-white shadow-xs"
                          : "text-slate-700 hover:text-slate-900"
                      }`}
                    >
                      Pass Case
                    </button>
                  </div>
                </div>

                <div className="mt-5 rounded-2xl border-2 border-slate-900 bg-[#F8FAFC] p-4">
                  <div className="flex items-center justify-between gap-2 border-b-2 border-slate-900/15 pb-3">
                    <span className="font-mono text-xs font-extrabold text-slate-800">
                      RuleEvaluator TRACE
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border-2 border-slate-900 px-3 py-0.5 font-mono text-xs font-extrabold ${
                        specimenMode === "FAIL"
                          ? "bg-[#FEF2F2] text-[#991B1B]"
                          : "bg-[#ECFDF5] text-[#065F46]"
                      }`}
                    >
                      {specimenMode === "FAIL" ? (
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{specimen.badge}</span>
                    </span>
                  </div>

                  <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border-2 border-slate-900 bg-white p-3.5">
                      <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Observed Loan Input
                      </span>
                      <span className="mt-1 block font-mono text-sm font-extrabold text-slate-900">
                        {specimen.observed}
                      </span>
                    </div>
                    <div className="rounded-xl border-2 border-slate-900 bg-white p-3.5">
                      <span className="block font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                        Statutory Limit
                      </span>
                      <span className="mt-1 block font-mono text-sm font-extrabold text-[#1D4ED8]">
                        {specimen.expected}
                      </span>
                    </div>
                  </div>

                  <p className="mt-3.5 flex items-center gap-2 text-xs font-bold text-slate-700">
                    <BarChart3 className="h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
                    <span>{specimen.note}</span>
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:col-span-6">
                {CAPABILITY_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.tab}
                      type="button"
                      onClick={() => onNavigate(card.tab)}
                      className="ft-brutal-interactive group w-full cursor-pointer text-left"
                    >
                      <div className="ft-brutal-surface ft-brutal-box flex items-center justify-between gap-4 rounded-2xl p-5">
                        <div className="flex items-start gap-4">
                          <span
                            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${card.iconBg} ${card.iconColor}`}
                          >
                            <Icon className="h-5 w-5" aria-hidden="true" />
                          </span>
                          <div>
                            <h3 className="ft-display text-base font-extrabold text-slate-900">
                              {card.title}
                            </h3>
                            <p className="mt-1 text-xs font-medium leading-relaxed text-slate-700">
                              {card.summary}
                            </p>
                          </div>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border-2 border-slate-900 bg-slate-100 px-3 py-1.5 text-xs font-extrabold text-slate-900 transition group-hover:bg-[#1D4ED8] group-hover:text-white">
                          <span>{card.actionLabel}</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* How Checks Are Verified — Text/Mask Scrub Heading + 4 Bold Cards */}
        <section
          id="the-working"
          className="w-full border-t-2 border-slate-900 bg-[#EFF6FF] px-5 py-16 sm:px-10 sm:py-20 lg:px-14"
        >
          <div className="mx-auto max-w-[1280px]">
            <div
              ref={(el) => {
                maskRefs.current[3] = el;
              }}
              className="border-b-2 border-slate-900 pb-5"
            >
              <h2 className="ft-display relative text-3xl font-extrabold tracking-tight text-slate-300 sm:text-4xl">
                <span>How checks are verified</span>
                <span
                  aria-hidden="true"
                  className="ft-mask-scrub-overlay pointer-events-none absolute inset-0 text-slate-900"
                >
                  How checks are <span className="ft-heading-mark">verified</span>
                </span>
              </h2>
              <p className="mt-2 max-w-[64ch] text-sm font-medium leading-relaxed text-slate-700">
                AI drafts candidate checks; calibrated decimal math and formal proofs decide every
                verdict cleanly from start to finish.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4">
              {PIPELINE_STAGES.map((stage) => (
                <article
                  key={stage.step}
                  className="ft-brutal-box flex flex-col justify-between rounded-2xl p-6"
                >
                  <div>
                    <span
                      className={`inline-flex items-center rounded-lg border-2 px-3 py-1 font-mono text-xs font-extrabold ${stage.chipCls}`}
                    >
                      STEP {stage.step}
                    </span>
                    <h3 className="ft-display mt-4 text-lg font-extrabold text-slate-900">
                      {stage.title}
                    </h3>
                    <p className="mt-2 text-sm font-medium leading-relaxed text-slate-700">
                      {stage.detail}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* MECHANIC 4: TEXT MASK SCRUB + CONTINUOUS OPPOSING CARD SCRUB (#inspiration) */}
        <section
          id="inspiration"
          className="w-full border-t-2 border-slate-900 bg-white px-5 py-16 sm:px-10 sm:py-20 lg:px-14"
        >
          <div className="mx-auto max-w-[1280px]">
            <div
              ref={(el) => {
                maskRefs.current[4] = el;
              }}
              className="border-b-2 border-slate-900 pb-5"
            >
              <h2 className="ft-display relative text-3xl font-extrabold tracking-tight text-slate-300 sm:text-4xl">
                <span>Math over chatbot guesswork</span>
                <span
                  aria-hidden="true"
                  className="ft-mask-scrub-overlay pointer-events-none absolute inset-0 text-slate-900"
                >
                  Math over <span className="ft-heading-mark">chatbot guesswork</span>
                </span>
              </h2>
              <p className="mt-2 max-w-[66ch] text-sm font-medium leading-relaxed text-slate-700">
                Regulated lending audits require deterministic math, explicit missing-field pauses,
                and erasable borrower privacy vaults.
              </p>
            </div>

            <div
              ref={compareSectionRef}
              className="mt-10 grid grid-cols-1 gap-7 lg:grid-cols-2"
            >
              <div className="ft-compare-left ft-brutal-box-coral rounded-3xl p-6">
                <span className="inline-flex items-center rounded-full border-2 border-slate-900 bg-white px-3.5 py-1 font-mono text-xs font-extrabold text-[#991B1B]">
                  TYPICAL AI WRAPPER
                </span>
                <h3 className="ft-display mt-4 text-xl font-extrabold text-slate-900">
                  Hidden assumptions &amp; silent failures
                </h3>
                <ul className="mt-4 space-y-3.5 text-sm font-semibold leading-relaxed text-slate-800">
                  <li className="flex items-start gap-2.5">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" aria-hidden="true" />
                    <span>Estimates decimal APR caps and penalty days through word guessing.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" aria-hidden="true" />
                    <span>Silently marks incomplete loan sheets as safe when key lines are absent.</span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626]" aria-hidden="true" />
                    <span>Sends raw customer records off-host with no selective erasure log.</span>
                  </li>
                </ul>
              </div>

              <div className="ft-compare-right ft-brutal-box-mint rounded-3xl p-6">
                <span className="inline-flex items-center rounded-full border-2 border-slate-900 bg-white px-3.5 py-1 font-mono text-xs font-extrabold text-[#065F46]">
                  OUR ARCHITECTURE
                </span>
                <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <h3 className="ft-display text-xl font-extrabold text-slate-900">
                      Compiler precision with legal receipts
                    </h3>
                    <ul className="mt-3.5 space-y-3.5 text-sm font-semibold leading-relaxed text-slate-800">
                      <li className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]" aria-hidden="true" />
                        <span>Rules run as exact Java ASTs and BigDecimal interest math.</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#059669]" aria-hidden="true" />
                        <span>Missing disclosures stop clearly as Review Needed with exact fields.</span>
                      </li>
                      <li className="flex items-start gap-2.5">
                        <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
                        <span>Runs locally on a 16 GB laptop or via optional encrypted API keys.</span>
                      </li>
                    </ul>
                  </div>

                  <figure className="shrink-0 sm:w-36">
                    <img
                      src={`${import.meta.env.BASE_URL}plates/counsel-portrait.webp`}
                      alt="Financial Compliance Counsel reading an open RBI statutory rule book"
                      width={640}
                      height={640}
                      loading="lazy"
                      className="aspect-square w-32 rounded-2xl border-2 border-slate-900 bg-white object-cover shadow-[4px_4px_0_#0F172A] sm:w-36"
                    />
                  </figure>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* How to Use Guide */}
        <section
          id="how-to-use"
          className="w-full border-t-2 border-slate-900 bg-[#F1F5F9] px-5 py-16 sm:px-10 sm:py-20 lg:px-14"
        >
          <div className="mx-auto max-w-[1280px]">
            <div
              ref={(el) => {
                maskRefs.current[5] = el;
              }}
              className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-slate-900 pb-5"
            >
              <div>
                <h2 className="ft-display relative text-3xl font-extrabold tracking-tight text-slate-300 sm:text-4xl">
                  <span>Start verifying in four steps</span>
                  <span
                    aria-hidden="true"
                    className="ft-mask-scrub-overlay pointer-events-none absolute inset-0 text-slate-900"
                  >
                    Start verifying in <span className="ft-heading-mark">four steps</span>
                  </span>
                </h2>
                <p className="mt-2 max-w-[60ch] text-sm font-medium text-slate-700">
                  Pick any step below to configure AI inference, test rules safely, or audit loan
                  files.
                </p>
              </div>
              <span className="rounded-full border-2 border-slate-900 bg-[#EFF6FF] px-4 py-1 font-mono text-xs font-extrabold text-[#1D4ED8] shadow-[3px_3px_0_#0F172A]">
                Step {activeGuideIdx + 1} of {HOW_TO_USE_STEPS.length}
              </span>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-7 lg:grid-cols-[0.44fr_0.56fr] lg:items-start">
              <div className="space-y-3" role="tablist" aria-label="How to use steps">
                {HOW_TO_USE_STEPS.map((item, idx) => {
                  const selected = idx === activeGuideIdx;
                  return (
                    <button
                      key={item.id}
                      id={`guide-step-${item.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls="how-to-use-panel"
                      onClick={() => setActiveGuideIdx(idx)}
                      className={`flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border-2 border-slate-900 px-4 py-3 text-left text-sm font-extrabold transition ${
                        selected
                          ? "bg-[#EFF6FF] text-[#1D4ED8] shadow-[4px_4px_0_#1D4ED8]"
                          : "bg-white text-slate-800 shadow-[3px_3px_0_#0F172A] hover:-translate-x-0.5 hover:-translate-y-0.5"
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <span
                          className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-900 font-mono text-xs font-extrabold ${
                            selected
                              ? "bg-[#1D4ED8] text-white"
                              : "bg-slate-100 text-slate-800"
                          }`}
                        >
                          {idx + 1}
                        </span>
                        <span>{item.shortTitle}</span>
                      </span>
                      <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>

              <div id="how-to-use-panel" role="tabpanel" className="ft-brutal-box rounded-3xl p-7">
                <div className="flex items-center gap-3.5">
                  <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2 border-slate-900 bg-[#1D4ED8] text-white shadow-[3px_3px_0_#0F172A]">
                    <GuideIcon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="ft-display text-xl font-extrabold text-slate-900">
                    {currentGuide.heading}
                  </h3>
                </div>

                <p className="mt-4 text-sm font-medium leading-relaxed text-slate-700">
                  {currentGuide.instructions}
                </p>

                <div className="mt-4 rounded-xl border-2 border-slate-900 bg-[#F8FAFC] p-4 font-mono text-xs font-bold text-slate-900">
                  {currentGuide.exampleText}
                </div>

                <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigate(currentGuide.targetTab)}
                    className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-full border-2 border-slate-900 bg-[#1D4ED8] px-5 py-2 text-xs font-extrabold text-white shadow-[3px_3px_0_#0F172A] transition hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#1E40AF]"
                  >
                    <span>{currentGuide.ctaLabel}</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600">
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>All telemetry redacted &amp; hashed</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Studio Footer With 3D Statutory Book (Left) & 3D Justice Scales (Right) */}
      <footer className="relative w-full overflow-x-clip border-t-2 border-slate-900 bg-white px-5 py-14 sm:px-10 lg:flex lg:min-h-[340px] lg:items-center lg:px-14 lg:py-16">
        <Suspense fallback={null}>
          <NeobrutalistBg3D specimenMode={specimenMode} theme="fintech" centerWidthPx={640} />
        </Suspense>

        <div className="ft-brutal-box relative z-30 mx-auto flex w-full max-w-[640px] flex-col items-center rounded-3xl p-7 text-center">
          <div className="flex items-center gap-2.5 text-sm font-extrabold tracking-tight text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border-2 border-slate-900 bg-[#1D4ED8] text-white shadow-[2px_2px_0_#0F172A]">
              <BrandMark />
            </span>
            <span className="ft-display text-base font-extrabold">code-as-auditor</span>
          </div>

          <p className="mt-3 max-w-[46ch] text-sm font-semibold leading-relaxed text-slate-700">
            Deterministic Regulatory Compliance Workbench — compile circulars, run exact math
            audits, and verify cryptographic proofs offline or via your API key.
          </p>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate("demo")}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-full border-2 border-slate-900 bg-[#1D4ED8] px-4 py-1.5 text-xs font-extrabold text-white shadow-[3px_3px_0_#0F172A] transition hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#1E40AF]"
            >
              <span>Rule Sandbox (#demo)</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate("rules")}
              className="inline-flex min-h-[40px] cursor-pointer items-center rounded-full border-2 border-slate-900 bg-white px-4 py-1.5 text-xs font-extrabold text-slate-900 shadow-[3px_3px_0_#0F172A] transition hover:-translate-x-0.5 hover:-translate-y-0.5 hover:bg-[#EFF6FF]"
            >
              Open Workbench
            </button>
            <button
              type="button"
              onClick={() => onNavigate("settings")}
              className="inline-flex min-h-[40px] cursor-pointer items-center rounded-full border-2 border-slate-900 bg-slate-100 px-4 py-1.5 text-xs font-extrabold text-slate-800 transition hover:bg-slate-200"
            >
              LLM Settings
            </button>
          </div>

          <nav aria-label="Platform sitemap links" className="mt-5 flex flex-wrap items-center justify-center gap-2">
            {(
              [
                ["demo", "#demo"],
                ["gate", "#gate"],
                ["rules", "#rules"],
                ["packs", "#packs"],
                ["cases", "#cases"],
                ["docs", "#docs"],
                ["batches", "#batches"],
                ["diff", "#diff"],
                ["qa", "#qa"],
                ["trust", "#trust"],
                ["webhooks", "#webhooks"],
                ["jobs", "#jobs"],
                ["health", "#health"],
                ["settings", "#settings"],
              ] as Array<[TabId, string]>
            ).map(([tab, label]) => (
              <button
                key={tab}
                type="button"
                onClick={() => onNavigate(tab)}
                className="cursor-pointer rounded-full border border-slate-300 bg-slate-50 px-3 py-1 font-mono text-[11px] font-bold text-slate-700 transition hover:border-slate-900 hover:bg-[#EFF6FF] hover:text-[#1D4ED8]"
              >
                {label}
              </button>
            ))}
          </nav>

          <p className="mt-5 text-[11px] font-bold text-slate-500">
            Code-as-Auditor · RBI KFS 2025 · Z3 SMT Formal Proofs · C2SP Tessera Witness Log
          </p>
        </div>
      </footer>
    </div>
  );
}
