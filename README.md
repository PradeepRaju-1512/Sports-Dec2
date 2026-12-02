# IIITT Sports & Prothymos Platform

Full-stack campus athletics, tournament operations, real-time 9-sport scoring, and IPL-style player auction platform engineered for **Indian Institute of Information Technology Tiruchirappalli (IIIT Trichy)** to support **1,200+ concurrent campus users** over shared college Wi-Fi NAT.

## Core Capabilities

- **9 Official Sports Clubs & Batch-Wise Inductions:** Cricket, Football, Volleyball, Kabaddi, Kho-Kho, Badminton, Table Tennis, Carrom, and Chess with an atomic trial state machine (`APPLIED -> TRIAL_ATTENDED -> INDUCTED | REJECTED`) and batch-scoped coordinator workflows.
- **Event-Sourced Multi-Sport Live Scoring (`/scorer`):** Pure deterministic reducers shared between client and server for all 9 sports (including `chess.js` multi-board + Armageddon tiebreaks), timestamp-anchored drift-free match clocks, offline action queue + PWA Service Worker, and automatic standings/NRR/GD recomputation.
- **Prothymos Multi-Sport Auction & 16:9 Projector (`/live-auction`, `/live-auction/projector`):** Stage console with `crypto.randomInt` pool shuffling, purse & `CLUB`/`NON_CLUB` quota guardrails (`computeMaxAllowedBid`), RTM eligibility, undo/revert with automatic tournament roster sync, and a dedicated dark-locked broadcast view.
- **Tournaments & Permanent Campus Archive (`/tournaments/current`, `/archive`):** Supports `AUCTION` and `CAPTAIN_SUBMISSION` rosters, `COMBINED` and `SEPARATE_BOYS_GIRLS` tracks, MOTM/MOTT awards, and historical archive preservation.
- **Role-Based Governance & Security:** `@iiitt.ac.in` Google OAuth2 with CSRF state cookie, `HttpOnly` JWT sessions with server-side `sessionVersion` revocation, strict 12-role RBAC (isolating `SUPER_ADMIN` from sports authority), and magic-byte upload validation.

## Tech Stack

- **Frontend:** React 18, TypeScript (`strict: true`), Vite 6 (route-level code splitting), React Router v7, Tailwind CSS 3, Lucide Icons, `chess.js`, `qrcode.react`
- **Backend:** Node.js, Express 4, TypeScript (`tsx` in dev, `esbuild` bundle in prod), Zod 4, Helmet CSP, Compression, Multer (2 MB memory cap)
- **Database:** PostgreSQL + Drizzle ORM (43 tables, composite indexes, `FOR UPDATE` row locking, optimistic versioning, `idempotency_keys`)
- **Real-Time:** Single shared Server-Sent Events (`/api/stream`) with campus-NAT-safe client cookies (`iiitt_sse_cid`), 25s heartbeats, and compact score/auction delta payloads

## Quick Start (Local Development)

```bash
# 1. Install dependencies
npm install

# 2. Configure environment (.env)
# DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/iiitt_sports
# SESSION_SECRET=<32+ char random string>

# 3. Push PostgreSQL schema & seed demo data
npm run db:push
npm run db:seed

# 4. Run dev server (Express API + Vite HMR on http://localhost:3000)
npm run dev



