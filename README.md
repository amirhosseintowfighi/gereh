# گره — Gereh Cloud

Website, customer panel, admin panel and backend for **Gereh**, a Persian (RTL) cloud-server, web-hosting and domain provider. The public site also has an English version at `/en`.

**Stack:** Next.js 16 (App Router, Turbopack, React Compiler) · React 19 · TypeScript · Tailwind CSS 4 · Drizzle ORM (PostgreSQL or embedded PGlite) · Zod · Vitest · Playwright · a Go Terraform provider

## Getting started

```bash
npm ci
npm run dev          # http://localhost:3000 — demo mode (.env.development: DEMO=1), in-memory database with demo data
```

**Demo mode vs production** (one rule, `src/server/demo.ts`): demo mode is on only with `DEMO=1` (or the older `SEED_DEMO=1` / `NEXT_PUBLIC_DEMO=1`) and in the test suite. Only then does the demo seed run, do simulators stand in for missing integrations, and does the header show «حالت نمایشی». Anything else is production: every figure comes from real records or real measurements, empty data says so, and an integration without credentials reports that it is not configured. Admin › تنظیمات › «داده‌های نمونه» finds (and, with typed confirmation, removes) rows an old demo seed left in a database.

Demo logins use the password `Demo1234!`:

| Account | Role |
|---|---|
| `demo@gereh.net` | Customer with servers, hosting, domains, invoices and tickets |
| `admin@gereh.net` | Staff, owner role |
| `kaveh@gereh.net` / `shima@gereh.net` | Staff with the support / finance roles |

**Server install:** on a fresh Ubuntu/Debian server run `sudo bash deploy/install.sh`. It sets up Node.js, PostgreSQL, a systemd service, Nginx, SSL, the firewall and daily backups, and installs the `gereh` command for updates with automatic rollback, backups and restores. See [`deploy/README.md`](deploy/README.md).

To configure manually instead, copy `.env.example` to `.env` and set at least `DATABASE_URL`, `APP_SECRET`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`. In demo mode any integration without credentials falls back to a simulator (Virtualizor, Kubernetes, S3, Zarinpal/IDPay, WHM/cPanel, PowerDNS, ResellerClub, AI and inquiry providers) and payments use a test gateway; in production each of them reports that it is not configured. Messages go to an in-memory outbox.

| Script | What it does |
|---|---|
| `npm run build` / `npm start` | Production build and server (the background worker starts with the server) |
| `npm run typecheck` | Generates route types (`next typegen`) and runs `tsc` |
| `npm run lint` | ESLint, including the React Compiler rules |
| `npm test` | Vitest: `unit` (happy-dom) and `server` (Node + PGlite per file) projects |
| `npm run test:e2e` | Playwright against the production build (run `npm run build` first; `CHROMIUM_PATH` for a preinstalled browser) |
| `npm run audit:responsive` | Visits every route at 360–3440px (phones to ultrawide monitors) and reports page overflow, overlapping or cut-off text, clipped buttons, console errors and broken links (server with `E2E=1 SEED_DEMO=1` at `BASE_URL`; options in `scripts/responsive-audit.mjs`) |
| `npm run bench` | Lighthouse and HTTP load benchmark; writes `benchmarks/RESULTS.md` |
| `npm run assets` | Regenerates icons and `og.png` from `public/icon.svg` |

## Architecture

```
src/app/(fa)/(site)     public pages (fa): home, vps, hosting, domains (+ /domains/[tld]), about, contact,
                        status, kb (+ articles), docs/api, blog (+ posts, tags, rss.xml), compare, legal pages
src/app/(en)/en         English public site; its own root layout (<html lang="en" dir="ltr">), hreflang pairs with the Persian pages
src/app/(fa)/(auth)     /auth: password, SMS OTP, 2FA, registration, password reset
src/app/(fa)/panel      customer panel: servers, hosting, domains/DNS, billing, tickets, keys/API, affiliate, account/team
src/app/(fa)/admin      staff panel: users, services, billing, reports, tickets, live chat, products, infra, status,
                        Virtualizor, coupons, announcements, blog, audit, settings
