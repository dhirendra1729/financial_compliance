import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  complianceApi,
  setAuthToken,
  type AuthMode,
  type DevPersona,
} from "./api";

export const AUTH_STORAGE_KEY = "kfs_auth_session_v1";

export interface AuthSession {
  token: string;
  subject: string;
  tenantId: string;
  roles: string[];
  primaryRole: string;
  displayName: string;
  personaId?: string;
  expiresAt?: string;
}

export interface AuthContextValue {
  authMode: AuthMode;
  oidcConfigured: boolean;
  oidcIssuerUri: string;
  personas: DevPersona[];
  session: AuthSession | null;
  loading: boolean;
  authError: string | null;
  switchPersona: (personaId: string) => Promise<void>;
  setOidcBearerToken: (token: string) => Promise<void>;
  signOut: () => void;
  refreshAuth: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function isSessionExpired(expiresAt?: string): boolean {
  if (!expiresAt) return false;
  const ms = Date.parse(expiresAt);
  if (Number.isNaN(ms)) return false;
  return ms <= Date.now() + 5_000;
}

function readStoredSession(): AuthSession | null {
  try {
    const raw = window.sessionStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (
      !parsed ||
      typeof parsed.token !== "string" ||
      !parsed.token.trim() ||
      typeof parsed.subject !== "string" ||
      typeof parsed.tenantId !== "string"
    ) {
      return null;
    }
    if (isSessionExpired(parsed.expiresAt)) {
      window.sessionStorage.removeItem(AUTH_STORAGE_KEY);
      return null;
    }
    const roles = Array.isArray(parsed.roles)
      ? parsed.roles.filter((r): r is string => typeof r === "string")
      : [];
    return {
      token: parsed.token,
      subject: parsed.subject,
      tenantId: parsed.tenantId,
      roles,
      primaryRole:
        typeof parsed.primaryRole === "string" && parsed.primaryRole
          ? parsed.primaryRole
          : roles[0] ?? "VIEWER",
      displayName:
        typeof parsed.displayName === "string" && parsed.displayName
          ? parsed.displayName
          : parsed.subject,
      personaId: typeof parsed.personaId === "string" ? parsed.personaId : undefined,
      expiresAt: typeof parsed.expiresAt === "string" ? parsed.expiresAt : undefined,
    };
  } catch {
    return null;
  }
}

function persistSession(next: AuthSession | null): void {
  try {
    if (next) {
      window.sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(next));
    } else {
      window.sessionStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [authMode, setAuthMode] = useState<AuthMode>("offline");
  const [oidcConfigured, setOidcConfigured] = useState(false);
  const [oidcIssuerUri, setOidcIssuerUri] = useState("");
  const [personas, setPersonas] = useState<DevPersona[]>([]);
  const [session, setSession] = useState<AuthSession | null>(() => {
    const stored = readStoredSession();
    setAuthToken(stored?.token ?? null);
    return stored;
  });
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const applySession = useCallback((next: AuthSession | null) => {
    setAuthToken(next?.token ?? null);
    persistSession(next);
    setSession(next);
  }, []);

  const switchPersona = useCallback(
    async (personaId: string) => {
      setAuthError(null);
      const minted = await complianceApi.issueDevToken(personaId);
      const nextSession: AuthSession = {
        token: minted.token,
        subject: minted.subject,
        tenantId: minted.tenantId,
        roles: minted.roles ?? [],
        primaryRole: minted.roles?.[0] ?? "VIEWER",
        displayName: minted.displayName || minted.subject,
        personaId,
        expiresAt: minted.expiresAt,
      };
      applySession(nextSession);
    },
    [applySession]
  );

  const setOidcBearerToken = useCallback(
    async (rawToken: string) => {
      const cleaned = rawToken.trim().replace(/^Bearer\s+/i, "");
      if (!cleaned) {
        setAuthError("Please paste a valid Enterprise SSO Bearer JWT token.");
        throw new Error("Bearer token is required.");
      }
      setAuthError(null);
      try {
        const principal = await complianceApi.getCurrentUser(cleaned);
        const roles = Array.isArray(principal.roles) ? principal.roles : [];
        const nextSession: AuthSession = {
          token: cleaned,
          subject: principal.subject,
          tenantId: principal.tenantId,
          roles,
          primaryRole: principal.primaryRole || roles[0] || "VIEWER",
          displayName: principal.displayName || principal.subject,
        };
        applySession(nextSession);
      } catch (err) {
        applySession(null);
        const msg = err instanceof Error ? err.message : "Could not verify SSO token.";
        setAuthError(msg);
        throw err;
      }
    },
    [applySession]
  );

  const signOut = useCallback(() => {
    setAuthError(null);
    applySession(null);
  }, [applySession]);

  const refreshAuth = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    try {
      const modeRes = await complianceApi.getAuthMode();
      if (!modeRes || typeof modeRes !== "object" || typeof modeRes.mode !== "string") {
        setAuthMode("offline");
        setPersonas([]);
        setOidcConfigured(false);
        setOidcIssuerUri("");
        return;
      }

      const normalized = modeRes.mode.trim().toLowerCase();
      if (normalized === "dev") {
        const availablePersonas = Array.isArray(modeRes.personas) ? modeRes.personas : [];
        setAuthMode("dev");
        setOidcConfigured(false);
        setOidcIssuerUri("");
        setPersonas(availablePersonas);

        const stored = readStoredSession();
        if (stored && !isSessionExpired(stored.expiresAt)) {
          applySession(stored);
          return;
        }

        const defaultPersonaId = availablePersonas[0]?.personaId ?? "officer-alpha";
        try {
          const minted = await complianceApi.issueDevToken(defaultPersonaId);
          if (minted && typeof minted.token === "string" && minted.token) {
            applySession({
              token: minted.token,
              subject: minted.subject,
              tenantId: minted.tenantId,
              roles: minted.roles ?? [],
              primaryRole: minted.roles?.[0] ?? "VIEWER",
              displayName: minted.displayName || minted.subject,
              personaId: defaultPersonaId,
              expiresAt: minted.expiresAt,
            });
          }
        } catch (err) {
          setAuthError(err instanceof Error ? err.message : "Failed to initialize dev session.");
        }
        return;
      }

      if (normalized === "oidc") {
        setAuthMode("oidc");
        setOidcConfigured(Boolean(modeRes.oidcConfigured));
        setOidcIssuerUri(modeRes.oidcIssuerUri ?? "");
        setPersonas([]);

        const stored = readStoredSession();
        if (stored) {
          try {
            const principal = await complianceApi.getCurrentUser(stored.token);
            const roles = Array.isArray(principal.roles) ? principal.roles : [];
            applySession({
              token: stored.token,
              subject: principal.subject,
              tenantId: principal.tenantId,
              roles,
              primaryRole: principal.primaryRole || roles[0] || "VIEWER",
              displayName: principal.displayName || principal.subject,
            });
          } catch {
            applySession(null);
          }
        } else {
          applySession(null);
        }
        return;
      }

      setAuthMode("offline");
      setPersonas([]);
    } catch {
      setAuthMode("offline");
      setPersonas([]);
    } finally {
      setLoading(false);
    }
  }, [applySession]);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const value = useMemo<AuthContextValue>(
    () => ({
      authMode,
      oidcConfigured,
      oidcIssuerUri,
      personas,
      session,
      loading,
      authError,
      switchPersona,
      setOidcBearerToken,
      signOut,
      refreshAuth,
    }),
    [
      authMode,
      oidcConfigured,
      oidcIssuerUri,
      personas,
      session,
      loading,
      authError,
      switchPersona,
      setOidcBearerToken,
      signOut,
      refreshAuth,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
