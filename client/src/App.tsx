import React, { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AppProvider } from "./context/AppContext.tsx";
import { Layout } from "./components/Layout.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { HomePage } from "./pages/HomePage.tsx";

const OverviewPage = lazy(() =>
  import("./pages/OverviewPage.tsx").then((m) => ({ default: m.OverviewPage }))
);
const ClubDirectoryPage = lazy(() =>
  import("./pages/ClubPage.tsx").then((m) => ({ default: m.ClubDirectoryPage }))
);
const ClubPage = lazy(() =>
  import("./pages/ClubPage.tsx").then((m) => ({ default: m.ClubPage }))
);
const TournamentPage = lazy(() =>
  import("./pages/TournamentPage.tsx").then((m) => ({ default: m.TournamentPage }))
);
const MatchesListPage = lazy(() =>
  import("./pages/MatchesPage.tsx").then((m) => ({ default: m.MatchesListPage }))
);
const MatchDetailPage = lazy(() =>
  import("./pages/MatchesPage.tsx").then((m) => ({ default: m.MatchDetailPage }))
);
const ScorerPage = lazy(() =>
  import("./pages/ScorerPage.tsx").then((m) => ({ default: m.ScorerPage }))
);
const ArchiveHomePage = lazy(() =>
  import("./pages/ArchivePage.tsx").then((m) => ({ default: m.ArchiveHomePage }))
);
const ArchiveSportPage = lazy(() =>
  import("./pages/ArchivePage.tsx").then((m) => ({ default: m.ArchiveSportPage }))
);
const PlayerProfilePage = lazy(() =>
  import("./pages/PlayerProfilePage.tsx").then((m) => ({ default: m.PlayerProfilePage }))
);
const RolesPage = lazy(() =>
  import("./pages/RolesPage.tsx").then((m) => ({ default: m.RolesPage }))
);
const AuctionPage = lazy(() =>
  import("./pages/AuctionPage.tsx").then((m) => ({ default: m.AuctionPage }))
);
const LiveAuctionPage = lazy(() =>
  import("./pages/LiveAuctionPage.tsx").then((m) => ({ default: m.LiveAuctionPage }))
);
const LoginPage = lazy(() =>
  import("./pages/LoginPage.tsx").then((m) => ({ default: m.LoginPage }))
);
const NotFoundPage = lazy(() =>
  import("./pages/NotFoundPage.tsx").then((m) => ({ default: m.NotFoundPage }))
);

function RouteLoadingFallback() {
  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12">
      <div className="rdr-panel rounded-lg p-6 text-xs uppercase tracking-wider text-[var(--ink-muted)] animate-pulse">
        Loading view...
      </div>
    </div>
  );
}

function RouteContent() {
  const location = useLocation();
  return (
    <ErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={<RouteLoadingFallback />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/clubs" element={<ClubDirectoryPage />} />
          <Route path="/clubs/:slug" element={<ClubPage />} />
          <Route
            path="/tournaments/current"
            element={
              <ErrorBoundary resetKey={location.pathname} featureName="Current Tournament">
                <TournamentPage />
              </ErrorBoundary>
            }
          />
          <Route path="/matches" element={<MatchesListPage />} />
          <Route path="/live" element={<Navigate to="/matches?tab=live" replace />} />
          <Route path="/upcoming" element={<Navigate to="/matches?tab=upcoming" replace />} />
          <Route path="/matches/:id" element={<MatchDetailPage />} />
          <Route
            path="/scorer"
            element={
              <ErrorBoundary resetKey={location.pathname} featureName="Match Scorer">
                <ScorerPage />
              </ErrorBoundary>
            }
          />
          <Route path="/archive" element={<ArchiveHomePage />} />
          <Route path="/archive/:year" element={<ArchiveHomePage />} />
          <Route path="/archive/:year/:tournamentId/:sportSlug" element={<ArchiveSportPage />} />
          <Route path="/players/:id" element={<PlayerProfilePage />} />
          <Route path="/roles" element={<RolesPage />} />
          <Route
            path="/auction"
            element={
              <ErrorBoundary resetKey={location.pathname} featureName="Auction Hub">
                <AuctionPage />
              </ErrorBoundary>
            }
          />
          <Route
            path="/auction/live"
            element={
              <ErrorBoundary resetKey={location.pathname} featureName="Live Auction">
                <LiveAuctionPage />
              </ErrorBoundary>
            }
          />
          <Route
            path="/live-auction"
            element={
              <ErrorBoundary resetKey={location.pathname} featureName="Live Auction">
                <LiveAuctionPage />
              </ErrorBoundary>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppProvider>
        <Routes>
          <Route
            path="/live-auction/projector"
            element={
              <ErrorBoundary resetKey="/live-auction/projector" featureName="Auction Projector">
                <div className="min-h-screen bg-[#08080A] text-[#F5F2EB]">
                  <Suspense fallback={<RouteLoadingFallback />}>
                    <LiveAuctionPage projectorMode />
                  </Suspense>
                </div>
              </ErrorBoundary>
            }
          />
          <Route
            path="*"
            element={
              <Layout>
                <RouteContent />
              </Layout>
            }
          />
        </Routes>
      </AppProvider>
    </BrowserRouter>
  );
}

export default App;