src/app/api             rpc/[method], state, pay/callback, kyc, chat, admin/reports, v1 (public REST), test (e2e only)
src/server              backend (server-only): db/, rpc/, worker/, auth, providers, payments, messaging, reports …
src/lib                 code shared by client and server: catalogue/pricing, money, Jalali dates, Markdown, store
src/content             knowledge-base articles, API docs, TLD copy, English copy, demo blog posts
drizzle/                SQL migrations (applied automatically on first database use)
integrations/           terraform-provider-gereh (Go)
```

**Data flow.** The client store (`src/lib/store.ts`) loads `GET /api/state?scope=customer|admin` and calls `POST /api/rpc/<group.method>`. Every method validates its input with Zod and checks authorization on the server. After each mutation the client reloads state. The server re-prices every SKU, so amounts sent by the browser are never trusted.

**Auth.** Login codes by SMS go through Kavenegar, or through OTPy (api.otpy.ir) when it is chosen in admin › تنظیمات › «پیامک و ایمیل» with its API key (stored encrypted): OTPy makes, sends and checks the code, its wait time drives «ارسال مجدد», and an empty balance or a bad key shows the user a clear message and notifies the owners (`src/server/sms/otpy.ts`). Passwords are hashed with scrypt. Sessions use a random 256-bit token in an HttpOnly, SameSite=Lax cookie, and only its SHA-256 is stored. OTP codes are also stored hashed. Logins support TOTP 2FA. Rate limits are kept in Postgres.

**Staff roles.** One table in `src/lib/rbac.ts` drives both the server checks (`needPerm` in `src/server/ctx.ts`) and the admin menu. Each area has a `view` and a `manage` level, and a few dangerous actions are separate permissions (customer contact details, impersonation, 2FA reset, deleting a customer's server, refunds, manual wallet/payment corrections). Roles: `owner` (everything), `ops` (service operations), `support`, `finance`, `sales` and `viewer` (read-only analyst, contact details masked). The admin state (`/api/state?scope=admin`) carries only what the role may see. The full matrix is in [`docs/ADMIN-RBAC.md`](docs/ADMIN-RBAC.md) and on the admin page «نقش و دسترسی من». Staff can impersonate a customer, and the audit log records both identities.

**Identity verification.** Customers upload documents from the panel (`POST /api/kyc`; stored outside the web root in `KYC_DIR`, type checked by magic number). Admin › «احراز هویت» lists customers waiting for review with a count in the menu; staff with `users:pii` see the documents (zoom, rotate, PDF inline) through `/api/admin/kyc/<uid>/<file>`, every view is audited, and they approve or reject with a reason the customer receives by notification and email. The same review sits on each customer's page.

**Audit log.** Staff actions go to the `audit` table with who (name and id), when, the target, the reason, non-secret before/after values, the result and a request id. A database trigger makes the table append-only (`drizzle/0046_admin_audit.sql`). Wallet corrections and manual invoices take an idempotency key, so a double submit applies once.

**Teams.** Customers invite colleagues with the role `admin`, `tech` or `billing`. Members work in the owner's account, and their role is enforced on every RPC call.

**Worker** (`src/server/worker`). The worker runs inside each server process, started from `src/instrumentation.ts`; set `WORKER=0` to disable it. Jobs live in a Postgres queue and are claimed with `FOR UPDATE SKIP LOCKED`. Provisioning is idempotent. Periodic jobs:
- every 5 minutes: usage collection and alerts, ticket SLA checks;
- hourly: hourly billing;
- daily: renewals with wallet auto-pay, overdue → suspend → terminate, reminders, Virtualizor reconciliation and cleanup.

**Payments.** Zarinpal v4, IDPay and iSunnyMoney are supported, and verification is idempotent. Their keys are entered in admin › تنظیمات › «مالی و درگاه» (stored encrypted; the server environment is the fallback). An iSunnyMoney payment the gateway has not decided yet is asked again every 5 minutes, so none is left hanging. VAT is frozen on each invoice. Official invoices are generated from the buyer's legal details.

**Services on sale.** Admin › تنظیمات › «سرویس‌های قابل فروش» switches each service (servers, hosting, domains, PaaS, databases, …) off for new purchases. The server refuses new orders of it from customers by every door (panel, REST API, MCP, assistant), the site hides it from its menus and its page says sales are paused; existing services keep working, renewing and being managed.

## Public API and Terraform

- REST API at `/api/v1` with bearer tokens from the panel (read or read/write scope, 120 requests per minute). The OpenAPI 3.1 spec is at `/api/v1/openapi.json`, and the docs page is `/docs/api`.
- `integrations/terraform-provider-gereh` provides the `gereh_dns_record` resource and the `gereh_server` data source. CI runs `go vet`, `go test` and `go build`.

## DevOps services

- **Public pages:** `/devops` is the landing page, with:
  - pain points, 10 services, the engagement process, packages and one-off offers, the SLA table, security commitments, typical journeys, the tool stack, FAQ and the request form;
  - a detail page per service at `/devops/[service]`;
  - an English version at `/en/devops`.
  Pages carry Service, OfferCatalog and FAQ JSON-LD. Content lives in `src/content/devops.ts`; prices there are in Toman, excluding VAT.
- **Request form:**
  - qualifies the lead: company size and stage, current infrastructure, services, budget, urgency and NDA;
  - protected by a honeypot field and a rate limit (3 per hour per IP);
  - emails sales (`DEVOPS_INBOX`) and the client, and notifies owner/sales staff;
  - requests that never become a contract are deleted after 24 months, as the privacy policy states.
- **Admin `/admin/devops`** (permission area `devops`: owner and sales):
  - pipeline stages, assignee, deal value and internal notes;
  - creating a project from a won lead;
  - editing milestones, posting progress reports the customer sees and is emailed, and issuing one-off invoices.
- **Customer panel `/panel/devops`:** projects with milestones, monthly hours used, the next invoice date and progress reports. Retainer invoices are issued daily by the worker (`devops.billing`); each billing period is claimed atomically, so it is never billed twice.

## Campaigns and customer messages

Admin › «کمپین‌ها و پیام‌ها» (`/admin/campaigns`, permission area `announcements`: owner and sales):

- **Audiences:** all customers, with or without an active service, new or old (by days since sign-up), services ending within N days, suspended or expired services, low wallet balance, unpaid invoices, buyers, never bought, no purchase in N days, holders of one service type, or a pasted list. Staff and suspended accounts are never included. The composer counts the group live, per channel, and how many switched that channel off.
- **Channels:** panel notification, email, SMS (Kavenegar) and Telegram/Bale. News and offers follow the customer's «اخبار و پیشنهادها» switches and every such email has an unsubscribe link (`/unsub/<token>`); alerts follow «سرویس‌ها». Placeholders: `{name}`, `{balance}`, `{code}`, `{discount}`, `{link}`.
- **Sending:** test to yourself, send now or schedule (Jalali date and Tehran time), cancel. The worker sends in batches of 100 (`campaign.send`); one `campaign_recipients` row per customer is written first, so a retried batch never messages anyone twice.
- **Discounts and links:** a campaign can make its own coupon. Its tracked link `/c/<slug>` (each recipient gets `?r=<token>`) counts clicks and unique visitors, remembers the campaign for 30 days and fills the code into the cart. Sign-ups and orders from that browser, or with the campaign's code, are tagged with the campaign (`users.campaign_id`, `invoices.campaign_id`). A «فقط لینک ردیابی» campaign is a link alone, for Instagram, ads or partners.
- **Results:** clicks, recipients who clicked, sign-ups, orders, direct revenue (tagged orders, net of VAT), influenced revenue (recipients' purchases within the attribution window, 7 days by default), coupon uses, daily clicks and revenue.
- **Automatic alerts** (job `campaign.alerts`, hourly; off until switched on): a service (monthly server, hosting, domain, Geo DNS) ending in N days, each step once; and a wallet below a set amount for customers with an active service, once until it is topped up again.

## AI API on OpenRouter

The AI API (`/api/ai`, served as `api.gereh.dev`; customer guide at `/docs/ai-api`) resells every model OpenRouter offers. Customers use one `gk-` key with the OpenAI, Anthropic or Gemini formats, and pay in Toman from the wallet.

- **Provider:** OpenRouter (`https://openrouter.ai/api/v1`). Its key is `OPENROUTER_API_KEY`, set on the server with `sudo gereh ai-key`; it stays server-side only. `AI_UPSTREAM_URL` with `AI_UPSTREAM_KEY` points at another OpenAI-compatible provider instead. Without a key, demo mode answers from a simulator.
- **Catalog:** the job `ai.sync` (every 6 hours; admin › API هوش مصنوعی › «همگام‌سازی همین حالا») imports every chat, embedding, image, speech, transcription and rerank model under its OpenRouter id, such as `anthropic/claude-opus-5.5`:
  - New priced models start active. Free models and variable-price routers stay off.
  - Models OpenRouter drops are switched off.
  - Older short ids (`claude-opus-5.5`) keep working as aliases.
  - A bundled snapshot (`src/server/ai/openrouter-snapshot.json`, refreshed with `node scripts/openrouter-snapshot.mjs`) fills the catalog on first boot. Code: `src/server/ai/openrouter.ts`, `src/lib/openrouter.ts`.
