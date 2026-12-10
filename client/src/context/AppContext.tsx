import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { apiFetch } from "../lib/api.ts";

export interface ScopedRole {
  id: number;
  roleCode: string;
  clubId: number | null;
  batchScope: string | null;
  tournamentId: number | null;
  auctionId: number | null;
  matchId: number | null;
}

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  college?: string;
  rollNumber: string | null;
  batch: string;
  programType?: string;
  currentSemester?: number;
  isGraduated?: boolean;
  gender?: string;
  hostel: string | null;
  avatarUrl: string | null;
  qrCodeToken: string;
  accountType: string;
  onboardingComplete: boolean;
  playerProfileId: number | null;
  roles: ScopedRole[];
}

export interface DemoPersona {
  id: number;
  name: string;
  email: string;
  batch: string;
  roles: string[];
}

export interface Announcement {
  id: number;
  title: string;
  body: string;
  isUrgentBanner: boolean;
  active: boolean;
  clubId: number | null;
  createdAt: string;
}

export interface BootstrapData {
  settings: {
    showAuctionInNav: boolean;
    showLiveAuctionInNav: boolean;
    currentTournamentId: number | null;
    overviewConfig: {
      headline: string;
      summary: string;
      upcomingTournaments: Array<{ name: string; window: string; mode: string }>;
    };
  };
  urgentBanner: Announcement | null;
  briefNotices: Announcement[];
  liveMatchCount: number;
  hasLiveMatches: boolean;
  onThisDay: {
    id: number;
    roundLabel: string;
    scoreSummary: string | null;
    resultNote: string | null;
    scheduledAt: string;
    tournamentName: string;
    academicYear: number;
    sportName: string;
  } | null;
  unreadNotificationsCount: number;
}

interface ToastItem {
  id: number;
  type: "success" | "error" | "info";
  message: string;
}

export type AppTheme = "dark" | "light";

interface AppContextValue {
  user: SessionUser | null;
  theme: AppTheme;
  setTheme: (theme: AppTheme) => void;
  demoSwitcherEnabled: boolean;
  testLoginEnabled: boolean;
  googleOAuthEnabled: boolean;
  demoPersonas: DemoPersona[];
  bootstrap: BootstrapData | null;
  archiveYears: number[];
  loading: boolean;
  refreshAll: () => Promise<void>;
  switchDemoPersona: (userId: number | null) => Promise<void>;
  logout: () => Promise<void>;
  logoutAll: () => Promise<void>;
  notifyToast: (type: "success" | "error" | "info", message: string) => void;
  hasRole: (roleCode: string) => boolean;
  hasGlobalSportsAuthority: boolean;
  sseConnected: boolean;
  reconnectSse: () => void;
  subscribeSse: (listener: (type: string, data: Record<string, unknown>) => void) => () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [theme, setThemeState] = useState<AppTheme>(() => {
    try {
      const saved = localStorage.getItem("iiitt-theme");
      if (saved === "light" || saved === "college") return "light";
      if (saved === "dark") return "dark";
    } catch {
      // ignore storage errors
    }
    return "dark";
  });

