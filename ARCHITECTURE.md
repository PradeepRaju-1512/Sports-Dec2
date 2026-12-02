
```markdown
# System Architecture — IIITT Sports & Prothymos Platform

## 1. High-Level Topology

```mermaid
flowchart LR
  C[1,200+ Campus Clients\nMobile / Desktop / 16:9 Projector] -->|HTTPS + HttpOnly JWT| E[Express 4 API\nHelmet CSP + Campus-NAT Rate Limiters]
  C -->|EventSource /api/stream\niiitt_sse_cid cookie| S[Shared SSE Hub\nserver/lib/sse.ts]
  E --> M[In-Memory TTL Caches\nActor / Bootstrap / Match / Auction\n+ In-Flight Dedup]
  M --> P[(PostgreSQL\npg Pool max=20\nstatement_timeout=8s)]
  E -->|Magic-Byte Validated\n2 MB cap| O[(S3 / R2 or Local Disk)]