- **Prices:** OpenRouter's USD price × the dollar rate (default 310,000 Toman) × (1 + markup). The admin sets the rate and markup, and changing either reprices every model at once. Billing:
  - Chat requests are billed at the larger of the list price and OpenRouter's reported cost (`usage.cost`), which covers long-context tiers, web search and server tools.
  - Image, audio, embedding and rerank requests are billed at the reported cost when OpenRouter gives one.
  - The provider's cost is never shown to customers.
- **Routing:** a key's routing preference is sent as `provider.sort`. OpenRouter's `models` fallback list and `route` are stripped, so a request can't reach a model other than the one it is billed for. Requests carry app attribution (`HTTP-Referer`, `X-OpenRouter-Title`).

## Telegram and Bale bots

Customers link a chat from the panel (one-time link, or the code sent by hand) and talk to «دستیار گره» there; the account's notifications arrive in the owner's chat. Bot tokens, mode (webhook or polling) and Telegram's outbound proxy are set in admin › تنظیمات › «پیامک و ایمیل»; saving applies them at once.

**«حالت مدیریت» for staff.** A staff member links their own chat and switches it to management mode in the panel. The chat then receives the site's events for the areas their role may see (new purchases, deliveries and failed deliveries, new tickets and customer replies, live chats), answers a ticket or chat with «✍️ پاسخ» and the next message, and has /tickets, /chats, /orders and /stats. Anything else is asked of the staff assistant, whose actions are confirmed with a button and limited by the role exactly as in the panel; actions that need the resource's name typed stay in the panel. Code: `src/server/bots/staff.ts`.

