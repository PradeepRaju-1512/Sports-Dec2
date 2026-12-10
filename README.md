# IIIT Tiruchirappalli — Official Sports & Prothymos Management Platform

An institutional, real-time sports management, multi-sport event-sourced live scoring, Prothymos franchise auction, club governance, and permanent athletic archive platform built for **Indian Institute of Information Technology Tiruchirappalli (IIITT)**.

Designed to handle **1,200+ concurrent spectators behind a shared campus NAT IP** during flagship tournaments and live stage auctions while maintaining strict institutional role-based access control (RBAC) and deterministic, auditable scoring across **10 official sports**.

---

## Table of Contents

1. [Core Capabilities](#1-core-capabilities)
2. [System Architecture](#2-system-architecture)
3. [Real-Time Event-Sourced Scoring Engine (10 Sports)](#3-real-time-event-sourced-scoring-engine-10-sports)
4. [Prothymos Multi-Sport Stage Auction Engine](#4-prothymos-multi-sport-stage-auction-engine)
5. [Institutional Governance & RBAC Hierarchy](#5-institutional-governance--rbac-hierarchy)
6. [Database Schema Overview](#6-database-schema-overview)
7. [Technology Stack](#7-technology-stack)
8. [Local Development & Seeding](#8-local-development--seeding)
9. [Testing & Campus NAT Load Testing](#9-testing--campus-nat-load-testing)
10. [Production Deployment (Render + S3/R2)](#10-production-deployment-render--s3r2)
11. [Project Directory Structure](#11-project-directory-structure)

---

## 1. Core Capabilities

* **Deterministic 10-Sport Live Scoring Console (`/scorer`):**
  * Supports **Cricket**, **Football**, **Volleyball**, **Badminton**, **Table Tennis**, **Kabaddi**, **Kho-Kho**, **Carrom** (ICF/AICF rules with 22-point Queen cutoff & 8-board/25-point limits), **Chess** (multi-board interactive board + algebraic SAN notation), and **Throwball**.
  * **Pure Event Sourcing:** Every ball, goal, rally point, raid, board result, card, substitution, and clock transition is stored as an immutable, sequential `match_events` record. Soft-voiding (`voided: true`) enables instant, lossless Undo and mid-match event correction without state corruption.
  * **Automated Standings & Player Analytics:** Recomputes league tables (including Cricket NRR, Football Goal Difference, and Set ratios) and aggregates Man of the Match (MOTM) & Man of the Tournament (MOTT) leaderboards upon match verification.
  * **OD (On-Duty) Sheet Export:** One-click CSV export for student athletes participating in scheduled fixtures.

* **Prothymos Multi-Sport Live Stage Auction (`/auction` & `/live-auction`):**
  * Sport-isolated franchise purses, squad quotas (`minSquad`, `maxSquad`, `minClubQuota`, `minNonClubQuota`), and **smart mathematical purse guardrails** (`computeMaxAllowedBid`) preventing franchises from bidding beyond what leaves enough reserve to complete mandatory squad slots.
  * Supports `COMBINED` and `SEPARATE_BOYS_GIRLS` tracks, configurable bid slabs, Right-to-Match (RTM), captain watchlists, keyboard hotkeys (`1–8`, `S`, `X`, `U`, `N`, `Space`), downloadable PNG `SOLD` posters, and a dedicated **16:9 Stage Projector View** (`/live-auction/projector`).

* **Official Clubs & Batch-Scoped Inductions (`/clubs`):**
  * Manages all 9 official IIITT sports clubs with open induction toggles, trial evaluation notes/scores scoped by student batch (`1ST`–`4TH`, `MTECH`), activity scheduling, and Inter-IIIT selection squads.

* **Institutional Governance & Academic Rollover (`/roles`):**
  * Multi-tier RBAC separating technical infrastructure (`SUPER_ADMIN`) from institute sports authority (`FACULTY_ADVISOR` / PED and `SPORTS_SECRETARY`).
  * Approval queues for `CLUB_COORDINATOR`, `MATCH_SCORER`, `AUCTION_OPERATOR`, and `CLUB_SECRETARY` handovers.
  * **Controlled Academic Year Rollover:** Idempotent annual cohort progression (`1ST → 2ND → 3RD → 4TH → ALUMNI`, `M.Tech 1st → 2nd → ALUMNI`) that automatically revokes active student roles and transitions graduated seniors into read-only **Alumni Public Guest** accounts.

* **Permanent Sports Archive & Player Profiles (`/archive` & `/players/:id`):**
  * Year-by-year historical records with podium finishes, verified box scores, "On This Day" highlights, privacy-tiered student profiles (`PUBLIC`, `IIITT_ONLY`, `PRIVATE`), QR athlete tokens (`IIITT-QR-*`), and canvas-generated 1080×1080 matchday summary cards.

---

## 2. System Architecture

### High-Level Deployment & Real-Time Data Flow

```mermaid
flowchart TB
    subgraph Campus["IIITT Campus & Public Clients (1,200+ Concurrent)"]
        Web["React 19 SPA<br/>(Spectators, Captains, Scorers)"]
        Proj["16:9 Stage Projector<br/>(/live-auction/projector)"]
    end

    subgraph Edge["Reverse Proxy / Render Edge"]
        Proxy["HTTPS / TLS Termination<br/>(trust proxy enabled)"]
    end

    subgraph App["Node.js + Express 5 Server (Single Process)"]
        Auth["Session & RBAC Middleware<br/>(Signed HMAC Cookies + Actor TTL Cache)"]
        Rate["NAT-Safe Rate Limiters<br/>(IP + User-Keyed)"]
        API["REST API Routers<br/>(/auth, /clubs, /tournaments, /matches, /auction, /roles, /archive)"]
        Cache["Single-Flight Short-TTL Cache<br/>(2s–5s Hot Read Deduplication)"]
        Reducers["Shared Pure Scoring & Auction Engines<br/>(shared/scoring/* & shared/auction/*)"]
        SSE["SSE Event Hub (/api/stream)<br/>(8s Heartbeat • Per-IP & Global Caps)"]
    end

    subgraph Data["Persistence & Object Storage"]
        PG[("PostgreSQL 16+<br/>(Drizzle ORM • Row-Level Locks)")]
        S3[("S3 / Cloudflare R2<br/>(Player Portraits & Match Media)")]
    end

    Web & Proj <-->|"HTTPS REST + Persistent SSE"| Proxy
    Proxy <--> Auth
    Auth --> Rate --> API
    API <--> Cache
    API <--> Reducers
    API <-->|"Transactional SQL (FOR UPDATE)"| PG
    API <-->|"Presigned / Direct Uploads"| S3
    API -->|"Broadcast MATCH_EVENT / AUCTION_STAGE / NAV_UPDATED"| SSE
    SSE -.->|"Real-Time Push"| Web & Proj
```

### Real-Time Synchronization & Concurrency Model

1. **Server-Sent Events (SSE) Fan-Out (`/api/stream`):**
   * Clients maintain a single lightweight SSE connection (`EventSource`) subscribed to typed channels (`MATCH_EVENT`, `MATCH_CLOCK`, `MATCH_STATUS`, `AUCTION_STAGE`, `AUCTION_BID`, `AUCTION_OUTCOME`, `NAV_UPDATED`, `NOTIFICATION`).
   * Configured for campus Wi-Fi NAT (`MAX_SSE_PER_IP=2000`, `MAX_TOTAL_SSE_CLIENTS=2500`) with an `8s` heartbeat interval to keep connections alive across strict NAT gateways and reverse proxies.
2. **Optimistic Concurrency & Idempotency:**
   * Live match scoring and auction stage commands carry monotonic `version` numbers and `Idempotency-Key` headers backed by PostgreSQL row locks (`SELECT ... FOR UPDATE`) and an `idempotency_keys` table, preventing duplicate ball logs or double bids on flaky mobile networks.
3. **Single-Flight Read Caching:**
   * High-traffic read endpoints (`/api/bootstrap`, `/api/matches`, `/api/tournaments/current`, `/api/clubs`, `/api/auction/live-state`) use short-TTL (`2s–5s`) single-flight in-memory caches invalidated immediately on mutations, protecting PostgreSQL (`PG_POOL_MAX=25`) during traffic spikes.

---

## 3. Real-Time Event-Sourced Scoring Engine (10 Sports)

Both the backend API and the React frontend import the exact same pure TypeScript reducer suite from `shared/scoring/`.

```mermaid
flowchart LR
    Action["Scorer Console Action<br/>(+1 Point, Ball, Goal, Raid, Board)"] --> Post["POST /api/matches/:id/events<br/>(Idempotency-Key + Version Check)"]
    Post --> Tx["PostgreSQL Transaction"]
    Tx --> Insert["Insert Immutable Event<br/>(match_events.seq)"]
    Insert --> Replay["reduceMatchEvents(sportId, activeEvents, config)"]
    Replay --> Derived["DerivedMatchState<br/>(Scores, Clocks, Lineups, isMatchDecided)"]
    Derived --> Update["Update matches.scoreSummary & version"]
    Update --> Broadcast["SSE Broadcast (MATCH_EVENT)"]
    Broadcast --> Clients["Live Match Center, Ticker & Scorer UI"]
```

### Sport-Specific Reducer Capabilities

| Sport | Reducer Module | Key Rules & State Mechanics |
| :--- | :--- | :--- |
| **Cricket** | `shared/scoring/reducers/cricket.ts` | Ball-by-ball runs, Wides/No-Balls/Byes/Leg-Byes, Free Hits, strike rotation, bowler over summaries, DLS/revised targets, Super Over tie-breakers, and batting/bowling box scores. |
| **Football** | `shared/scoring/reducers/fieldAndBoard.ts` | `1H`/`HT`/`2H`/`ET`/`PEN`/`FT` periods, added time, Open Play/Penalty/Free-Kick/Own Goals, Yellow + automatic 2nd-Yellow Red cards, substitutions, and penalty shootouts. |
| **Volleyball** | `shared/scoring/reducers/volleyball.ts` | Best-of-3/5 sets (25/15 pts, win-by-2), 6-zone court rotation tracking, Libero swaps, timeouts (`2/set`), substitutions (`6/set`), and rally tags (Kill, Ace, Block, Error). |
| **Badminton** | `shared/scoring/reducers/badminton.ts` | BWF 21-point rally scoring (deuce cap at 30), automatic mid-game 11-point interval timer (`60s`), Singles/Doubles even/odd service box tracking, shuttle count, and cards. |
| **Table Tennis** | `shared/scoring/reducers/tableTennis.ts` | Best-of-5/7 games to 11 (win-by-2), automatic 2-serve rotation (1-serve at deuce `10–10`), Expedite system toggle, timeouts, and yellow/red conduct cards. |
| **Kabaddi** | `shared/scoring/reducers/kabaddi.ts` | `20m` halves + `5m` HT + Tie-Breaker (5 raids) + Golden Raid, Empty Raid counter (`Do-or-Die` on 3rd), multi-point touch/bonus/All-Out (`+2`) calculator, FIFO revival bench, and Green/Yellow (`2m`)/Red cards. |
| **Kho-Kho** | `shared/scoring/reducers/khoKho.ts` | 2 innings × 4 turns (`9:00` or `7:00` format), defender batch-of-3 tracking, dismissal methods (Touch, Sky Dive, Pole Dive, Out of Field, Late Entry), and chaser fouls. |
| **Carrom** | `shared/scoring/reducers/fieldAndBoard.ts` | Official ICF/AICF rules: `1–9` opponent coins + `+3` Queen bonus, **22-point Queen cutoff**, White (`W`)/Black (`B`) break alternation, 25-point / 8-board limit, and 9th tie-breaker board. |
| **Chess** | `shared/scoring/reducers/chess.ts` | Multi-board team fixtures (e.g., 4 boards), interactive 64-square board + algebraic SAN move log, Rapid/Blitz clocks, Result-Only / Live Board modes, and Armageddon tie-breakers. |
| **Throwball** | `shared/scoring/reducers/courtAndIndoor.ts` | Best-of-3 sets (`25 / 25 / 15`, win-by-2), timeouts, service rotation, and automatic match-decided lock upon winning sets. |

---

## 4. Prothymos Multi-Sport Stage Auction Engine

### Auction Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> REGISTRATION_OPEN: Open Student & Team Signups
    REGISTRATION_OPEN --> FROZEN: Freeze Pool & Approve Franchises
    FROZEN --> LIVE: Launch Live Stage Console
    LIVE --> LIVE: Stage Player → Bid Slabs → SOLD / UNSOLD / RTM
    LIVE --> COMPLETED: All Pools Concluded
    COMPLETED --> PUBLISHED: Publish Rosters to Current Tournament
    PUBLISHED --> [*]
```

### Purse Guardrail Formula (`shared/auction/guardrails.ts`)

Before any bid is accepted on `/api/auction/bid`, the server calculates the franchise's **Maximum Legal Bid** inside a row-locked transaction so a captain can never exhaust their purse before filling mandatory `CLUB` and `NON_CLUB` quotas:

$$\text{MaxAllowedBid} = \text{RemainingPurse} - \Big( (\text{ClubDeficit} \times \text{ClubBase}) + (\text{NonClubDeficit} \times \text{NonClubBase}) + (\text{ExtraGeneralSlots} \times \min(\text{ClubBase}, \text{NonClubBase})) \Big)$$

---

## 5. Institutional Governance & RBAC Hierarchy

Role resolution (`server/middleware/rbac.ts`) strictly separates technical administration from institute sports authority:

```mermaid
graph TD
    SA["SUPER_ADMIN (Level 5)<br/>Infrastructure & Recovery Only<br/>(Zero Sports Authority)"]
    FA["FACULTY_ADVISOR / PED (Level 4)<br/>Highest Institute Sports Authority"]
    SS["SPORTS_SECRETARY (Level 3)<br/>Institute Student Sports Head"]

    FA --> SS
    SS --> CS["CLUB_SECRETARY (Level 2)<br/>Heads 1 Official Club"]
    SS --> AO["AUCTION_OPERATOR (Level 2)<br/>Controls Live Auction Stage"]
    SS --> MS["MATCH_SCORER (Level 2)<br/>Scores Assigned Live Matches"]
    SS --> TM["TOURNAMENT_MANAGER (Level 2)<br/>Fixture Logistics"]
    SS --> ES["EQUIPMENT_STAFF (Level 2)<br/>Grounds & QR Desk"]

    CS --> CC["CLUB_COORDINATOR (Level 2)<br/>Batch-Scoped Trial Evaluations"]
    CS --> CM["CLUB_MEMBER (Level 1)<br/>Inducted Club Athlete"]
    SS --> CAP["CAPTAIN (Level 2)<br/>Roster & Playing XI Submission"]
    CM & CAP --> STU["STUDENT (Level 1)<br/>Authenticated @iiitt.ac.in"]
    STU -.->|"Annual Year Rollover"| ALU["ALUMNI (Read-Only Guest)<br/>Active Roles Stripped"]
```

---

## 6. Database Schema Overview

Defined in `server/db/schema.ts` (PostgreSQL + Drizzle ORM):

* **Identity & Governance:** `users`, `player_profiles`, `roles`, `user_roles`, `role_requests`, `audit_logs`, `site_settings`, `idempotency_keys`
* **Clubs & Community:** `sports`, `sports_clubs`, `club_memberships`, `club_activities`, `announcements`, `notifications`, `inter_iiit_trials`
* **Tournaments & Event-Sourced Scoring:** `tournaments`, `tournament_sports`, `teams`, `team_rosters`, `standings`, `matches`, `match_events`, `player_match_stats`, `tournament_media`
* **Prothymos Auction Engine:** `auctions`, `auction_rounds`, `auction_franchises`, `auction_registrations`, `auction_team_registrations`, `auction_bids`, `rtm_eligibility`, `captain_watchlists`
* **Campus Operations (Phase 3 Schema Ready):** `facilities`, `facility_config`, `facility_bookings`, `equipment`, `equipment_loans`, `pickup_games`, `pickup_participants`

---

## 7. Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 6, Tailwind CSS v4, React Router v7, Lucide Icons |
| **Backend** | Node.js 20+, Express 5, TypeScript (`tsx` / `esbuild`), Zod validation, Helmet, CORS |
| **Database & ORM** | PostgreSQL 16 (`pg` connection pooling), Drizzle ORM, `drizzle-kit` |
| **Real-Time & Storage** | Server-Sent Events (SSE), AWS SDK S3 Client (Cloudflare R2 / Supabase Storage / local fallback) |
| **Authentication** | Google OAuth 2.0 (`@iiitt.ac.in` domain lock), HMAC-SHA256 `HttpOnly` signed session cookies |

---

## 8. Local Development & Seeding

### Prerequisites

* **Node.js** `>= 20.x`
* **PostgreSQL** `>= 15.x` running locally (or via Docker)

### Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Edit .env with your DATABASE_URL and SESSION_SECRET

# 3. Push Drizzle schema to PostgreSQL
npm run db:push

# 4. Seed the database:
#    Option A: Standard demo seed (18 personas, active tournament, historical 2024/2025 archives, Prothymos auction)
npm run db:seed

#    Option B: Rich QA stress-test seed (60+ students, open inductions across all 9 clubs, all 10 sports LIVE)
npm run db:seed:qa

# 5. Start full-stack dev server (Express API + Vite HMR on http://localhost:3000)
npm run dev
```

### Key NPM Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Runs Express backend + Vite frontend middleware on port `3000`. |
| `npm run build` | Builds Vite client assets (`dist/public`) and bundles server (`dist/server.mjs`). |
| `npm start` | Runs the compiled production server (`NODE_ENV=production`). |
| `npm run typecheck` | Runs strict TypeScript typechecking (`tsc --noEmit`). |
| `npm test` | Executes the Node test suite (`tests/*.test.ts`). |
| `npm run db:push` | Pushes `server/db/schema.ts` to PostgreSQL via `drizzle-kit`. |
| `npm run db:seed` | Seeds baseline demo data idempotently. |
| `npm run db:seed:qa` | Resets and seeds 60+ students, pending approvals, and all 10 sports `LIVE` for QA. |
| `npm run db:seed:prod` | Seeds production roles, 10 sports, 9 clubs, and real Faculty/Secretary emails. |
| `npm run db:reset` | Drops and re-seeds the local development database (`NODE_ENV !== production`). |

---

## 9. Testing & Campus NAT Load Testing

### Unit & Domain Logic Tests

```bash
npm run typecheck && npm test
```

Covers RBAC permissions, all 10 sport reducers, Cricket NRR & Football Goal Difference standings calculations, walkover handling, auction purse guardrails, session secret strength validation, and academic year rollover rules.

### Campus Wi-Fi NAT Load Test (`scripts/loadtest.ts`)

Simulates **1,200 concurrent SSE streams** and **3,000 API burst requests** originating from a single shared campus NAT IP:

```bash
# Start the production server first:
npm run build && npm start

# In another terminal, run the NAT concurrency benchmark:
SSE_CLIENTS=1200 HTTP_CONCURRENCY=150 HTTP_REQUESTS=3000 LOADTEST_AUTH_USERS="221101,231122,251119" npm run loadtest
```

While load testing or running Prothymos live, administrators (`SPORTS_SECRETARY` / `FACULTY_ADVISOR`) can inspect real-time connection pool, SSE client count, cache size, and RSS memory metrics at `GET /api/health/metrics`.

---

## 10. Production Deployment (Render + S3/R2)

The repository includes a production blueprint in `render.yaml`.

### 1. Required Environment Variables

| Variable | Example / Notes |
| :--- | :--- |
| `NODE_ENV` | `production` |
| `ENABLE_DEMO_SWITCHER` | `"false"` (Server refuses to boot in production if left `"true"`) |
| `SESSION_SECRET` | Strong 32+ char random secret (auto-generated by Render) |
| `DATABASE_URL` | PostgreSQL connection string |
| `CORS_ORIGIN` | `https://sports.iiitt.ac.in` |
| `GOOGLE_CLIENT_ID` | Google Cloud OAuth 2.0 Client ID |
| `GOOGLE_CLIENT_SECRET` | Google Cloud OAuth 2.0 Client Secret |
| `GOOGLE_REDIRECT_URI` | `https://sports.iiitt.ac.in/api/auth/google/callback` |
| `S3_BUCKET` | Cloudflare R2 or Supabase Storage bucket name (required so uploads survive deploys) |
| `S3_ENDPOINT` | S3-compatible endpoint URL |
| `S3_REGION` | `auto` (for R2) or AWS region |
| `S3_ACCESS_KEY_ID` | Storage access key |
| `S3_SECRET_ACCESS_KEY` | Storage secret key |
| `S3_PUBLIC_URL` | Public CDN/bucket base URL for uploaded portraits & media |
| `SEED_FACULTY_EMAIL` | Institute PED / Faculty Advisor `@iiitt.ac.in` email |
| `SEED_SECRETARY_EMAIL` | Current Sports Secretary `@iiitt.ac.in` email |

### 2. First-Time Production Database Initialization

```bash
npm run db:push
npm run db:seed:prod
```

---

## 11. Project Directory Structure

```text
├── client/
│   └── src/
│       ├── components/        # Layout, Modals, StudentSearchPicker, Sport Scorer Panels, ChessBoardCanvas
│       ├── context/           # AppContext (Auth, RBAC helpers, SSE EventSource manager, Theme, Toasts)
│       ├── hooks/             # useAuctionSync (versioned SSE + polling fallback)
│       ├── lib/               # API client, IST date formatting, PNG poster generators (Auction & Matchday)
│       └── pages/             # Home, Overview, Clubs, Tournament, Matches, Scorer, Auction, LiveAuction, Roles, Archive, PlayerProfile
├── server/
│   ├── db/
│   │   ├── index.ts           # PostgreSQL pool & Drizzle instance
│   │   ├── schema.ts          # Complete relational schema (Core, Clubs, Tournaments, Auction, Campus Ops)
│   │   ├── seed.ts            # Demo seed
│   │   ├── seed-qa.ts         # Rich multi-sport QA stress seed
│   │   └── seed-prod.ts       # Idempotent production bootstrap seed
│   ├── lib/
│   │   ├── audit.ts           # Immutable governance audit logging
│   │   ├── clubLeadership.ts  # Student candidate validation & batch-scoped coordinator management
│   │   ├── http.ts            # Idempotency keys, CSV sanitization, positive ID parsing
│   │   ├── security.ts        # CORS, trust proxy, CSP/Helmet, rate limiters, safe env parsing
│   │   ├── sse.ts             # Server-Sent Events connection registry & heartbeat broadcaster
│   │   └── storage.ts         # S3/R2 & local upload adapter with MIME/magic-byte verification
│   ├── middleware/
│   │   ├── auth.ts            # Signed session cookies, Google OAuth provisioning, actor TTL cache
│   │   └── rbac.ts            # Institutional role & scope authorization helpers
│   └── routes/                # Express 5 modular routers (auth, bootstrap, clubs, tournaments, matches, auction, players, roles, archive, uploads)
├── shared/
│   ├── academic.ts            # IIITT batch/program helpers & annual academic year rollover logic
│   ├── validation.ts          # Shared event whitelists & payload limits
│   ├── auction/
│   │   └── guardrails.ts      # Purse reserve & max-legal-bid calculator
│   └── scoring/
│       ├── reducers/          # Pure deterministic reducers for all 10 sports
│       ├── scorecard.ts       # Box score, MOTM & MOTT aggregators
│       ├── standings.ts       # League points, Cricket NRR & Football GD calculators
│       └── formatEvent.ts     # Human-readable timeline event formatters
├── scripts/
│   └── loadtest.ts            # 1,200+ SSE + HTTP burst campus NAT load tester
├── tests/                     # Unit tests for RBAC, scoring reducers, standings, auction guardrails & rollover
└── render.yaml                # Render deployment & PostgreSQL blueprint
```
