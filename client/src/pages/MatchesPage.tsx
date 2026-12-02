import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Clock, Plus, Radio, ShieldCheck } from "lucide-react";
import { useApp } from "../context/AppContext.tsx";
import { apiFetch, formatIST } from "../lib/api.ts";
import { Modal } from "../components/Modal.tsx";
import {
  MatchCenterView,
  type HydratedMatchCenterData,
} from "../components/MatchCenterView.tsx";
import type { DerivedMatchState } from "../../../shared/scoring/types.ts";

interface MatchRow {
  id: number;
  matchCategory?: "TOURNAMENT" | "EXHIBITION";
  roundLabel: string;
  venue: string;
  scheduledAt: string;
  status: "UPCOMING" | "LIVE" | "COMPLETED";
  scoreSummary: string | null;
  resultNote: string | null;
  tournamentName: string;
  sport: { name: string; slug: string } | null;
  teamA: { id: number; name: string; shortCode: string } | null;
  teamB: { id: number; name: string; shortCode: string } | null;
}

interface ClubSportOption {
  id: number;
  sportId: number;
  sportName: string;
}

interface StudentDirectoryOption {
  userId: number;
  playerProfileId: number;
  name: string;
  rollNumber: string | null;
  batch: string;
}

function ScheduleExhibitionModal({
  open,
  onClose,
  allowedSports,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  allowedSports: ClubSportOption[];
  onCreated: () => Promise<void>;
}) {
  const { notifyToast } = useApp();
  const [studentOptions, setStudentOptions] = useState<StudentDirectoryOption[]>([]);
  const [sportId, setSportId] = useState<number>(() => allowedSports[0]?.sportId ?? 0);
  const [roundLabel, setRoundLabel] = useState("3rd Years vs 2nd Years Friendly");
  const [track, setTrack] = useState<"COMBINED" | "BOYS" | "GIRLS">("COMBINED");
  const [customTeamAName, setCustomTeamAName] = useState("");
  const [customTeamBName, setCustomTeamBName] = useState("");
  const [venue, setVenue] = useState("Main Ground");
  const [scheduledAt, setScheduledAt] = useState(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  });
  const [scorerUserId, setScorerUserId] = useState<number | "">("");
  const [lineupA, setLineupA] = useState<number[]>([]);
  const [lineupB, setLineupB] = useState<number[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (allowedSports.length > 0 && !allowedSports.some((s) => s.sportId === sportId)) {
      setSportId(allowedSports[0].sportId);
    }
  }, [open, allowedSports, sportId]);

  useEffect(() => {
    if (!open) return;
    apiFetch<{ students: StudentDirectoryOption[] }>("/api/roles/directory")
      .then((dirRes) => setStudentOptions(dirRes.students ?? []))
      .catch(() => {});
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sportId || !customTeamAName.trim() || !customTeamBName.trim()) return;
    setSubmitting(true);
    try {
      await apiFetch("/api/matches/exhibition", {
        method: "POST",
        body: JSON.stringify({
          sportId: Number(sportId),
          roundLabel: roundLabel.trim() || "Exhibition Match",
          track,
          customTeamAName: customTeamAName.trim(),
          customTeamBName: customTeamBName.trim(),
          venue: venue.trim(),
          scheduledAt: new Date(scheduledAt).toISOString(),
          ...(scorerUserId ? { scorerUserId: Number(scorerUserId) } : {}),
          ...(lineupA.length > 0 ? { lineupAJson: lineupA } : {}),
          ...(lineupB.length > 0 ? { lineupBJson: lineupB } : {}),
        }),
      });
      setCustomTeamAName("");
      setCustomTeamBName("");
      setLineupA([]);
      setLineupB([]);
      setScorerUserId("");
      await onCreated();
      onClose();
      notifyToast("success", "Exhibition match scheduled!");
    } catch (err) {
      notifyToast("error", (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Schedule Live Exhibition / Friendly"
      maxWidthClass="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="text-[11px] text-[#8B8680] block mb-1">Sport</label>
            <select
              required
              value={sportId}
              onChange={(e) => setSportId(Number(e.target.value))}
              className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
            >
              {allowedSports.map((s) => (
                <option key={s.id} value={s.sportId}>
                  {s.sportName}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] text-[#8B8680] block mb-1">Category Track</label>
            <select
              value={track}
              onChange={(e) => setTrack(e.target.value as typeof track)}
              className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
            >
              <option value="COMBINED">Combined</option>
              <option value="BOYS">Boys</option>
              <option value="GIRLS">Girls</option>
            </select>
          </div>
        </div>

        <div>
          <label className="text-[11px] text-[#8B8680] block mb-1">Match Label</label>
          <input
            required
            value={roundLabel}
            onChange={(e) => setRoundLabel(e.target.value)}
            placeholder="e.g., 3rd Years vs 2nd Years Friendly"
            className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="text-[11px] text-[#8B8680] block mb-1">Team A Name</label>
            <input
              required
              value={customTeamAName}
              onChange={(e) => setCustomTeamAName(e.target.value)}
              placeholder="e.g., 3rd Years XI"
              className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="text-[11px] text-[#8B8680] block mb-1">Team B Name</label>
            <input
              required
              value={customTeamBName}
              onChange={(e) => setCustomTeamBName(e.target.value)}
              placeholder="e.g., 2nd Years XI"
              className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="text-[11px] text-[#8B8680] block mb-1">Venue</label>
            <input
              required
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
            />
          </div>
          <div>
            <label className="text-[11px] text-[#8B8680] block mb-1">Date &amp; Time</label>
            <input
              type="datetime-local"
              required
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
            />
          </div>
        </div>

        <div>
          <label className="text-[11px] text-[#8B8680] block mb-1">Assign Match Scorer (Optional)</label>
          <select
            value={scorerUserId}
            onChange={(e) => setScorerUserId(e.target.value ? Number(e.target.value) : "")}
            className="w-full bg-[#08080A] border border-white/15 rounded px-2.5 py-1.5"
          >
            <option value="">Default (Sports Secretary / Assigned later)</option>
            {studentOptions.map((st) => (
              <option key={st.userId} value={st.userId}>
                {st.name} ({st.rollNumber ?? st.batch})
              </option>
            ))}
          </select>
        </div>

        {studentOptions.length > 0 && (
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-[11px] text-[#8B8680] block mb-1">
                Team A Playing XI (Optional, Ctrl/Cmd+Click)
              </label>
              <select
                multiple
                size={4}
                value={lineupA.map(String)}
                onChange={(e) =>
                  setLineupA(Array.from(e.target.selectedOptions, (o) => Number(o.value)))
                }
                className="w-full bg-[#08080A] border border-white/15 rounded px-2 py-1"
              >
                {studentOptions.map((st) => (
                  <option key={st.playerProfileId} value={st.playerProfileId}>
                    {st.name} ({st.batch})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-[#8B8680] block mb-1">
                Team B Playing XI (Optional, Ctrl/Cmd+Click)
              </label>
              <select
                multiple
                size={4}
                value={lineupB.map(String)}
                onChange={(e) =>
                  setLineupB(Array.from(e.target.selectedOptions, (o) => Number(o.value)))
                }
                className="w-full bg-[#08080A] border border-white/15 rounded px-2 py-1"
              >
                {studentOptions.map((st) => (
                  <option key={st.playerProfileId} value={st.playerProfileId}>
                    {st.name} ({st.batch})
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded border border-white/15 text-[#D6CFC2] font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="px-4 py-1.5 rounded bg-[#B91C1C] hover:bg-[#DC2626] disabled:opacity-50 text-[#F5F2EB] font-bold uppercase"
          >
            {submitting ? "Scheduling..." : "Schedule Exhibition"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function MatchesListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { user, hasGlobalSportsAuthority, subscribeSse, notifyToast } = useApp();
  const [liveMatches, setLiveMatches] = useState<MatchRow[]>([]);
  const [upcomingMatches, setUpcomingMatches] = useState<MatchRow[]>([]);
  const [completedMatches, setCompletedMatches] = useState<MatchRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [showExhModal, setShowExhModal] = useState(false);
  const [allClubSports, setAllClubSports] = useState<ClubSportOption[]>([]);

  const clubSecretaryClubIds = useMemo(
    () =>
      new Set(
        (user?.roles ?? [])
          .filter((r) => r.roleCode === "CLUB_SECRETARY" && typeof r.clubId === "number")
          .map((r) => r.clubId as number)
      ),
    [user]
  );
  const hasExhibitionRole = hasGlobalSportsAuthority || clubSecretaryClubIds.size > 0;

  useEffect(() => {
    if (!hasExhibitionRole) {
      setAllClubSports([]);
      return;
    }
    apiFetch<{ outdoorClubs: ClubSportOption[]; indoorClubs: ClubSportOption[] }>("/api/clubs")
      .then((clubsRes) => {
        setAllClubSports([...clubsRes.outdoorClubs, ...clubsRes.indoorClubs]);
      })
      .catch(() => {});
  }, [hasExhibitionRole]);

  const allowedExhibitionSports = useMemo(() => {
    if (hasGlobalSportsAuthority) return allClubSports;
    return allClubSports.filter((c) => clubSecretaryClubIds.has(c.id));
  }, [allClubSports, hasGlobalSportsAuthority, clubSecretaryClubIds]);

  const loadMatches = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await apiFetch<{
        liveMatches: MatchRow[];
        upcomingMatches: MatchRow[];
        completedMatches: MatchRow[];
      }>("/api/matches");
      setLiveMatches(res.liveMatches);
      setUpcomingMatches(res.upcomingMatches);
      setCompletedMatches(res.completedMatches);
    } catch (err) {
      const msg = (err as Error).message || "Failed to load matches.";
      setLoadError(msg);
      notifyToast("error", msg);
    }
  }, [notifyToast]);

  useEffect(() => {
    loadMatches();
  }, [loadMatches]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        loadMatches();
      }, 250 + Math.floor(Math.random() * 750));
    };

    const unsubscribe = subscribeSse((type, payload) => {
      if (type === "MATCH_EVENT") {
        const targetId = Number(payload.matchId);
        const summary = typeof payload.scoreSummary === "string" ? payload.scoreSummary : null;
        if (Number.isFinite(targetId) && summary !== null) {
          setLiveMatches((prev) =>
            prev.map((m) => (m.id === targetId ? { ...m, scoreSummary: summary } : m))
          );
          return;
        }
        scheduleRefresh();
        return;
      }
      if (type === "MATCH_STATUS") {
        scheduleRefresh();
      }
    });

    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [subscribeSse, loadMatches]);

  const requestedTab = searchParams.get("tab");
  const activeTab =
    requestedTab === "live" && liveMatches.length > 0
      ? "live"
      : requestedTab === "completed"
      ? "completed"
      : liveMatches.length > 0 && !requestedTab
      ? "live"
      : "upcoming";

  const currentList =
    activeTab === "live"
      ? liveMatches
      : activeTab === "completed"
      ? completedMatches
      : upcomingMatches;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
        <div>
          <div className="text-xs uppercase tracking-[0.2em] text-[#D97706] font-semibold">
            Match Center
          </div>
          <h1 className="font-editorial text-4xl sm:text-5xl text-[#F5F2EB]">
            Live &amp; Scheduled Fixtures
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {allowedExhibitionSports.length > 0 && (
            <button
              type="button"
              onClick={() => setShowExhModal(true)}
              className="px-3.5 py-2 rounded bg-[#D97706] hover:bg-[#F59E0B] text-[#08080A] text-xs font-bold uppercase flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" /> Schedule Live Exhibition / Friendly
            </button>
          )}
          {liveMatches.length > 0 && (
            <button
              type="button"
              onClick={() => setSearchParams({ tab: "live" })}
              className={`px-3.5 py-2 rounded text-xs font-bold uppercase flex items-center gap-1.5 ${
                activeTab === "live"
                  ? "bg-[#DC2626] text-[#F5F2EB]"
                  : "bg-[#141418] text-[#D6CFC2] border border-white/15"
              }`}
            >
              <Radio className="w-3.5 h-3.5 animate-pulse" /> Live ({liveMatches.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setSearchParams({ tab: "upcoming" })}
            className={`px-3.5 py-2 rounded text-xs font-bold uppercase ${
              activeTab === "upcoming"
                ? "bg-[#B91C1C] text-[#F5F2EB]"
                : "bg-[#141418] text-[#D6CFC2] border border-white/15"
            }`}
          >
            Upcoming ({upcomingMatches.length})
          </button>
          <button
            type="button"
            onClick={() => setSearchParams({ tab: "completed" })}
            className={`px-3.5 py-2 rounded text-xs font-bold uppercase ${
              activeTab === "completed"
                ? "bg-[#B91C1C] text-[#F5F2EB]"
                : "bg-[#141418] text-[#D6CFC2] border border-white/15"
            }`}
          >
            Completed ({completedMatches.length})
          </button>
        </div>
      </div>

      {loadError ? (
        <div className="rdr-panel rounded-lg p-8 text-center text-sm text-[#FCA5A5]">
          {loadError}
        </div>
      ) : currentList.length === 0 ? (
        <div className="rdr-panel rounded-lg p-8 text-center text-sm text-[#8B8680]">
          No matches in this view right now.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {currentList.map((m) => {
            const rawSummary = (m.scoreSummary ?? "").trim();
            const isPlaceholder =
              rawSummary.toLowerCase() === "scheduled" ||
              rawSummary.toLowerCase() === "kickoff scheduled";
            const displaySummary =
              m.status === "LIVE"
                ? rawSummary && !isPlaceholder
                  ? rawSummary
                  : "Match In Progress"
                : m.status === "COMPLETED"
                ? rawSummary && !isPlaceholder
                  ? rawSummary
                  : m.resultNote || "Completed — Final Score"
                : rawSummary || null;

            return (
              <Link
                key={m.id}
                to={`/matches/${m.id}`}
                className="rdr-panel rounded-lg p-5 hover:border-[#D97706]/60 transition space-y-3"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[#D97706] font-bold uppercase">
                      {m.sport?.name} &bull; {m.roundLabel}
                    </span>
                    {m.matchCategory === "EXHIBITION" && (
                      <span className="px-1.5 py-0.5 rounded bg-[#D97706]/20 border border-[#D97706]/50 text-[#F59E0B] font-mono text-[10px] font-bold uppercase">
                        EXHIBITION
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-mono text-[#8B8680]">{m.status}</span>
                </div>
                <div className="font-editorial text-2xl text-[#F5F2EB]">
                  {m.teamA?.name} vs {m.teamB?.name}
                </div>
                {displaySummary && (
                  <div className="font-mono tabular-nums text-xs text-[#F59E0B] bg-[#08080A] px-3 py-2 rounded border border-white/10">
                    {displaySummary}
                  </div>
                )}
                <div className="text-[11px] text-[#8B8680] flex items-center justify-between tabular-nums">
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" /> {formatIST(m.scheduledAt)}
                  </span>
                  <span>{m.venue}</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}

      <ScheduleExhibitionModal
        open={showExhModal}
        onClose={() => setShowExhModal(false)}
        allowedSports={allowedExhibitionSports}
        onCreated={async () => {
          await loadMatches();
          setSearchParams({ tab: "upcoming" });
        }}
      />
    </div>
  );
}

export function MatchDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user, hasGlobalSportsAuthority, subscribeSse, notifyToast } = useApp();
  const [data, setData] = useState<HydratedMatchCenterData | null>(null);
  const [winnerId, setWinnerId] = useState<number | "">("");
  const [resultNote, setResultNote] = useState("");
  const [motmId, setMotmId] = useState<number | "">("");

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const res = await apiFetch<HydratedMatchCenterData>(`/api/matches/${id}`);
      setData(res);
      if (res.match.winnerTeamId) setWinnerId(res.match.winnerTeamId);
      if (res.match.resultNote) setResultNote(res.match.resultNote);
      if (res.mvpPlayerProfileId) setMotmId(res.mvpPlayerProfileId);
    } catch (err) {
      notifyToast("error", (err as Error).message);
    }
  }, [id, notifyToast]);

  useEffect(() => {
    load();
  }, [load, user?.id]);

  // Apply real-time match deltas directly to state so 1,200 spectators never refetch on every ball
  useEffect(() => {
    const matchIdNum = Number(id);
    if (!Number.isFinite(matchIdNum) || matchIdNum <= 0) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        load();
      }, 200 + Math.floor(Math.random() * 500));
    };

    const unsubscribe = subscribeSse((type, payload) => {
      if (Number(payload.matchId) !== matchIdNum) return;

      if (type === "MATCH_CLOCK") {
        setData((prev) =>
          prev
            ? {
                ...prev,
                match: {
                  ...prev.match,
                  version:
                    typeof payload.version === "number" ? payload.version : prev.match.version,
                },
                derived: {
                  ...prev.derived,
                  clock: {
                    running: Boolean(payload.clockRunning),
                    anchorEpochMs: payload.clockAnchorMs ? Number(payload.clockAnchorMs) : null,
                    accumulatedMs: Number(payload.clockAccumulatedMs ?? 0),
                  },
                },
              }
            : prev
        );
        return;
      }

      if (type === "MATCH_EVENT") {
        // Edited historical events need a full event payload refresh
        if (typeof payload.editedSeq === "number") {
          scheduleRefresh();
          return;
        }
        if (payload.derived && typeof payload.derived === "object") {
          const nextDerived = payload.derived as DerivedMatchState;
          setData((prev) => {
            if (!prev) return prev;
            let nextEvents = prev.events;
            if (payload.event && typeof payload.event === "object") {
              const ev = payload.event as HydratedMatchCenterData["events"][number];
              if (!prev.events.some((existing) => existing.seq === ev.seq)) {
                nextEvents = [...prev.events, ev];
              }
            } else if (typeof payload.voidedSeq === "number") {
              const voidedSeq = payload.voidedSeq;
              nextEvents = prev.events.map((e) =>
                e.seq === voidedSeq ? { ...e, voided: true } : e
              );
            }
            return {
              ...prev,
              match: {
                ...prev.match,
                scoreSummary:
                  typeof payload.scoreSummary === "string"
                    ? payload.scoreSummary
                    : prev.match.scoreSummary,
                version:
                  typeof payload.version === "number" ? payload.version : prev.match.version,
              },
              events: nextEvents,
              derived: nextDerived,
            };
          });
          return;
        }
        scheduleRefresh();
        return;
      }

      if (type === "MATCH_STATUS" || type === "MATCH_LINEUP") {
        scheduleRefresh();
      }
    });

    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe();
    };
  }, [id, subscribeSse, load]);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    try {
      await apiFetch(`/api/matches/${id}/verify`, {
        method: "POST",
        body: JSON.stringify({
          winnerTeamId: winnerId === "" ? null : Number(winnerId),
          resultNote,
          ...(motmId !== "" ? { mvpPlayerProfileId: Number(motmId) } : {}),
        }),
      });
      await load();
      notifyToast("success", "Match result verified and standings updated!");
    } catch (err) {
      notifyToast("error", (err as Error).message);
    }
  };

  if (!data) {
    return (
      <div className="max-w-5xl mx-auto p-8 text-sm text-[#8B8680]">
        Loading match scorecard...
      </div>
    );
  }

  return (
    <MatchCenterView
      data={data}
      extraAdminSlot={
        hasGlobalSportsAuthority && data.permissions.canVerify ? (
          <form
            onSubmit={handleVerify}
            className="rdr-panel rounded-lg p-5 space-y-3 border border-[#D97706]/40"
          >
            <h2 className="font-editorial text-2xl text-[#D97706] flex items-center gap-2">
              <ShieldCheck className="w-5 h-5" /> Sports Secretary Result Verification
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                value={winnerId}
                onChange={(e) => setWinnerId(e.target.value ? Number(e.target.value) : "")}
                className="bg-[#0D0D0F] border border-white/15 rounded px-3 py-2 text-xs"
              >
                <option value="">Draw / No Result</option>
                <option value={data.teamA.id}>{data.teamA.name}</option>
                <option value={data.teamB.id}>{data.teamB.name}</option>
              </select>
              <input
                required
                value={resultNote}
                onChange={(e) => setResultNote(e.target.value)}
                placeholder="e.g., Trichy Titans won by 14 runs"
                className="bg-[#0D0D0F] border border-white/15 rounded px-3 py-2 text-xs"
              />
              <select
                value={motmId}
                onChange={(e) => setMotmId(e.target.value ? Number(e.target.value) : "")}
                className="bg-[#0D0D0F] border border-white/15 rounded px-3 py-2 text-xs"
              >
                <option value="">Man of the Match (Optional)</option>
                {[...data.teamA.roster, ...data.teamB.roster].map((p) => (
                  <option key={p.playerProfileId} value={p.playerProfileId}>
                    {p.displayName}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="px-4 py-2 rounded bg-[#10B981] text-[#08080A] text-xs font-bold uppercase"
            >
              Verify &amp; Recompute Points Table
            </button>
          </form>
        ) : null
      }
    />
  );
}