## Content and support

- **Knowledge base** (`src/content/kb.ts`): searchable, with TechArticle JSON-LD.
- **Blog:** staff write posts in Markdown with a live preview at `/admin/blog`. Posts get BlogPosting JSON-LD and an RSS feed. All Markdown is rendered to React elements, never raw HTML, and links are restricted to safe schemes.
- **Live chat:** a widget on public pages and a staff inbox at `/admin/chats`. Visitors are identified by a token (only its hash is stored). The chat suggests relevant KB articles and emails a transcript when it closes.
- **Status page** `/status`: incidents are managed in the admin panel and the page shows 90-day uptime.
- **Reports** `/admin/reports`: finance by Jalali month (net, VAT, refunds, top-ups, product mix, top customers, gateways, outstanding) and SLA per support agent, with an `.xlsx` export.

## Quality gates

- **SEO:** every public page has a title, description, canonical URL, Open Graph and Twitter tags and valid JSON-LD. The sitemap includes KB articles, TLD pages, blog posts and hreflang alternates. `robots.txt` disallows the panel, admin and auth pages.
- **Accessibility:** axe (WCAG 2.1 A/AA) passes on every public page in both languages, at desktop and mobile sizes.
- **Tests:** more than 1,100 Vitest tests (unit + server), about 290 Playwright tests and a script that runs backup, restore and rollback against a real PostgreSQL (`tests/deploy/gereh.test.sh`). CI runs typecheck, lint, tests, build, e2e, the deploy script checks and the Terraform provider checks on every push.
- **Performance:** see [`benchmarks/RESULTS.md`](benchmarks/RESULTS.md).

Design and development: [Virgule](https://virgule.studio)
