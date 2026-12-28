import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Activity,
  CornerDownLeft,
  Cpu,
  Database,
  FileText,
  FlaskConical,
  GitCompare,
  Home,
  KeyRound,
  ListTodo,
  MessageSquare,
  Moon,
  Package,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Scale,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Sparkles,
  Sun,
  UserCheck,
  Webhook,
  Zap,
} from "lucide-react";
import type { AuthMode, DevPersona, LlmRuntimeMode } from "../lib/api";
import type { RouteView } from "./ui";

export interface CommandPaletteItem {
  id: string;
  label: string;
  section: "Workspaces" | "Routes" | "Preferences" | "AI Engine" | "Switch Persona";
  hint?: string;
  keywords: string;
  active?: boolean;
  icon: typeof Scale;
  onSelect: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  activeRoute: RouteView;
  onNavigate: (route: RouteView) => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  onToggleSidebar?: () => void;
  onToggleBottomPanel?: () => void;
  onToggleRightPanel?: () => void;
  onToggleAgent?: () => void;
  activeLlmMode: LlmRuntimeMode;
  onSwitchLlmMode: (mode: LlmRuntimeMode) => void;
  authMode?: AuthMode;
  personas?: DevPersona[];
  activePersonaId?: string | null;
  onSelectPersona?: (personaId: string) => void;
}

const WORKSPACE_ROUTES: Array<{
  route: RouteView;
  label: string;
  section: "Workspaces" | "Routes";
  hint: string;
  keywords: string;
  icon: typeof Scale;
}> = [
  {
    route: "gate",
    label: "Decision Gate",
    section: "Workspaces",
    hint: "Core Checks",
    keywords: "gate pre-disbursal decision evaluate allow hold block",
    icon: Zap,
  },
  {
    route: "docs",
    label: "Document Checks",
    section: "Workspaces",
    hint: "Core Checks",
    keywords: "docs pdf kfs upload audit extraction",
    icon: FileText,
  },
  {
    route: "batches",
    label: "Spreadsheet Batch",
    section: "Workspaces",
    hint: "Core Checks",
    keywords: "csv batch spreadsheet mapping portfolio",
    icon: Database,
  },
  {
    route: "cases",
    label: "Exceptions & Waivers",
    section: "Workspaces",
    hint: "Core Checks",
    keywords: "cases exceptions waivers sla triage ipi",
    icon: ShieldAlert,
  },
  {
    route: "diff",
    label: "Rule Impact",
    section: "Workspaces",
    hint: "Core Checks",
    keywords: "diff impact changes shadow compare",
    icon: GitCompare,
  },
  {
    route: "rules",
    label: "Rules & Approval",
    section: "Workspaces",
    hint: "Rules & Packs",
    keywords: "rules approval draft compile ast review queue",
    icon: Scale,
  },
  {
    route: "packs",
    label: "Jurisdiction Packs",
    section: "Workspaces",
    hint: "Rules & Packs",
    keywords: "packs signed jurisdiction rbi maharashtra installer",
    icon: Package,
  },
  {
    route: "qa",
    label: "Policy Chat",
    section: "Workspaces",
    hint: "Rules & Packs",
    keywords: "chat qa assistant citations rag policy",
    icon: MessageSquare,
  },
  {
    route: "trust",
    label: "Logs & Privacy",
    section: "Workspaces",
    hint: "Trust & Ops",
    keywords: "trust ledger tessera merkle privacy erasure shred",
    icon: Shield,
  },
  {
    route: "webhooks",
    label: "Webhooks & DLQ",
    section: "Workspaces",
    hint: "Trust & Ops",
    keywords: "webhooks dlq dead letter queue retry",
    icon: Webhook,
  },
  {
    route: "jobs",
    label: "Async Jobs",
    section: "Workspaces",
    hint: "Trust & Ops",
    keywords: "jobs background queue worker",
    icon: ListTodo,
  },
  {
    route: "health",
    label: "System Health",
    section: "Workspaces",
    hint: "Trust & Ops",
    keywords: "health status postgres spring ollama tessera",
    icon: Activity,
  },
  {
    route: "settings",
    label: "AI & Keys",
    section: "Workspaces",
    hint: "Trust & Ops",
    keywords: "settings llm byok api key openai anthropic gemini ollama",
    icon: Settings,
  },
  {
    route: "demo",
    label: "Rule Sandbox (#demo)",
    section: "Routes",
    hint: "Practice",
    keywords: "demo sandbox practice test ast",
    icon: FlaskConical,
  },
  {
    route: "home",
    label: "Landing Page (#home)",
    section: "Routes",
    hint: "Overview",
    keywords: "home landing marketing overview",
    icon: Home,
  },
];

