# Coliving Bot & Mini App

A multi-group **Telegram bot + Mini App (`Coliving Hub`)** for managing coliving cleaning schedules, duty swaps, shared purchases, and joint fund reimbursements — built on Telegram's serverless **`tgcloud`** platform with full **English (`en`)** and **Ukrainian (`uk`)** support.

## Features

- **Cleaning Schedules**
  - **Room → Section hierarchy**: Organize cleaning into rooms containing 1-person sections (no bulky checklists).
  - **3 Rotation Modes**:
    - **Auto-Balance** — Hungarian minimum-cost assignment prioritizing residents who haven't cleaned a section longest.
    - **Shift by N** — Deterministic ring rotation with rotating rest slots and fair wrap-around on shortfall.
    - **Smart Random** — Randomized assignment avoiding back-to-back repeats.
  - **Special Cleanings** — One-off or repeating (every N cycles), standalone or attached to an existing section, auto-assigned or pinned.
  - **Flexible Deadlines & Smart Reminders** — Deadlines tied to the next scheduled run (default) or fixed hours, with daytime-only (`09:00–21:00` local time) DM-first reminders and a single calm final-call/overdue nudge in the group.

- **Clutter-Free Group & Resident Workflows**
  - Group schedule and reminder cards keep only **Mark Done** and **Swap** buttons — personal menus, pickers, prompts, and admin controls stay in DM or the Mini App.
  - **1-for-1 Trade & 1-way Cover Swaps**: Swap tasks directly with another roommate or hand a task over as extra work (cover). Completed tasks are protected from accidental swaps.
  - **Trust Self-Check + Admin Check-Off**: Residents mark their own tasks done directly; admins can check off, redo, or reset tasks privately in DM or the Mini App.
  - **Resident Disambiguation**: Displays `@username`, contact/room number, or fallback `#id` alongside names so duplicate names are never confused.

- **Shared Purchases & Joint Fund**
  - Immediate (`now`) or recurring every-N-days purchase rules.
  - Regular residents can add purchases as **Auto-rotate** or **Open (who is free)**; admins can also **Pin** a specific buyer.
  - Anyone can reassign a buyer (`Choose Buyer`), enter optional cost in DM or the Mini App, and either **Request Joint Fund** reimbursement (defaulting to the configured Treasurer) or mark **No reimbursement needed**.

- **Telegram Mini App (`Coliving Hub`)**
  - Zero-build ES module SPA hosted directly by `tgcloud` static serving (`miniapp/`).
  - Adapts to Telegram light/dark themes and covers all DM resident and admin workflows (Tasks, Swaps/Cover, Purchases, Stats, Admin Overview, Check-off, Residents, Rooms & Sections, Schedule/Rotation/Reminders, Specials, and Purchase Settings/Rules).
  - Uses the official `Telegram.WebApp.Serverless.call` API with platform-verified `initData`.

## Project Layout

| Path | Description |
| --- | --- |
| `tgcloud/schema.js` | SQLite database schema (10 tables, unique indexes, no foreign keys) |
| `tgcloud/lib/` | Core logic: i18n, timezone/cadence math, rotation engine, schedule/purchase engines, formatters, auth, DB helpers, Mini App helpers |
| `tgcloud/handlers/` | Bot update handlers (`message.js`, `callback_query.js`, `my_chat_member.js`) |
| `tgcloud/endpoints/` | Authenticated Mini App endpoints (`appBootstrap`, `residentAction`, `purchaseAction`, `adminAction`) |
| `tgcloud/tasks/` | Background tasks (`schedulerTick.js` cron every 15 min, `dedupData.js`) |
| `miniapp/` | Bilingual Telegram Mini App front-end (`index.html`, `styles.css`, `api.js`, `i18n.js`, `app.js`, `views/`) |
| `tests/` | Offline unit and integration tests using an in-memory `tgcloud` SDK mock |
| `tgcloud.jsonc` | Static hosting (`miniapp/`) and cron schedule configuration |
| `docs/` | `tgcloud` SDK reference documentation |

## Prerequisites

- **Node.js** 20+ (with `npm`)
- A Telegram bot token from [@BotFather](https://t.me/BotFather)

## Running & Deploying

There is no local server to run — `tgcloud` deploys the bot handlers, endpoints, tasks, cron schedules, and Mini App static site to Telegram's serverless cloud.

### 1. Install dependencies

```bash
npm install
```

### 2. Link your bot

```bash
npx tgcloud login
```

### 3. Deploy code, schedules, and Mini App

```bash
npm run deploy
# equivalent to: npx tgcloud push
```

`push` deploys all modules under `tgcloud/`, the `scheduler-tick` cron schedule (`*/15 * * * *` UTC), and the `miniapp/` static site, and prints your Mini App URL (`https://app<app_id>.tgcloud.ai/`).

> **Note:** If you deploy to a different bot/app ID, update `MINI_APP_URL` in `tgcloud/lib/miniApp.js` to match the URL printed by `npx tgcloud push` and push again.

### 4. Apply database schema migrations

Deploying never modifies the database automatically. After the first push (or any `tgcloud/schema.js` change), run:

```bash
npx tgcloud migrate
```

### 5. Useful CLI commands

```bash
npx tgcloud status                                              # Show local changes vs snapshot
npx tgcloud webhook                                             # Verify webhook matches handlers
npx tgcloud tasks                                               # Inspect task queue & cron schedules
npx tgcloud run tasks/schedulerTick '{}'                        # Run scheduler tick manually
npx tgcloud run endpoints/appBootstrap '{}' --ctx '{ initData: { user: { id: 1 } } }'
```

## Running Tests Locally

All tests run offline against an in-memory mock of the `tgcloud` SDK (database, KV/cache, Bot API, and `EndpointError`):

```bash
npm test
```

## Bot Commands & Quick Start

1. Add the bot to your coliving group chat.
2. Run `/admin` (or `/setup`) inside the group to register it and open the private Admin Panel (or tap **Open Mini App** / send `/app` in DM).
3. Configure residents, rooms & sections, rotation mode, cadence, timezone, and optional Treasurer/currency.
4. Residents can tap **Join Roster** (or send `/join`) and open the bot in DM once so personal menus, swaps, reminders, and cost prompts can be delivered privately.

| Command | Where | Description |
| --- | --- | --- |
| `/start` | DM | Welcome message, Mini App button, and group picker |
| `/app` | DM | Open the Coliving Hub Mini App |
| `/admin` | Group / DM | Open the private Admin Panel |
| `/join` | Group | Join the cleaning roster |
| `/schedule` | Group | Post the active cleaning schedule |
| `/my` | Group | Send your cleaning duties & purchases to DM |
| `/buy <item>` | Group | Add a shared purchase (open for anyone to claim) |
| `/purchases` | Group | Send pending purchases & unpaid reimbursements to DM |
| `/stats` | Group | Send cleaning & purchase statistics to DM |
| `/setup` | Group | Register or refresh the group (admins only) |
| `/help` | Group / DM | Show command help |

> **Tip:** Core flows work with BotFather Privacy Mode ON. Turning Privacy Mode OFF (or making the bot a group admin) lets the bot passively discover active chat members as 1-tap roster suggestions.
