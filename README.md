# HypeX AI (Hype Navigator)

![HypeX AI Logo](public/hypex_logo.png)

<p align="center">
  <strong>Real-time meme coin intelligence platform</strong> combining live DEX market streaming, social sentiment ingestion, ML-driven hype/trust/anomaly scoring, interactive hype replay, and token launch simulation.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Frontend-React%2018%20%2B%20TypeScript%20%2B%20Vite-61DAFB?logo=react&logoColor=white" alt="Frontend React Vite" />
  <img src="https://img.shields.io/badge/Backend-FastAPI%20%2B%20WebSockets-009688?logo=fastapi&logoColor=white" alt="Backend FastAPI" />
  <img src="https://img.shields.io/badge/Storage-MongoDB%20%2B%20SQLite%20Fallback-47A248?logo=mongodb&logoColor=white" alt="Database MongoDB and SQLite" />
  <img src="https://img.shields.io/badge/ML-scikit--learn%20%2B%20VADER%20%2B%20NetworkX-F7931E?logo=scikitlearn&logoColor=white" alt="ML scikit-learn" />
  <img src="https://img.shields.io/badge/Styling-Tailwind%20CSS%20%2B%20shadcn%2Fui-06B6D4?logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/License-MIT-blue" alt="License MIT" />
</p>

---

## Table of Contents