export function CommandPalette({
  open,
  onClose,
  activeRoute,
  onNavigate,
  theme,
  onToggleTheme,
  onToggleSidebar,
  onToggleBottomPanel,
  onToggleRightPanel,
  onToggleAgent,
  activeLlmMode,
  onSwitchLlmMode,
  authMode,
  personas = [],
  activePersonaId,
  onSelectPersona,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const listboxId = useId();

  const items = useMemo<CommandPaletteItem[]>(() => {
    const list: CommandPaletteItem[] = WORKSPACE_ROUTES.map((item) => ({
      id: `route-${item.route}`,
      label: item.label,
      section: item.section,
      hint: item.hint,
      keywords: `${item.label} ${item.hint} ${item.keywords}`.toLowerCase(),
      active: activeRoute === item.route,
      icon: item.icon,
      onSelect: () => onNavigate(item.route),
    }));

    list.push({
      id: "toggle-theme",
      label: theme === "dark" ? "Switch to Crisp Light Theme" : "Switch to IDE Dark Theme",
      section: "Preferences",
      hint: theme === "dark" ? "Dark -> Light" : "Light -> Dark",
      keywords: "theme dark light color appearance mode toggle",
      icon: theme === "dark" ? Sun : Moon,
      onSelect: onToggleTheme,
    });

    if (onToggleSidebar) {
      list.push({
        id: "toggle-sidebar",
        label: "Toggle Primary Sidebar",
        section: "Preferences",
        hint: "⌘B",
        keywords: "toggle hide show collapse sidebar explorer left panel",
        icon: PanelLeft,
        onSelect: onToggleSidebar,
      });
    }

    if (onToggleBottomPanel) {
      list.push({
        id: "toggle-bottom-panel",
        label: "Toggle Bottom Output Panel",
        section: "Preferences",
        hint: "⌘J",
        keywords: "toggle hide show collapse bottom output terminal console panel",
        icon: PanelBottom,
        onSelect: onToggleBottomPanel,
      });
    }

    if (onToggleRightPanel) {
      list.push({
        id: "toggle-right-panel",
        label: "Toggle Right Inspector Panel",
        section: "Preferences",
        hint: "⌘\\",
        keywords: "toggle hide show collapse right inspector panel",
        icon: PanelRight,
        onSelect: onToggleRightPanel,
      });
    }

    if (onToggleAgent) {
      list.push({
        id: "toggle-agent",
        label: "Toggle Compliance Agent (⌘I)",
        section: "Preferences",
        hint: "⌘I",
        keywords: "toggle hide show compliance agent copilot mcp chat assistant ai",
        icon: Sparkles,
        onSelect: onToggleAgent,
      });
    }

    list.push(
      {
        id: "llm-local",
        label: "Use Local LLM (Ollama)",
        section: "AI Engine",
        hint: activeLlmMode === "LOCAL_OLLAMA" ? "Active" : "Switch",
        keywords: "local llm ollama private airgap ai engine",
        active: activeLlmMode === "LOCAL_OLLAMA",
        icon: Cpu,
        onSelect: () => onSwitchLlmMode("LOCAL_OLLAMA"),
      },
      {
        id: "llm-byok",
        label: "Use API Key Mode (BYOK)",
        section: "AI Engine",
        hint: activeLlmMode === "BYOK_API" ? "Active" : "Switch",
        keywords: "api key byok cloud openai anthropic gemini ai engine",
        active: activeLlmMode === "BYOK_API",
        icon: KeyRound,
        onSelect: () => onSwitchLlmMode("BYOK_API"),
      }
    );

    if (authMode === "dev" && onSelectPersona && personas.length > 0) {
      for (const persona of personas) {
        list.push({
          id: `persona-${persona.personaId}`,
          label: `${persona.displayName} (${persona.tenantId})`,
          section: "Switch Persona",
          hint: persona.role,
          keywords:
            `persona account role tenant ${persona.displayName} ${persona.tenantId} ${persona.role}`.toLowerCase(),
          active: activePersonaId === persona.personaId,
          icon: UserCheck,
          onSelect: () => onSelectPersona(persona.personaId),
        });
      }
    }

    return list;
  }, [
    activeRoute,
    onNavigate,
    theme,
    onToggleTheme,
    onToggleSidebar,
    onToggleBottomPanel,
    onToggleRightPanel,
    onToggleAgent,
    activeLlmMode,
    onSwitchLlmMode,
    authMode,
    personas,
    activePersonaId,
    onSelectPersona,
  ]);

  const filtered = useMemo(() => {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return items;
    return items.filter((item) => tokens.every((t) => item.keywords.includes(t)));
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery("");
    setSelectedIndex(0);
    inputRef.current?.focus({ preventScroll: true });
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });
    return () => {
      window.cancelAnimationFrame(raf);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
    };
  }, [open]);

  useEffect(() => {
    if (selectedIndex >= filtered.length) {
      setSelectedIndex(0);
    }
  }, [filtered.length, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Tab") {
        // Keep keyboard focus trapped on the command combobox while open
        e.preventDefault();
        inputRef.current?.focus({ preventScroll: true });
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (filtered.length > 0 ? (prev + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) =>
          filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === "Enter") {
        const chosen = filtered[selectedIndex];
        if (chosen) {
          e.preventDefault();
          chosen.onSelect();
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, filtered, selectedIndex, onClose]);

  if (!open) return null;

  const activeOptionId = filtered[selectedIndex]
    ? `${listboxId}-opt-${filtered[selectedIndex].id}`
    : undefined;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-[var(--wb-scrim)] px-4 pt-[12vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wb-overlay w-full max-w-[560px] overflow-hidden rounded-[6px]">
        <div className="flex items-center gap-2.5 border-b border-[var(--wb-hairline)] bg-[var(--wb-input-bg)] px-3.5 py-2.5">
          <Search className="h-4 w-4 shrink-0 text-[var(--wb-ink-3)]" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={listboxId}
            aria-autocomplete="list"
            aria-activedescendant={activeOptionId}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            placeholder="Jump to workspace, toggle theme, switch AI engine or persona…"
            aria-label="Search commands"
            className="w-full bg-transparent text-[13px] text-[var(--wb-ink)] placeholder:text-[var(--wb-ink-3)] focus:outline-none"
          />
          <kbd className="rounded-[3px] bg-[var(--wb-active-fill)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--wb-ink-3)]">
            Esc
          </kbd>
        </div>

        <div
          id={listboxId}
          aria-label="Command results"
          className="scroll-thin max-h-[360px] overflow-y-auto p-1"
          role="listbox"
        >
          {filtered.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-[var(--wb-ink-2)]">
              No matching commands for &ldquo;{query}&rdquo;.
            </p>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === selectedIndex;
              const prevSection = idx > 0 ? filtered[idx - 1].section : null;
              const showSection = item.section !== prevSection;
              return (
                <div key={item.id}>
                  {showSection && (
                    <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-[var(--wb-ink-3)]">
                      {item.section}
                    </div>
                  )}
                  <button
                    id={`${listboxId}-opt-${item.id}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={isSelected}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => {
                      item.onSelect();
                      onClose();
                    }}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[4px] px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                      isSelected
                        ? "bg-[var(--wb-accent-soft)] text-[var(--wb-ink)]"
                        : "bg-transparent text-[var(--wb-ink-2)] hover:bg-[var(--wb-hover-fill)] hover:text-[var(--wb-ink)]"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isSelected ? "text-[var(--wb-accent-hover)]" : "text-[var(--wb-ink-3)]"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate font-medium text-[var(--wb-ink)]">
                        {item.label}
                      </span>
                      {item.active && (
                        <span className="rounded-[3px] bg-[var(--wb-pass-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--wb-pass-ink)]">
                          Current
                        </span>
                      )}
                    </span>
                    <span className="flex shrink-0 items-center gap-2 font-mono text-[11px] text-[var(--wb-ink-3)]">
                      {item.hint && <span>{item.hint}</span>}
                      {isSelected && <CornerDownLeft className="h-3 w-3" aria-hidden="true" />}
                    </span>
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--wb-hairline)] bg-[var(--wb-surface-2)] px-3.5 py-1.5 font-mono text-[11px] text-[var(--wb-ink-3)]">
          <span>↑↓ navigate / ↵ select</span>
          <span>⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}
