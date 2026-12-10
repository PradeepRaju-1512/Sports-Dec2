import React, { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  Archive,
  Bell,
  ChevronDown,
  ClipboardCheck,
  Gavel,
  Home,
  LogIn,
  LogOut,
  Menu,
  Radio,
  Shield,
  Trophy,
  User,
  Users,
  X,
} from "lucide-react";
import { useApp } from "../context/AppContext.tsx";
import { apiFetch, formatIST } from "../lib/api.ts";
import { ThemeMenu } from "./ThemeMenu.tsx";

interface NotificationRow {
  id: number;
  title: string;
  message: string;
  linkUrl: string | null;
  isRead: boolean;
  createdAt: string;
}

export function Layout({ children }: { children: React.ReactNode }) {
  const {
    user,
    theme,
    demoSwitcherEnabled,
    testLoginEnabled,
    demoPersonas,
    bootstrap,
    archiveYears,
    switchDemoPersona,
    logout,
    logoutAll,
    refreshAll,
    notifyToast,
    hasRole,
    hasGlobalSportsAuthority,
    loading,
    sseConnected,
    reconnectSse,
  } = useApp();

  const location = useLocation();
  const navigate = useNavigate();

  const [archiveOpen, setArchiveOpen] = useState(false);
  const [auctionMenuOpen, setAuctionMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const archiveRef = useRef<HTMLDivElement | null>(null);
  const auctionMenuRef = useRef<HTMLDivElement | null>(null);
  const notifRef = useRef<HTMLDivElement | null>(null);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (archiveOpen && archiveRef.current && !archiveRef.current.contains(target)) {
        setArchiveOpen(false);
      }
      if (auctionMenuOpen && auctionMenuRef.current && !auctionMenuRef.current.contains(target)) {
        setAuctionMenuOpen(false);
      }
      if (notifOpen && notifRef.current && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (accountMenuOpen && accountMenuRef.current && !accountMenuRef.current.contains(target)) {
        setAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setArchiveOpen(false);
        setAuctionMenuOpen(false);
        setNotifOpen(false);
        setAccountMenuOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [archiveOpen, auctionMenuOpen, notifOpen, accountMenuOpen]);

  // Onboarding state (fixed college = IIITT, collects Year/Batch, Branch, Semester)
  const [onbName, setOnbName] = useState(user?.name ?? "");
  const [onbRoll, setOnbRoll] = useState(user?.rollNumber ?? "");
  const [onbBatch, setOnbBatch] = useState<"1ST" | "2ND" | "3RD" | "4TH" | "MTECH">("1ST");
  const [onbBranch, setOnbBranch] = useState("CSE");
  const [onbSemester, setOnbSemester] = useState(1);
  const [onbGender, setOnbGender] = useState<"BOYS" | "GIRLS">("BOYS");
  const [onbHostel, setOnbHostel] = useState("");

  useEffect(() => {
    if (user) {
      setOnbName(user.name ?? "");
      setOnbRoll(user.rollNumber ?? "");
    }
  }, [user?.id, user?.name, user?.rollNumber]);

  const openNotifications = async () => {
    const nextOpen = !notifOpen;
    setNotifOpen(nextOpen);
    if (!nextOpen || !user) return;
    setNotifLoading(true);
    setNotifError(null);
    try {
      const data = await apiFetch<{ notifications: NotificationRow[] }>("/api/notifications");
      setNotifications(data.notifications);
    } catch (err) {
      const msg = (err as Error).message || "Failed to load notifications.";
      setNotifError(msg);
      notifyToast("error", msg);
    } finally {
      setNotifLoading(false);
    }
  };

  const markAllRead = async () => {
    try {
      await apiFetch("/api/notifications/read-all", { method: "POST" });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      await refreshAll();
    } catch (err) {
      notifyToast("error", (err as Error).message);
    }
  };

  const handleOnboardingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch("/api/auth/onboarding", {
        method: "POST",
        body: JSON.stringify({
          name: onbName || user?.name,
          rollNumber: onbRoll || user?.rollNumber,
          batch: onbBatch,
          branch: onbBranch,
          currentSemester: Number(onbSemester) || 1,
          gender: onbGender,
          hostel: onbHostel || null,
        }),
      });
      await refreshAll();
      notifyToast("success", "Onboarding complete! Welcome to IIITT Sports.");
    } catch (err) {
      notifyToast("error", (err as Error).message);
    }
  };

  const showAuction = Boolean(bootstrap?.settings.showAuctionInNav);
  const showLiveAuction = Boolean(bootstrap?.settings.showLiveAuctionInNav);
  const hasLiveMatches = Boolean(bootstrap?.hasLiveMatches);
  const canAccessScorerNav = Boolean(
    user && (hasGlobalSportsAuthority || hasRole("MATCH_SCORER"))
  );

  const navLinkCls = ({ isActive }: { isActive: boolean }) =>
    `whitespace-nowrap px-2 xl:px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.1em] xl:tracking-[0.12em] transition ${
      isActive
        ? theme === "light"
          ? "text-[#191919] font-bold"
          : "text-[#F5F2EB] font-bold"
        : theme === "light"
        ? "text-[#6B6B6B] hover:text-[#191919]"
        : "text-[#A39E96] hover:text-[#F5F2EB]"
    }`;

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)] pb-16 lg:pb-0">
      {/* 1. Conditional Ultra-Short Top Alert Banner (<= 5 words) */}
      {bootstrap?.urgentBanner &&
        bootstrap.urgentBanner.title.trim().split(/\s+/).filter(Boolean).length <= 5 && (
          <div className="alert-banner px-4 py-1.5 text-center flex items-center justify-center gap-2">
            <span className={`w-1.5 h-1.5 rounded-full animate-pulse shrink-0 ${theme === "light" ? "bg-[#92400E]" : "bg-[#DC2626]"}`} />
            <span className="banner-title text-xs font-semibold">
              {bootstrap.urgentBanner.title}
            </span>
          </div>
        )}

      {/* Subtle SSE Disconnect Banner */}
      {!loading && !sseConnected && (
        <div
          role="status"
          aria-live="polite"
          className={`px-4 py-1 text-center text-[11px] flex items-center justify-center gap-2 border-b ${
            theme === "light"
              ? "bg-[#F7F7F5] border-[#E5E5E3] text-[#6B6B6B]"
              : "bg-[#161618] border-white/10 text-[#A39E96]"
          }`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
          <span>Live updates paused — reconnecting…</span>
          <button
            type="button"
            onClick={reconnectSse}
            className={`underline font-semibold hover:opacity-80 ${
              theme === "light" ? "text-[#191919]" : "text-[#F5F2EB]"
            }`}
          >
            Retry now
          </button>
        </div>
      )}

      {/* 2. Top Navigation Bar */}
      <header className={`sticky top-0 z-50 backdrop-blur-md border-b transition-colors ${
        theme === "light"
          ? "bg-[#FFFFFF]/95 border-[#E5E5E3] text-[#191919]"
          : "bg-[#0B0B0F]/95 border-white/10 text-[#F5F2EB]"
      }`}>
        <div className="max-w-[1440px] mx-auto px-3 sm:px-5 h-12 flex items-center justify-between gap-3">
          {/* Desktop Single-Row Left Nav (>= 1024px) */}
          <nav className="hidden lg:flex items-center gap-1 xl:gap-1.5 min-w-0 flex-1 pr-3">
            <NavLink to="/" end className={navLinkCls}>
              Home
            </NavLink>
            <NavLink to="/overview" className={navLinkCls}>
              Overview
            </NavLink>

            {/* Archive Year Dropdown */}
            <div
              ref={archiveRef}
              className="relative"
              onMouseEnter={() => setArchiveOpen(true)}
              onMouseLeave={() => setArchiveOpen(false)}
            >
              <button
                type="button"
                onClick={() => setArchiveOpen((v) => !v)}
                className={`whitespace-nowrap px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.12em] transition flex items-center gap-1 ${
                  location.pathname.startsWith("/archive")
                    ? theme === "light"
                      ? "text-[#191919] font-bold"
                      : "text-[#F5F2EB] font-bold"
                    : theme === "light"
                    ? "text-[#6B6B6B] hover:text-[#191919]"
                    : "text-[#A39E96] hover:text-[#F5F2EB]"
                }`}
              >
                Archive <ChevronDown className="w-3 h-3" />
              </button>
              {archiveOpen && (
                <div className="absolute left-0 top-full pt-1 w-44 z-50 theme-popover">
                  <div className="bg-[var(--bg-panel)] border border-[var(--border-rule)] py-1 shadow-2xl rounded">
                    {archiveYears.map((yr) => (
                      <Link
                        key={yr}
                        to={`/archive/${yr}`}
                        onClick={() => setArchiveOpen(false)}
                        className="block px-3.5 py-2 text-[11px] font-medium text-[var(--ink-primary)] hover:bg-[#B91C1C]/20"
                      >
                        {yr} Season Archive
                      </Link>
                    ))}
                    <Link
                      to="/archive"
                      onClick={() => setArchiveOpen(false)}
                      className="block px-3.5 py-2 text-[11px] font-medium text-[#D97706] border-t border-[var(--border-rule)] hover:bg-black/5"
                    >
                      All Years &amp; Legacy
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <NavLink to="/tournaments/current" className={navLinkCls}>
              Tournament
            </NavLink>

            {showAuction && showLiveAuction ? (
              <div
                ref={auctionMenuRef}
                className="relative"
                onMouseEnter={() => setAuctionMenuOpen(true)}
                onMouseLeave={() => setAuctionMenuOpen(false)}
              >
                <button
                  type="button"
                  onClick={() => setAuctionMenuOpen((v) => !v)}
                  className={`whitespace-nowrap px-2 xl:px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.1em] xl:tracking-[0.12em] transition flex items-center gap-1 ${
                    location.pathname.startsWith("/auction") ||
                    location.pathname.startsWith("/live-auction")
                      ? theme === "light"
                        ? "text-[#191919] font-bold"
                        : "text-[#F5F2EB] font-bold"
                      : theme === "light"
                      ? "text-[#6B6B6B] hover:text-[#191919]"
                      : "text-[#A39E96] hover:text-[#F5F2EB]"
                  }`}
                >
                  Auction <ChevronDown className="w-3 h-3" />
                </button>
                {auctionMenuOpen && (
                  <div className="absolute left-0 top-full pt-1 w-48 z-50 theme-popover">
                    <div className="bg-[var(--bg-panel)] border border-[var(--border-rule)] py-1 shadow-2xl rounded">
                      <Link
                        to="/auction"
                        onClick={() => setAuctionMenuOpen(false)}
                        className="block px-3.5 py-2 text-[11px] font-medium text-[var(--ink-primary)] hover:bg-[#B91C1C]/20"
                      >
                        Auction Hub
                      </Link>
                      <Link
                        to="/live-auction"
                        onClick={() => setAuctionMenuOpen(false)}
                        className="flex items-center gap-2 px-3.5 py-2 text-[11px] font-medium text-[var(--ink-primary)] hover:bg-[#B91C1C]/20 border-t border-[var(--border-rule)]"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626] animate-pulse shrink-0" />
                        Live Auction Stage
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            ) : showAuction ? (
              <NavLink to="/auction" className={navLinkCls}>
                Auction
              </NavLink>
            ) : showLiveAuction ? (
              <NavLink to="/live-auction" className={navLinkCls}>
                Live Auction
              </NavLink>
            ) : null}

            {/* Dynamic Live OR Upcoming */}
            {hasLiveMatches ? (
              <NavLink
                to="/matches?tab=live"
                className={`whitespace-nowrap px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] flex items-center gap-1.5 ${
                  theme === "light" ? "text-[#191919]" : "text-[#F5F2EB]"
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#DC2626] animate-pulse" />
                Live
              </NavLink>
            ) : (
              <NavLink to="/matches?tab=upcoming" className={navLinkCls}>
                Upcoming
              </NavLink>
            )}

            {canAccessScorerNav && (
              <NavLink to="/scorer" className={navLinkCls}>
                Scorer
              </NavLink>
            )}

            <NavLink to="/clubs" className={navLinkCls}>
              Clubs
            </NavLink>

            {user && (
              <NavLink to="/roles" className={navLinkCls}>
                Governance
              </NavLink>
            )}
          </nav>

          {/* Mobile Brand Title */}
          <Link to="/" className={`lg:hidden text-xs font-bold uppercase tracking-[0.18em] ${theme === "light" ? "text-[#191919]" : "text-[#F5F2EB]"}`}>
            IIIT Trichy Sports
          </Link>

          {/* Right Action Controls */}
          <div className="flex items-center gap-2.5 shrink-0">
            {/* Demo Persona Switcher (compact responsive width + full tooltip) */}
            {demoSwitcherEnabled && (
              <div className="hidden sm:flex items-center gap-1.5 ml-3 min-w-0">
                <span className="text-[11px] text-[#8B8680] hidden xl:inline">Role:</span>
                <select
                  aria-label="Demo Persona Switcher"
                  title={
                    user
                      ? `${user.name} (${user.roles.map((r) => r.roleCode).join(", ") || "STUDENT"})`
                      : "Public Guest (Logged Out)"
                  }
                  value={user?.id ?? ""}
                  onChange={(e) =>
                    switchDemoPersona(e.target.value ? Number(e.target.value) : null)
                  }
                  className="max-w-[140px] xl:max-w-[185px] truncate bg-[var(--bg-panel)] border border-[var(--border-rule)] text-[var(--ink-primary)] text-[11px] rounded px-2 py-1 focus:outline-none"
                >
                  <option value="">Public Guest (Logged Out)</option>
                  {demoPersonas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.roles[0] ?? "STUDENT"})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Notification Bell */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={openNotifications}
                aria-label="Notifications"
                className={`notification-button relative p-1.5 rounded border transition ${
                  theme === "light"
                    ? "border-[#CBD5E1] bg-[#FFFFFF] hover:border-[#94A3B8] text-[#191919]"
                    : "border-white/10 bg-[#161618] hover:border-white/25 text-[#D6CFC2]"
                }`}
              >
                <Bell className="w-3.5 h-3.5" />
                {(bootstrap?.unreadNotificationsCount ?? 0) > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[14px] h-3.5 px-1 rounded-full bg-[#DC2626] text-[9px] font-bold tabular-nums flex items-center justify-center text-[#F5F2EB]">
                    {bootstrap?.unreadNotificationsCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="theme-popover absolute right-0 top-full mt-2 w-80 sm:w-96 bg-[var(--bg-panel)] border border-[var(--border-rule)] text-[var(--ink-primary)] p-3 z-50 shadow-2xl rounded-lg">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-[var(--border-rule)]">
                    <span className="text-xs font-bold uppercase tracking-wider text-[var(--ink-primary)]">Notifications</span>
                    {user && (
                      <button
                        type="button"
                        onClick={markAllRead}
                        className="text-[11px] text-[#92400E] dark:text-[#D97706] hover:underline font-semibold"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  {!user ? (
                    <p className="text-xs text-[var(--ink-muted)] py-4 text-center">
                      Sign in with your @iiitt.ac.in account to receive personal notifications.
                    </p>
                  ) : notifLoading ? (
                    <p className="text-xs text-[var(--ink-muted)] py-4 text-center">
                      Loading notifications...
                    </p>
                  ) : notifError ? (
                    <p className="text-xs text-[#DC2626] py-4 text-center">
                      {notifError}
                    </p>
                  ) : notifications.length === 0 ? (
                    <p className="text-xs text-[var(--ink-muted)] py-4 text-center">No notifications yet.</p>
                  ) : (
                    <div className="max-h-80 overflow-y-auto space-y-2">
                      {notifications.map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={async () => {
                            try {
                              await apiFetch(`/api/notifications/${n.id}/read`, { method: "POST" });
                              setNotifOpen(false);
                              if (n.linkUrl) navigate(n.linkUrl);
                              refreshAll();
                            } catch (err) {
                              notifyToast("error", (err as Error).message);
                            }
                          }}
                          className={`w-full text-left p-2.5 border rounded transition ${
                            n.isRead
                              ? "bg-[var(--bg-elevated)] border-[var(--border-rule)] opacity-80"
                              : "bg-[var(--unread-bg)] border-[var(--unread-border)]"
                          }`}
                        >
                          <div className="text-xs font-semibold text-[var(--ink-primary)]">{n.title}</div>
                          <div className="text-[11px] text-[var(--ink-muted)] mt-0.5">{n.message}</div>
                          <div className="text-[10px] text-[var(--ink-muted)] mt-1 tabular-nums">
                            {formatIST(n.createdAt)}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Account Shortcut / Sign In / Switch Account */}
            <ThemeMenu compact />
            {user ? (
              <div className="flex items-center gap-1.5">
                {user.playerProfileId && (
                  <Link
                    to={`/players/${user.playerProfileId}`}
                    title={user.name}
                    className={`p-1.5 rounded border transition ${
                      theme === "light"
                        ? "bg-[#FFFFFF] border-[#CBD5E1] hover:border-[#191919] text-[#191919]"
                        : "bg-[#161618] border border-white/10 hover:border-white/30 text-[#D6CFC2]"
                    }`}
                  >
                    <User className="w-3.5 h-3.5" />
                  </Link>
                )}
                {(testLoginEnabled || demoSwitcherEnabled) && (
                  <Link
                    to="/login"
                    title="Switch Account"
                    className={`hidden sm:inline-flex items-center gap-1 px-2 py-1 rounded border text-[10px] font-semibold uppercase tracking-wider transition ${
                      theme === "light"
                        ? "bg-[#FFFFFF] border-[#CBD5E1] hover:border-[#D97706] text-[#191919]"
                        : "bg-[#161618] border-white/10 hover:border-[#D97706] text-[#D6CFC2]"
                    }`}
                  >
                    <LogIn className="w-3 h-3 text-[#D97706]" /> Switch
                  </Link>
                )}
                <div ref={accountMenuRef} className="relative">
                  <button
                    type="button"
                    onClick={() => setAccountMenuOpen((v) => !v)}
                    title="Account & Sign Out"
                    aria-label="Account Menu"
                    className={`p-1.5 rounded border transition flex items-center gap-1 ${
                      theme === "light"
                        ? "bg-[#FFFFFF] border-[#CBD5E1] hover:border-[#DC2626] text-[#191919]"
                        : "bg-[#161618] border border-white/10 hover:border-[#DC2626] text-[#D6CFC2]"
                    }`}
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <ChevronDown className="w-2.5 h-2.5" />
                  </button>
                  {accountMenuOpen && (
                    <div className="theme-popover absolute right-0 top-full mt-2 w-48 bg-[var(--bg-panel)] border border-[var(--border-rule)] text-[var(--ink-primary)] py-1 z-50 shadow-2xl rounded-lg">
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          logout();
                        }}
                        className="w-full text-left px-3.5 py-2 text-xs font-medium hover:bg-[#B91C1C]/15 flex items-center gap-2"
                      >
                        <LogOut className="w-3.5 h-3.5" /> Sign Out
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          logoutAll();
                        }}
                        className="w-full text-left px-3.5 py-2 text-xs font-medium text-[#DC2626] border-t border-[var(--border-rule)] hover:bg-[#B91C1C]/15 flex items-center gap-2"
                      >
                        <Shield className="w-3.5 h-3.5" /> Sign Out Everywhere
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <Link
                to="/login"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#B91C1C] hover:bg-[#DC2626] text-[#F5F2EB] text-[11px] font-semibold uppercase tracking-wider transition"
              >
                <LogIn className="w-3 h-3" /> Sign In
              </Link>
            )}

            {/* Mobile Hamburger (< 900px) */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle Menu"
              className={`lg:hidden p-1.5 rounded border transition ${
                theme === "light"
                  ? "border-[#CBD5E1] bg-[#FFFFFF] text-[#191919]"
                  : "border-white/15 bg-[#161618] text-[#D6CFC2]"
              }`}
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className={`lg:hidden border-t px-4 py-3 space-y-2 ${
            theme === "light" ? "bg-[#FFFFFF] border-[#E5E5E3] text-[#191919]" : "bg-[#0D0D0F] border-white/10 text-[#F5F2EB]"
          }`}>
            {demoSwitcherEnabled && (
              <div className="pb-2 border-b border-[var(--border-rule)]">
                <label className="text-[10px] uppercase tracking-wider text-[#D97706] block mb-1">
                  Role Switcher
                </label>
                <select
                  value={user?.id ?? ""}
                  onChange={(e) => {
                    switchDemoPersona(e.target.value ? Number(e.target.value) : null);
                    setMobileMenuOpen(false);
                  }}
                  className="w-full bg-[var(--bg-elevated)] border border-[var(--border-rule)] text-[var(--ink-primary)] text-xs rounded px-2.5 py-2"
                >
                  <option value="">Public Guest (Logged Out)</option>
                  {demoPersonas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.roles.join(", ")})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 text-xs font-semibold uppercase">
              <Link to="/overview" onClick={() => setMobileMenuOpen(false)} className="p-2 bg-[var(--bg-elevated)] border border-[var(--border-rule)] text-[var(--ink-primary)]">Overview</Link>
              <Link to="/tournaments/current" onClick={() => setMobileMenuOpen(false)} className="p-2 bg-[var(--bg-elevated)] border border-[var(--border-rule)] text-[var(--ink-primary)]">Tournament</Link>
              <Link
                to={hasLiveMatches ? "/matches?tab=live" : "/matches?tab=upcoming"}
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 bg-[var(--bg-elevated)] border border-[var(--border-rule)] text-[var(--ink-primary)]"
              >
                {hasLiveMatches ? "Live Matches" : "Upcoming"}
              </Link>
              <Link to="/clubs" onClick={() => setMobileMenuOpen(false)} className="p-2 bg-[var(--bg-elevated)] border border-[var(--border-rule)] text-[var(--ink-primary)]">Clubs</Link>
              {showAuction && (
                <Link to="/auction" onClick={() => setMobileMenuOpen(false)} className="p-2 bg-[var(--bg-elevated)] border border-[var(--border-rule)] text-[var(--ink-primary)]">Auction</Link>
              )}
              {showLiveAuction && (
                <Link to="/live-auction" onClick={() => setMobileMenuOpen(false)} className="p-2 bg-[var(--bg-elevated)] border border-[var(--border-rule)] text-[var(--ink-primary)]">Live Auction</Link>
              )}
              {canAccessScorerNav && (
                <Link to="/scorer" onClick={() => setMobileMenuOpen(false)} className="p-2 bg-[var(--bg-elevated)] border border-[var(--border-rule)] text-[var(--ink-primary)]">Match Scorer</Link>
              )}
              {user && (
                <Link to="/roles" onClick={() => setMobileMenuOpen(false)} className="p-2 bg-[var(--bg-elevated)] border border-[var(--border-rule)] text-[var(--ink-primary)]">Governance</Link>
              )}
              <Link to="/login" onClick={() => setMobileMenuOpen(false)} className={`p-2 border ${theme === "light" ? "bg-[#191919] text-[#FFFFFF] border-[#191919]" : "bg-[#161618] border-[#B91C1C]/50 text-[#F59E0B]"}`}>
                {user ? "Switch Account" : "Sign In"}
              </Link>
              {archiveYears.map((yr) => (
                <Link key={yr} to={`/archive/${yr}`} onClick={() => setMobileMenuOpen(false)} className="p-2 bg-[var(--bg-elevated)] border border-[var(--border-rule)] text-[var(--ink-primary)]">
                  Archive {yr}
                </Link>
              ))}
            </div>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1">{children}</main>

      {/* Mobile PWA Bottom Navigation Bar (< 1024px) */}
      <nav className={`lg:hidden fixed bottom-0 inset-x-0 z-50 backdrop-blur border-t grid grid-cols-5 h-16 ${
        theme === "light" ? "bg-[#FFFFFF]/95 border-[#E5E5E3] text-[#191919]" : "bg-[#0D0D0F]/95 border-white/10 text-[#F5F2EB]"
      }`}>
        <NavLink
          to="/"
          end
          className={({ isActive }) =>
            `flex flex-col items-center justify-center text-[10px] gap-1 transition ${
              isActive
                ? "text-[#D97706] font-bold"
                : theme === "light" ? "text-[#6B6B6B] hover:text-[#191919]" : "text-[#D6CFC2] hover:text-[#F5F2EB]"
            }`
          }
        >
          <Home className="w-4 h-4" /> Home
        </NavLink>
        <NavLink
          to="/clubs"
          className={({ isActive }) =>
            `flex flex-col items-center justify-center text-[10px] gap-1 transition ${
              isActive
                ? "text-[#D97706] font-bold"
                : theme === "light" ? "text-[#6B6B6B] hover:text-[#191919]" : "text-[#D6CFC2] hover:text-[#F5F2EB]"
            }`
          }
        >
          <Users className="w-4 h-4" /> Clubs
        </NavLink>
        <NavLink
          to="/matches"
          className={({ isActive }) =>
            `flex flex-col items-center justify-center text-[10px] gap-1 transition ${
              isActive
                ? "text-[#D97706] font-bold"
                : theme === "light" ? "text-[#6B6B6B] hover:text-[#191919]" : "text-[#D6CFC2] hover:text-[#F5F2EB]"
            }`
          }
        >
          {hasLiveMatches ? (
            <Radio className="w-4 h-4 text-[#DC2626] animate-pulse" />
          ) : (
            <Trophy className="w-4 h-4" />
          )}
          {hasLiveMatches ? "Live" : "Matches"}
        </NavLink>
        <NavLink
          to={showLiveAuction ? "/live-auction" : showAuction ? "/auction" : "/tournaments/current"}
          className={({ isActive }) =>
            `flex flex-col items-center justify-center text-[10px] gap-1 transition ${
              isActive
                ? "text-[#D97706] font-bold"
                : theme === "light" ? "text-[#6B6B6B] hover:text-[#191919]" : "text-[#D6CFC2] hover:text-[#F5F2EB]"
            }`
          }
        >
          {showLiveAuction || showAuction ? (
            <Gavel className="w-4 h-4" />
          ) : (
            <Trophy className="w-4 h-4" />
          )}
          {showLiveAuction ? "Live Bid" : showAuction ? "Auction" : "Tourney"}
        </NavLink>
        <NavLink
          to={user ? (user.playerProfileId ? `/players/${user.playerProfileId}` : "/roles") : "/login"}
          className={({ isActive }) =>
            `flex flex-col items-center justify-center text-[10px] gap-1 transition ${
              isActive
                ? "text-[#D97706] font-bold"
                : theme === "light" ? "text-[#6B6B6B] hover:text-[#191919]" : "text-[#D6CFC2] hover:text-[#F5F2EB]"
            }`
          }
        >
          <ClipboardCheck className="w-4 h-4" /> {user ? "Profile" : "Sign In"}
        </NavLink>
      </nav>

      {/* Frictionless Student Onboarding Modal (Zero Sports Questions!) */}
      {user && !user.onboardingComplete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="onboarding-modal-title"
          className="fixed inset-0 z-[85] bg-black/85 flex items-center justify-center p-4"
        >
          <div className="rdr-panel rdr-border-crimson max-w-md w-full p-6 space-y-4">
            <h2
              id="onboarding-modal-title"
              className="text-lg font-bold uppercase tracking-wider text-[#D97706]"
            >
              Complete Student Profile
            </h2>
            <p className="text-xs text-[#D6CFC2]">
              Quick institute verification—just your academic details to unlock your Student QR ID and club portals.
            </p>
            <div className="px-3 py-1.5 rounded bg-[#08080A] border border-white/10 text-[11px] flex items-center justify-between">
              <span className="text-[#8B8680] uppercase tracking-wider">Institute</span>
              <span className="font-bold text-[#F5F2EB]">IIITT (Tiruchirappalli)</span>
            </div>
            <form onSubmit={handleOnboardingSubmit} className="space-y-3">
              <div>
                <label className="text-xs text-[#D6CFC2] block mb-1">Name</label>
                <input
                  type="text"
                  required
                  value={onbName}
                  onChange={(e) => setOnbName(e.target.value)}
                  className="w-full bg-[#0D0D0F] border border-white/15 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-[#D6CFC2] block mb-1">Roll Number</label>
                  <input
                    type="text"
                    value={onbRoll}
                    onChange={(e) => setOnbRoll(e.target.value)}
                    placeholder="251119"
                    className="w-full bg-[#0D0D0F] border border-white/15 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs text-[#D6CFC2] block mb-1">Batch / Year</label>
                  <select
                    value={onbBatch}
                    onChange={(e) => {
                      const nextB = e.target.value as typeof onbBatch;
                      setOnbBatch(nextB);
                      const defaultSem =
                        nextB === "1ST" ? 1 : nextB === "2ND" ? 3 : nextB === "3RD" ? 5 : nextB === "4TH" ? 7 : 1;
                      setOnbSemester(defaultSem);
                    }}
                    className="w-full bg-[#0D0D0F] border border-white/15 px-3 py-2 text-sm"
                  >
                    <option value="1ST">1st Year (B.Tech)</option>
                    <option value="2ND">2nd Year (B.Tech)</option>
                    <option value="3RD">3rd Year (B.Tech)</option>
                    <option value="4TH">4th Year (B.Tech)</option>
                    <option value="MTECH">M.Tech</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-xs text-[#D6CFC2] block mb-1">Branch</label>
                  <select
                    value={onbBranch}
                    onChange={(e) => setOnbBranch(e.target.value)}
                    className="w-full bg-[#0D0D0F] border border-white/15 px-2 py-2 text-xs"
                  >
                    <option value="CSE">CSE</option>
                    <option value="ECE">ECE</option>
                    <option value="ME">ME</option>
                    <option value="CE">CE</option>
                    <option value="AIDS">AI&amp;DS</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs text-[#D6CFC2] block mb-1">Semester</label>
                  <select
                    value={onbSemester}
                    onChange={(e) => setOnbSemester(Number(e.target.value))}
                    className="w-full bg-[#0D0D0F] border border-white/15 px-2 py-2 text-xs font-mono"
                  >
                    {(onbBatch === "MTECH" ? [1, 2, 3, 4] : [1, 2, 3, 4, 5, 6, 7, 8]).map((sem) => (
                      <option key={sem} value={sem}>
                        Sem {sem}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs text-[#D6CFC2] block mb-1">Track</label>
                  <select
                    value={onbGender}
                    onChange={(e) => setOnbGender(e.target.value as typeof onbGender)}
                    className="w-full bg-[#0D0D0F] border border-white/15 px-2 py-2 text-xs"
                  >
                    <option value="BOYS">Boys</option>
                    <option value="GIRLS">Girls</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="text-xs text-[#D6CFC2] block mb-1">Hostel (Optional)</label>
                <input
                  type="text"
                  value={onbHostel}
                  onChange={(e) => setOnbHostel(e.target.value)}
                  placeholder="e.g., Cauvery / Vaigai"
                  className="w-full bg-[#0D0D0F] border border-white/15 px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 bg-[#B91C1C] hover:bg-[#DC2626] text-xs font-semibold uppercase tracking-wider"
              >
                Save &amp; Enter IIITT Sports
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
