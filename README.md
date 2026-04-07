# Goat Pilot API

NestJS backend for [Goat Pilot](https://goatpilot.hu) — CleverGoat's AI-first social media auto-posting platform.

Built on NestJS 11 + TypeScript + Sequelize (Postgres via Supabase) + BullMQ (Redis).

---

## Prerequisites

- **Node.js** ≥ 20
- **Redis** (BullMQ queues) — local: `brew install redis && brew services start redis`
- **Postgres** — typically a Supabase project (the API connects via the Sequelize Postgres dialect)
- **OpenAI API key** — for AI generation

---

## Setup

```bash
npm install
cp .env.example .env
# fill in .env with real values (Supabase, DB, OpenAI, Resend, …)
```

See `.env.example` for the full list of required variables.

---

## Running

The API and the queue worker run as **two separate processes**.

```bash
# API (HTTP server) — watch mode
npm run start:dev

# Worker (BullMQ consumer) — runs jobs: plan-calendar, generate-post, publish-*
npm run start:worker
```

Production:

```bash
npm run build
NODE_ENV=production npm run start:prod        # API
NODE_ENV=production npm run start:worker:prod # Worker
```

---

## Environments & configuration

The API uses **`@nestjs/config`** with environment-aware loading. On startup it reads env files in this order (first match wins per key):

1. `.env.${NODE_ENV}.local` — gitignored, for local secrets per environment
2. `.env.${NODE_ENV}` — per-environment defaults (e.g. `.env.development`, `.env.production`)
3. `.env.local` — gitignored, local overrides
4. `.env` — gitignored, local fallback

`NODE_ENV` defaults to `development`.

### Recommended layout

| File | Committed? | Purpose |
|---|---|---|
| `.env.example` | ✅ | Template with all required keys |
| `.env` | ❌ | Your local dev values (secrets OK) |
| `.env.development` | optional | Non-secret dev defaults shared by team |
| `.env.production` | ❌ | Production secrets — typically injected by your deployment platform (Docker, k8s, Vercel, Railway…) instead of committed |
| `.env.test` | optional | Used by `npm test` if needed |

> **Never commit secrets.** `.gitignore` already excludes `.env`, `.env.local`, and `.env.*.local`.

### Required variables

See `.env.example`. The full list:

| Variable | Description |
|---|---|
| `NODE_ENV` | `development` / `production` / `test` |
| `PORT` | API HTTP port (default 5123) |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | Supabase project credentials |
| `DB_HOST` / `DB_PORT` / `DB_NAME` / `DB_USER` / `DB_PASSWORD` / `DB_SSL` | Postgres (Sequelize) |
| `CORS_ORIGIN` | Allowed frontend origin |
| `RESEND_API_KEY` / `EMAIL_FROM` / `DASHBOARD_URL` | Email (Resend) + dashboard link in emails |
| `REDIS_HOST` / `REDIS_PORT` | BullMQ |
| `OPENAI_API_KEY` | OpenAI |
| `MAX_CHAT_ITERATIONS` | Max tool-call iterations per AI chat request |

---

## Database migrations

SQL migrations live in `migrations/` and are applied manually (against the Supabase Postgres). Naming: `NNN_description.sql`, sequential.

```bash
# apply with psql
psql "$DATABASE_URL" -f migrations/024_content_plan_goal.sql
```

---

## Tests

```bash
npm test                 # all unit tests
npm run test:cov         # with coverage
npm run test:e2e         # e2e tests
npx jest path/to/spec    # single file
```

---

## API documentation (Swagger)

The API exposes Swagger at `/api` when running. To export the OpenAPI spec to disk:

```bash
npm run swagger:export   # writes openapi.json
npm run swagger:fetch    # downloads it from a running instance
```

---

## Project structure

```
src/
├── ai/                # AI service (OpenAI client, prompts, structured JSON)
├── auth/              # Supabase auth guard, JWT validation
├── billing/           # Tier limits, usage counters, Stripe integration
├── brand-identities/  # Brand profile (tone, audience, products, …)
├── content-plans/     # Campaigns: rules, cadence, goal, schedule
├── email/             # Resend client + notification email templates
├── groups/            # Project (workspace) within an organization
├── media-assets/      # Image generation + storage
├── notifications/     # Notification system (in-app + email, locale-aware)
├── organizations/     # Top-level tenant
├── posts/             # Post lifecycle (planned → published)
├── publishing/        # Calendar planner, planned-post generator, publishers
│   └── workers/       # BullMQ workers (plan-calendar, generate-post, publish-*)
├── app.module.ts      # API module
├── worker.module.ts   # Worker module (separate process)
├── main.ts            # API bootstrap
└── main.worker.ts     # Worker bootstrap
```

---

## Architecture notes

- **Two-process model.** API serves HTTP; worker consumes BullMQ jobs. They share the same Postgres + Redis.
- **All times stored in UTC.** Display uses Project.timezone.
- **Calendar Intelligence** plans topic+angle pairs ahead of time; the generator turns them into posts 48h before publish.
- **AI prompts are written in English** for accuracy; output language (Hungarian for Hungary market) is enforced as a rule in the prompt.

For deeper context see `docs/` in the monorepo root.