  const setTheme = useCallback((next: AppTheme) => {
    setThemeState(next);
    try {
      localStorage.setItem("iiitt-theme", next);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const isProjector = pathname === "/live-auction/projector";
    const effectiveTheme: AppTheme = isProjector ? "dark" : theme;

    document.documentElement.setAttribute("data-theme", effectiveTheme);
    if (effectiveTheme === "dark") {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [theme, pathname]);

  const [demoSwitcherEnabled, setDemoSwitcherEnabled] = useState(false);
  const [testLoginEnabled, setTestLoginEnabled] = useState(false);
  const [googleOAuthEnabled, setGoogleOAuthEnabled] = useState(false);
  const [demoPersonas, setDemoPersonas] = useState<DemoPersona[]>([]);
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [archiveYears, setArchiveYears] = useState<number[]>([]);
  const [loading, setLoading] = useState(true);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [sseEpoch, setSseEpoch] = useState(0);
  const sseConnectedRef = useRef(false);
  const sseListenersRef = useRef<Set<(type: string, data: Record<string, unknown>) => void>>(
    new Set()
  );

  const reconnectSse = useCallback(() => {
    setSseEpoch((e) => e + 1);
  }, []);

  useEffect(() => {
    sseConnectedRef.current = sseConnected;
  }, [sseConnected]);

  const subscribeSse = useCallback(
    (listener: (type: string, data: Record<string, unknown>) => void) => {
      sseListenersRef.current.add(listener);
      return () => {
        sseListenersRef.current.delete(listener);
      };
    },
    []
  );

  const notifyToast = useCallback((type: "success" | "error" | "info", message: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => {
      if (prev.some((t) => t.type === type && t.message === message)) {
        return prev;
      }
      return [...prev, { id, type, message }];
    });
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [meRes, bootRes, yearsRes] = await Promise.all([
        apiFetch<{
          user: SessionUser | null;
          demoSwitcherEnabled: boolean;
          testLoginEnabled?: boolean;
          googleOAuthEnabled?: boolean;
          demoPersonas: DemoPersona[];
        }>("/api/auth/me"),
        apiFetch<BootstrapData>("/api/bootstrap"),
        apiFetch<{ years: number[] }>("/api/archive/years"),
      ]);
      setUser(meRes.user);
      setDemoSwitcherEnabled(meRes.demoSwitcherEnabled);
      setTestLoginEnabled(Boolean(meRes.testLoginEnabled));
      setGoogleOAuthEnabled(Boolean(meRes.googleOAuthEnabled));
      setDemoPersonas(meRes.demoPersonas);
      setBootstrap(bootRes);
      setArchiveYears(yearsRes.years);
    } catch (err) {
      notifyToast("error", (err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [notifyToast]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  // Persistent single shared SSE connection; reconnects cleanly when auth identity changes
  const activeUserId = user?.id ?? null;
  useEffect(() => {
    if (loading) return;

    const es = new EventSource("/api/stream");
    let bootTimer: ReturnType<typeof setTimeout> | null = null;
    let meTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleBootstrapRefresh = () => {
      if (bootTimer) clearTimeout(bootTimer);
      // Wide jitter (250-1500ms) prevents a 1,200-client stampede on campus broadcasts
      bootTimer = setTimeout(() => {
        apiFetch<BootstrapData>("/api/bootstrap")
          .then(setBootstrap)
          .catch(() => {});
      }, 250 + Math.floor(Math.random() * 1250));
    };

    const scheduleMeRefresh = () => {
      if (meTimer) clearTimeout(meTimer);
      meTimer = setTimeout(() => {
        apiFetch<{
          user: SessionUser | null;
          demoSwitcherEnabled: boolean;
          testLoginEnabled?: boolean;
          googleOAuthEnabled?: boolean;
          demoPersonas: DemoPersona[];
        }>("/api/auth/me")
          .then((meRes) => {
            setUser(meRes.user);
            setDemoSwitcherEnabled(meRes.demoSwitcherEnabled);
            setTestLoginEnabled(Boolean(meRes.testLoginEnabled));
            setGoogleOAuthEnabled(Boolean(meRes.googleOAuthEnabled));
            setDemoPersonas(meRes.demoPersonas);
          })
          .catch(() => {});
      }, 250 + Math.floor(Math.random() * 1250));
    };

    const onConnected = () => {
      setSseConnected(true);
      for (const listener of sseListenersRef.current) {
        listener("CONNECTED", { ok: true });
      }
    };
    const onError = () => {
      setSseConnected(false);
    };

    const handleEvent = (type: string) => (ev: MessageEvent) => {
      try {
        const data = ev?.data ? (JSON.parse(ev.data) as Record<string, unknown>) : {};
        for (const listener of sseListenersRef.current) {
          listener(type, data);
        }
        if (type === "NAV_UPDATED" || type === "NOTICE_UPDATED" || type === "NOTIFICATION") {
          scheduleBootstrapRefresh();
        }
        if (type === "NAV_UPDATED" || type === "NOTIFICATION") {
          scheduleMeRefresh();
        }
      } catch {
        // ignore parse issues on heartbeat
      }
    };

    es.addEventListener("CONNECTED", onConnected);
    es.onerror = onError;

    const events = [
      "MATCH_EVENT",
      "MATCH_STATUS",
      "MATCH_CLOCK",
      "MATCH_LINEUP",
      "NAV_UPDATED",
      "NOTICE_UPDATED",
      "CLUB_ACTIVITY",
      "NOTIFICATION",
      "AUCTION_STAGE",
      "AUCTION_BID",
      "AUCTION_OUTCOME",
      "AUCTION_UPDATED",
      "AUCTION_PROJECTOR",
    ];
    events.forEach((evt) => es.addEventListener(evt, handleEvent(evt)));
    return () => {
      if (bootTimer) clearTimeout(bootTimer);
      if (meTimer) clearTimeout(meTimer);
      es.close();
    };
  }, [loading, activeUserId, sseEpoch]);

  // Reconnect SSE automatically on window focus or network recovery when disconnected
  useEffect(() => {
    if (loading) return;
    const handleWakeup = () => {
      if (!sseConnectedRef.current) {
        reconnectSse();
      }
    };
    window.addEventListener("focus", handleWakeup);
    window.addEventListener("online", handleWakeup);
    return () => {
      window.removeEventListener("focus", handleWakeup);
      window.removeEventListener("online", handleWakeup);
    };
  }, [loading, reconnectSse]);

  // 12-second fallback polling while SSE is disconnected
  useEffect(() => {
    if (loading || sseConnected) return;
    const timer = setInterval(() => {
      apiFetch<BootstrapData>("/api/bootstrap")
        .then(setBootstrap)
        .catch(() => {});
    }, 12_000);
    return () => clearInterval(timer);
  }, [loading, sseConnected]);

  const switchDemoPersona = async (userId: number | null) => {
    try {
      const res = await apiFetch<{ user: SessionUser | null }>("/api/auth/demo-switch", {
        method: "POST",
        body: JSON.stringify({ userId }),
      });
      setUser(res.user);
      await refreshAll();
      notifyToast("success", userId ? "Switched active persona." : "Switched to Public Guest.");
    } catch (err) {
      notifyToast("error", (err as Error).message);
    }
  };

  const logout = async () => {
    try {
      await apiFetch("/api/auth/logout", { method: "POST" });
      await refreshAll();
      notifyToast("info", "Signed out.");
    } catch (err) {
      notifyToast("error", (err as Error).message);
    }
  };

  const logoutAll = async () => {
    try {
      await apiFetch("/api/auth/logout-all", { method: "POST" });
      await refreshAll();
      notifyToast("info", "Signed out from all devices.");
    } catch (err) {
      notifyToast("error", (err as Error).message);
    }
  };

  const hasRole = useCallback(
    (code: string) => {
      if (!user || user.isGraduated) return false;
      return Boolean(user.roles.some((r) => r.roleCode === code));
    },
    [user]
  );

  const hasGlobalSportsAuthority =
    !user?.isGraduated &&
    (hasRole("FACULTY_ADVISOR") || hasRole("SPORTS_SECRETARY"));

  return (
    <AppContext.Provider
      value={{
        user,
        theme,
        setTheme,
        demoSwitcherEnabled,
        testLoginEnabled,
        googleOAuthEnabled,
        demoPersonas,
        bootstrap,
        archiveYears,
        loading,
        refreshAll,
        switchDemoPersona,
        logout,
        logoutAll,
        notifyToast,
        hasRole,
        hasGlobalSportsAuthority,
        sseConnected,
        reconnectSse,
        subscribeSse,
      }}
    >
      {children}

      {/* Global Toast Container */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="false"
        className="fixed bottom-20 inset-x-3 sm:inset-x-auto sm:right-4 z-[90] flex flex-col gap-2 max-w-[calc(100vw-1.5rem)] sm:max-w-sm md:bottom-6 pointer-events-none"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`toast-banner pointer-events-auto px-4 py-3 rounded text-sm font-medium shadow-2xl backdrop-blur transition-all ${
              theme === "light"
                ? t.type === "error"
                  ? "bg-[#FEF2F2] border border-[#DC2626] !text-[#991B1B] shadow-lg"
                  : t.type === "success"
                  ? "bg-[#F0FDF4] border border-[#16A34A] !text-[#166534] shadow-lg"
                  : "toast-info bg-[#191919] border border-[#333333] !text-[#FFFFFF] shadow-2xl"
                : t.type === "error"
                ? "bg-[#2A0B0B]/95 border border-[#DC2626] !text-[#F5F2EB]"
                : t.type === "success"
                ? "bg-[#09221A]/95 border border-[#10B981] !text-[#F5F2EB]"
                : "toast-info bg-[#18181E]/95 border border-[#D4A038] !text-[#F5F2EB]"
            }`}
          >
            {t.message}
          </div>
        ))}
      </div>
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}