- [Overview](#overview)
- [Core Capabilities](#core-capabilities)
- [Real-Time Architecture](#real-time-architecture)
- [UI Showcase](#ui-showcase)
- [Tech Stack](#tech-stack)
- [Project Structure](#project-structure)
- [Quick Start](#quick-start)
- [Environment Variables](#environment-variables)
- [API Reference](#api-reference)
- [ML & Data Pipelines](#ml--data-pipelines)
- [Testing & Verification](#testing--verification)
- [Deployment & Troubleshooting](#deployment--troubleshooting)

---

## Overview

**HypeX AI** is a full-stack crypto intelligence workspace built to track fast-moving meme tokens, detect abnormal pump/dump or social-spike behavior, score market trust vs. hype, and simulate launch trajectories in real time.

It pairs a **FastAPI real-time streaming engine** (`WebSockets` + `SSE` + background DexScreener/Reddit sync) with a **React + TypeScript analytics dashboard**, and runs seamlessly either against **MongoDB Atlas** or out-of-the-box with an **automatic local SQLite compatibility layer** (`hype_navigator.db`).

---

## Core Capabilities

- **Live WebSocket & SSE Streaming**: Automatic WebSocket connection (`/api/v1/ws/live`) with exponential-backoff reconnect, HTTP polling fallback (`/api/v1/realtime/snapshot`), and a live status indicator (`LIVE WS` / `LIVE POLL`) + one-click **Sync** button in the top bar.
- **Background DEX & Anomaly Engine**: Periodically refreshes top tracked coins from DexScreener (async + TTL-cached), recalculates hype/trust/sentiment/prediction scores, records time-series `trend_points`, and runs IsolationForest anomaly checks to trigger live alerts.
- **Dynamic Token Discovery & Watchlist**: Track any token live from DexScreener (`POST /api/v1/coins/track/{symbol}`), pin tokens to your personal **Watchlist** (`/api/v1/watchlist`), and get automatic threshold alerts for hype, trust, or price targets.
- **On-Chain & Whale Intelligence**: Live DEX pool liquidity depth, liquidity-to-market-cap ratio, 24h buy/sell order flow, volume-to-liquidity turnover, and `0–100` whale concentration risk scoring (`GET /api/v1/coins/{symbol}/onchain`).
- **Multi-Source Social Sentiment**: Ingests Twitter/X (`twscrape`) and Reddit (`praw` or zero-config public Reddit JSON fallback) with VADER compound sentiment scoring and CSV export.
- **Interactive Alert Workflow & Preferences**: Filter alerts by severity/status, transition alerts (`Investigate` / `Resolve` / `Reopen`), broadcast new custom alerts live, configure per-user alert preferences (`/api/v1/auth/preferences`), or send notifications via EmailJS.
- **Influence Network Radar & Executive Reports**: Radial influencer network graph, PageRank centrality metrics, hourly social activity distribution, and downloadable JSON/CSV intelligence reports.
- **Hype Replay, Live Strategy Backtester & 30-Day ML Playground**: Scrub through historical/live trend points with catalyst markers, backtest **Hype + Sentiment / Sentiment Only / Hype Breakout** strategies against **Buy & Hold ROI**, or simulate token launches powered by `price_direction_predictor.joblib`.
- **Multi-User Auth (JWT + EIP-191 Wallet)**: Backend PBKDF2-HMAC-SHA256 email authentication with HS256 JWT bearer tokens (`/api/v1/auth/*`) and cryptographic MetaMask `personal_sign` nonce verification (`eth-account`).

---

## Real-Time Architecture

![System Architecture](images/architecture.png)

```mermaid
flowchart LR
  U[Browser Client] -->|WS /api/v1/ws/live & REST| FE[React + Vite UI]
  FE -->|RealtimeProvider| API[FastAPI Backend]
  API -->|Background Tick Loop| RT[RealtimeHub Engine]
  RT -->|Async TTL Cache| DEX[DexScreener API]
  RT -->|VADER + Public/PRAW| SOC[Reddit & Twitter/X]
  RT -->|IsolationForest + Scoring| ML[scikit-learn Artifacts]
  API --> DB{Storage Router}
  DB -->|Primary when reachable| MONGO[(MongoDB)]
  DB -->|Automatic local fallback| SQLITE[(SQLite hype_navigator.db)]
  RT -->|Broadcast market_tick / alerts| FE
```

### Live Data Workflow

![Workflow](images/workflow.png)

```mermaid
flowchart TD
  Start[FastAPI Lifespan Startup] --> DBCheck[Resolve MongoDB or SQLite Fallback]
  DBCheck --> Seed[Ensure Indexes & Seed Initial Data]
  Seed --> Loop[Start Background RealtimeHub Loop]
  Loop --> FetchDEX[Fetch Live Pairs from DexScreener]
  Loop --> FetchSocial[Periodic Social Pulse + VADER]
  FetchDEX --> Score[Recompute Hype, Trust, Sentiment & Risk]
  FetchSocial --> Score
  Score --> Anomaly[Run Anomaly Detector & Threshold Rules]
  Anomaly --> Persist[Update coins, trend_points, alerts]
  Persist --> Broadcast[Push Snapshot to WebSocket & SSE Clients]
```

---

## UI Showcase

| Landing / Hero | API Swagger Docs |
| :---: | :---: |
| ![Landing Preview](images/hero.png) | ![API Preview](images/api.png) |

| Market Pulse Dashboard | Trends & Social Intelligence |
| :---: | :---: |
| ![Dashboard](images/dashboard.png) | ![Trends](images/trend.png) |

| Live Alert Feed | Influence Network Radar |
| :---: | :---: |
| ![Alerts](images/alert.png) | ![Influence](images/influence.png) |

| 30-Day ML Playground | Executive Analysis Report |
| :---: | :---: |
| ![Playground](images/playground.png) | ![Report](images/report.png) |

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui, Recharts, Framer Motion, TanStack Query, React Router v6, EmailJS |
| **Backend** | FastAPI, Uvicorn, WebSockets, SSE (`StreamingResponse`), `httpx`, Pydantic v2, `pydantic-settings`, `eth-account` (EIP-191) |
| **Database** | PyMongo (MongoDB) with automatic drop-in SQLite adapter (`LocalSQLiteDatabase`) |
| **ML & Analytics** | `scikit-learn` (RandomForest, IsolationForest), `numpy`, `joblib`, `vaderSentiment`, `networkx` |
| **Social Scraping** | `praw` (Reddit OAuth), public Reddit JSON fallback, `twscrape` (Twitter/X) |
| **Testing & Tooling** | Vitest, Testing Library, ESLint, TypeScript, Python `unittest` |

---

## Project Structure

```text
.
├── src/
│   ├── components/
│   │   ├── dashboard/          # TopBar, Sidebar, MetricCards, TrendChart, AlertPanel,
│   │   │                       # TrendingCoins, MarketVisuals, HypeReplay, InfluenceRadar, InfluenceReport
│   │   ├── ui/                 # shadcn/ui primitives
│   │   └── RequireWalletAuth.tsx
│   ├── lib/
│   │   ├── api.ts              # REST helpers, WS URL builder, formatters
│   │   ├── realtime.tsx        # RealtimeProvider (WebSocket + polling fallback)
│   │   ├── walletAuth.ts       # MetaMask personal_sign session helper
│   │   ├── emailAuth.ts        # Local email auth helper
│   │   └── emailAlerts.ts      # EmailJS alert dispatcher
│   ├── pages/                  # Index, Login, Dashboard, Trends, Alerts, Replay,
│   │                           # Influence, Playground, Report, CoinDetail
│   └── test/                   # Vitest unit tests
├── backend/
│   ├── app/
│   │   ├── api/routes/         # health, auth, dashboard, coins, alerts, watchlist,
│   │   │                       # influence, social, models, replay, realtime
│   │   ├── core/config.py      # Pydantic settings, JWT & CORS/path parsing
│   │   ├── db/
│   │   │   ├── session.py      # MongoDB + automatic SQLite router
│   │   │   ├── sqlite_compat.py# PyMongo-compatible SQLite adapter
│   │   │   └── init_db.py      # Seeding & influencer bootstrap
│   │   ├── schemas/            # Pydantic v2 request/response & auth schemas
│   │   └── services/
│   │       ├── auth_service.py         # PBKDF2 passwords, HS256 JWT & EIP-191 verify
│   │       ├── dexscreener.py          # Async + cached DexScreener & whale metrics
│   │       ├── realtime_engine.py      # RealtimeHub background loop, watchlist & WS/SSE
│   │       ├── social_ingestion.py     # Twitter/X + Reddit (PRAW + public fallback) + VADER
│   │       ├── model_training.py       # 6-model training pipeline
│   │       ├── meme_dataset_scoring.py # Historical CSV scoring pipeline
│   │       └── playground_simulation.py# 30-day meme coin launch simulator
│   ├── ml_artifacts/           # Saved .joblib models & JSON calibrations
│   ├── exports/                # Scored & social CSV outputs
│   ├── tests/                  # FastAPI & WebSocket unittest suite
│   └── requirements.txt
├── data/Meme Coin/             # Historical meme coin CSV datasets
├── exports/social/             # Sample social CSV datasets
├── hype_navigator.db           # Pre-populated local SQLite fallback database
└── README.md
```

---

## Quick Start

### Prerequisites

- **Node.js** 18+ (tested with Node v24 / npm 11)
- **Python** 3.11.9 recommended (`scikit-learn==1.6.1` has prebuilt wheels on Python 3.11; `uv` can provision 3.11.9 automatically)
- *(Optional)* **MongoDB** local or Atlas URI — if omitted or unreachable, the backend automatically uses `hype_navigator.db`.

### 1) Install Frontend Dependencies

```bash
git clone https://github.com/itzdineshx/HypeX-Ai.git
cd HypeX-Ai
npm install
```

### 2) Setup Backend Virtual Environment

**Windows (PowerShell) with `uv` (recommended):**
```powershell
uv venv backend\.venv --python 3.11.9
uv pip install --python backend\.venv\Scripts\python.exe -r backend\requirements.txt
```

**Or standard `venv` (with Python 3.11):**
```bash
cd backend
python -m venv .venv
# Windows: .\.venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
```

### 3) Configure Environment Variables

For local development, point the frontend to your local FastAPI server by creating `.env.local` in the project root:

```env
VITE_API_BASE_URL=http://127.0.0.1:8000/api/v1
```

Optionally copy `backend/.env.example` to `backend/.env` to configure MongoDB Atlas, Reddit OAuth credentials, or custom polling intervals.

### 4) Run Backend & Frontend

**Terminal 1 — FastAPI Backend (with Real-Time WebSocket Engine):**
```powershell
cd backend
.\.venv\Scripts\uvicorn.exe app.main:app --reload --host 0.0.0.0 --port 8000
```
- Swagger UI: `http://localhost:8000/docs`
- ReDoc: `http://localhost:8000/redoc`

**Terminal 2 — React + Vite Frontend:**
```bash
npm run dev
```
- Frontend App: `http://localhost:8080`

---

## Environment Variables

### Frontend (`.env.example` / `.env.local`)
| Variable | Purpose | Default / Example |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | Base REST API URL (WS URL derived automatically) | `http://127.0.0.1:8000/api/v1` |
| `VITE_APP_NAME` | Display title | `Hype Navigator` |
| `VITE_DEFAULT_CHAIN_ID` | Default EVM chain ID | `1` |
| `VITE_EMAILJS_*` | Optional EmailJS keys for alert emails | *(optional)* |

### Backend (`backend/.env.example` / `backend/.env`)
| Variable | Purpose | Default |
| :--- | :--- | :--- |
| `MONGODB_URI` | MongoDB connection string | `mongodb://localhost:27017` |
| `MONGODB_DB_NAME` | MongoDB database name | `hype_navigator` |
| `SQLITE_DB_PATH` | Fallback SQLite path when Mongo is offline | `../hype_navigator.db` |
| `REALTIME_INTERVAL_SECONDS` | Background DEX & signal tick interval | `15` |
| `AUTH_SECRET_KEY` | Secret key for HS256 JWT signing | *(dev default)* |
| `AUTH_TOKEN_EXPIRE_HOURS` | JWT token lifetime in hours | `72` |
| `CORS_ORIGINS` | Allowed frontend origins (JSON array or CSV) | `http://localhost:8080,...` |
| `REDDIT_CLIENT_ID` / `_SECRET` | Optional PRAW credentials (falls back to public JSON) | *(optional)* |
| `TWITTER_ACCOUNTS_DB` | Path to `twscrape` SQLite accounts DB | `./twscrape_accounts.db` |
| `DEXSCREENER_SEARCH_URL` | DexScreener pair search endpoint | `https://api.dexscreener.com/latest/dex/search` |
| `DEXSCREENER_PROFILE_URL` | DexScreener token profiles endpoint | `https://api.dexscreener.com/token-profiles/latest/v1` |

---

## API Reference

Base prefix: `/api/v1`

### Health & Real-Time Streaming
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | API health, active storage backend (`mongodb` or `sqlite`), and realtime loop status |
| `WS` | `/ws/live` | WebSocket pushing live `market_tick`, `alert_created`, `alert_updated`, and `coin_tracked` events |
| `GET` | `/realtime/stream` | Server-Sent Events (SSE) stream of live snapshots |
| `GET` | `/realtime/snapshot` | Current aggregated live snapshot (`summary`, `trending`, `alerts`, `trend_points`) |
| `GET` | `/realtime/status` | Background ticker metrics (`tick_count`, `last_tick_at`, connected client counts) |
| `POST` | `/realtime/refresh` | Force an immediate live DexScreener (and optional social) sync + broadcast |

### Dashboard, Coins & Replay
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/dashboard/summary` | Tracked coin count, average hype/trust/sentiment, and open alerts |
| `GET` | `/dashboard/trending` | Top coins sorted by hype score and 24h change |
| `GET` | `/dashboard/trend-chart` | Historical & live time-series `trend_points` by symbol |
| `GET` | `/coins` | Search and filter tracked coins |
| `GET` | `/coins/{symbol}` | Coin details enriched with live DexScreener snapshot |
| `GET` | `/coins/{symbol}/realtime` | Full live DexScreener `top_pairs`, token profile, and mood emojis |
| `GET` | `/coins/{symbol}/onchain` | Live DEX liquidity depth, buy/sell order flow, and whale risk score |
| `POST` | `/coins/track/{symbol}` | Discover any token on DexScreener, score it, persist it, and broadcast live |
| `GET` | `/coins/{symbol}/alerts` | Recent alerts for a coin |
| `GET` | `/coins/{symbol}/influencers` | Top influencers associated with tracked coins |
| `GET` | `/replay/events` | Catalyst events timeline for hype replay |

### Auth & Watchlist
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/auth/register` | Register email/password account and return HS256 JWT |
| `POST` | `/auth/login` | Authenticate email/password and return HS256 JWT |
| `POST` | `/auth/wallet/nonce` | Issue EIP-191 sign-in nonce for MetaMask wallet |
| `POST` | `/auth/wallet/verify` | Verify MetaMask `personal_sign` signature and return JWT |
| `GET` | `/auth/me` | Return authenticated user profile |
| `GET` / `PUT` | `/auth/preferences` | Read or update per-user email alert notification preferences |
| `GET` / `POST` | `/watchlist` | List or pin tokens with custom hype/trust/price alert thresholds |
| `DELETE` | `/watchlist/{symbol}` | Unpin a token from the user's watchlist |

### Alerts, Influence, Social & ML Models
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/alerts` | Filter alerts by `severity` and `status` |
| `POST` | `/alerts` | Create and broadcast a new live alert |
| `PATCH` | `/alerts/{alert_id}/status` | Update alert status (`active`, `investigating`, `resolved`) and broadcast |
| `GET` | `/influence/top` | Ranked influencer leaderboard |
| `GET` | `/influence/metrics` | Per-influencer reach/trust/activity scores |
| `GET` | `/influence/activity` | 4-hour UTC posting activity histogram from `social_posts` |
| `GET` | `/influence/radar` | Computed 2D coordinates, node sizes, quality scores, and tiers |
| `POST` | `/social/fetch` | Fetch Twitter/Reddit posts, run VADER sentiment, store in DB, optional CSV export |
| `GET` | `/social/posts` | Query stored social posts filtered by `source` |
| `POST` | `/models/train-all` | Train and persist all 6 ML models to `backend/ml_artifacts` |
| `POST` | `/models/score-meme-data` | Score `data/Meme Coin/*.csv` datasets and update DB + CSV exports |
| `POST` | `/models/playground-simulate` | Run 30-day meme coin trajectory simulation using trained ML model |

---

## ML & Data Pipelines

Run offline or via API:

```bash
# Train all 6 ML models (VADER calibration, Trend Spike, Price Direction, Trust Regressor, IsolationForest, NetworkX Graph)
cd backend
python train_all_models.py

# Score historical meme coin CSV datasets into DB & backend/exports/scored/
python score_meme_coin_data.py

# Fetch live social posts into DB & backend/exports/social/
python fetch_social_data.py --twitter-limit 120 --reddit-limit 60
```

---

## Testing & Verification

```bash
# Frontend unit tests (Vitest)
npm run test

# Frontend TypeScript check & production build
npx tsc --noEmit
npm run build

# Backend unit & WebSocket integration tests
backend\.venv\Scripts\python.exe -m unittest discover -s backend/tests -v
```

---

## Deployment & Troubleshooting

- **Backend Production Command**:
  ```bash
  uvicorn app.main:app --host 0.0.0.0 --port $PORT
  ```
- **Frontend Cannot Reach Local Backend**: Ensure `.env.local` sets `VITE_API_BASE_URL=http://127.0.0.1:8000/api/v1` and `CORS_ORIGINS` includes `http://localhost:8080`.
- **MongoDB Unreachable**: No crash occurs—the backend logs a warning and switches to `SQLITE_DB_PATH` (`hype_navigator.db`) automatically. For MongoDB Atlas deployments, verify IP allowlists and TLS URI credentials.
- **Python 3.14 Wheel Errors**: Use Python **3.11.9** (via `uv venv --python 3.11.9`) so `scikit-learn==1.6.1` installs from prebuilt wheels without needing a local C/C++ compiler.

---

Built for real-time crypto signal intelligence and rapid full-stack experimentation.
