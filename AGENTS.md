# AGENTS.md

This file provides guidance to AI agents when working with code in this repository.

## Commands

```bash
bun install       # install dependencies
bun run db:generate # generate a migration after editing lib/db/schema.ts
bun run db:migrate  # apply committed database migrations
bun run db:check    # verify migration snapshot consistency
bun start         # run the bot
bun --watch index.js  # dev mode with auto-restart
bun run lint      # run oxlint
bun run fmt       # format with oxfmt (fmt:check to verify)
```

Run `bun test` for the mocked bulk-purge and timeout regression tests (no Slack or database access required). Bun shares `mock.module` stubs across test files, so a test's mocks must also export whatever other test files import from the same module.

## Architecture

Prometheus is a Slack bot built with `@slack/bolt` in Socket Mode. It runs via `bun` and uses PostgreSQL through Bun's native `SQL` client. `DATABASE_URL` is required at startup.

**Entry point:** `index.js` — initializes the Bolt app with `SLACK_USER_TOKEN` (xoxp) and registers all four handler categories.

**Four handler categories**, each auto-discovered by their `index.js` loader:

- `lib/commands/` — subcommands under `/pro <subcommand>`. Each file exports a default with `{ name, execute }`. The router in `index.js` dispatches by name.
- `lib/shortcuts/` — message shortcuts (e.g. Delete Message, Destroy Thread). Each exports `{ callbackId, execute, viewCallbackId?, handleView? }`.
- `lib/listeners/` — event listeners. Each exports a default function + optional `export const event = 'type'` (defaults to `'message'`) and `priority` (lower runs first). Returning `false` stops later listeners for that event.
- `lib/actions/` — block kit action handlers. Each exports `{ actionId, execute }`.

**Permission model** (`lib/perms.js`):

- `isGlobalAdmin(userId, client)` — stored in the PostgreSQL `global_admins` table OR a current Slack workspace admin/owner. Pass the user-token client so Slack role checks have `users:read` access. `lib/db.js`'s function only checks stored grants.
- `isWorkspaceAdmin` — Slack API check (`users.info`)
- `isChannelManager` — `appointed_managers` with `role = 'manager'`
- `isChannelModerator` — any role in `appointed_managers` (manager or moderator)
- `canManage` — globalAdmin OR channelManager (for delete/destroy/welcome)
- `canBan` — globalAdmin OR channelModerator (for ban/unban/@here)
- `canAnchor` — `canManage` OR workspaceAdmin
- Workspace admins and owners automatically have full global admin permissions, including `/pro admin`; `SUPERADMINS` grants additional users registry access only. Neither automatically inserts rows into `global_admins`.

**Database** (`lib/db.js`): Uses Bun's native pooled PostgreSQL client, defaulting to four connections per bot instance. The Drizzle schema is `lib/db/schema.ts`; generated migrations live in `drizzle/` and must be applied with `bun run db:migrate` before starting a new application version. The Docker image's `CMD` does this on every container start and refuses to boot the bot if a migration fails. Tables are `global_admins`, `appointed_managers`, `channel_bans`, `join_messages`, `channel_posting_gates`, `channel_posting_gate_acceptances`, `embed_blocks`, `anchor_polls`, `anchor_poll_choices`, `anchor_poll_votes`, `anchor_nps_responses`, `channel_api_keys`, `channel_deletion_dms`, `channel_audit_logs`, and `channel_thread_broadcast_blocks`.

All exported database functions are asynchronous and must be awaited. Multi-row anchor creation and vote toggling use transactions and advisory locks so overlapping bot instances remain consistent during rolling deploys. Keep schema changes additive and safe for old and new application versions to run concurrently. Generate and commit migrations, do not try to manually create or edit drizzle migrations.

**Posting gates** (`lib/postingGate.js`): A channel manager can require either an ephemeral **I agree** button or an exact phrase before members may post. Phrase mode supports optional multiline channel information configured through a modal and shown as a quote before the exact phrase. Join prompts are folded into `joinMessage.js`; missed prompts are retried after deleting an unaccepted message, and the retry includes the full deleted text in plain-text sections split at Slack's 3000-character block limit so they don't have to retype it. Button responses are posted separately rather than replacing that recovery prompt, including when terms change or acceptance races with a configuration update. The recovery prompt is still ephemeral, so users are told to copy their text before leaving the channel. Each configuration gets an immutable generation embedded in button values, and stale buttons refresh to the current terms without accepting them. `lib/listeners/postingGate.js` runs before other message listeners and returns `false` after handling a gated message so rejected content cannot trigger anchors, embed processing, or other downstream behavior. Phrase acknowledgements are stored before Slack deletes them.

**Deletion DMs** (`lib/logger.js`): `notifyDeletion`, `notifyThreadDeletion`, and
`notifyPurgeDeletion` DM the authors of removed messages, so every deletion path (shortcuts, purge,
API) shares one per-channel setting. Global admins set it with `/pro admin dms`: `full` (default,
stored as no row), `nofooter` (drops the "stewards… special rules" line), or `off` (no DM).

**Slack Connect** (`lib/workspace.js`): `isExternalUser` tells whether a user belongs to another
workspace. Prometheus cannot delete or manage members from other workspaces, so `postingGate.js` and
`joinMessage.js` skip them instead of prompting and failing forever. The check compares the user's
team (or enterprise, on Grid) against `auth.test`, memoized per user, and uses the user token because
the bot token has no `users:read` scope. A message event's `user_team` short-circuits the lookup only
when it already matches the home workspace.

**Logging** (`lib/logger.js`): Logs deletions and thread nukes to `LOG_CHANNEL`. Uses `SLACK_BOT_TOKEN` for posting log messages and `HACKCLUB_CDN_KEY` for archiving thread content to the Hack Club CDN.

**Channel audit logs** (`lib/auditLog.js`, `/pro auditlog`): A channel manager points a controlled channel at a log channel (must differ from it, the setter must be a member, and the bot must already be in it — private channels need `/invite @Prometheus`; public ones are joined automatically). Moderation actions in that channel are mirrored there with actor, target, reason and (for deletes) the deleted content: deletes (shortcut and API), destroyed/hidden threads, timeouts/untimeouts, and embed removals/blocks. Bot-initiated actions (timeout enforcement deletes, posting-gate rejections, embed-blacklist removals) are included and marked _Automated_. Pings and unrelated config changes are not logged. Angle brackets are stripped from reasons and content to prevent mention pings. Destroyed threads link the CDN transcript (needs HACKCLUB_CDN_KEY); leaked-key disclosures for a channel's API keys are logged too. Posting is best-effort via the bot token and never blocks the moderation action.

**Thread broadcasts** (`lib/listeners/threadBroadcast.js`, `/pro broadcast block|allow`): A channel manager can stop thread replies from being sent to the channel. The listener removes only the channel copy (`broadcast_delete`), so the reply stays in its thread, and logs it to the audit channel as _Automated_. The Remove from Channel shortcut does the same for a single message.

**Moderation** (`lib/moderation.js`): Wraps Slack's undocumented enterprise moderation APIs (`moderation.thread.hide`, `moderation.locks.create/remove`) using a browser token (`xoxc-`) and session cookie. Optional — when credentials are not configured, the destroy thread shortcut falls back to full delete only.

**Rate limiter** (`lib/ratelimiter.js`): Handles Slack API rate limits with exponential backoff. Used by `lib/purge.js` for batch message deletion.

**Bulk purge** (`lib/commands/purge.js`): `/pro purge <count> [true|false]` is the Discord-`?purge`-style bulk delete — it grabs the last `<count>` (max 100) top-level messages from `conversations.history` (thread replies aren't returned by that endpoint, so they're excluded from the count automatically) and confirms via a modal before deleting anything. The trailing `true`/`false` argument controls thread replies: `false` (default) deletes only the matched top-level messages, same batch-delete path (`RateLimiter.deleteBatch`) as before, logged via dedicated `logPurge`/`notifyPurgeDeletion`/`publicLogPurge` exports (parallel to `logThread`/`notifyThreadDeletion`/`publicLogThread` but worded for a purge instead of a single thread). `true` instead routes any matched message that has replies through `purge()` from `lib/purge.js` — the same full thread-destroy path as the Destroy Thread shortcut, with its own retry loop and logging — so parent and replies are removed together instead of leaving an orphaned thread behind. Because deletion only ever considers messages `conversations.history` can currently see, running `true` again later does not retroactively clean up threads whose parent was already removed by an earlier `false` run — that orphaned parent ts is no longer a message history can return.

The confirmation modal also takes two independent ways to protect messages, both parsed by `parseTimestampToken` from either a raw Slack ts or a permalink's `p<16 digits>` suffix: a "keep these messages" list (individually excluded messages never count toward `<count>` — history keeps paging back to make up the difference), and a "keep everything between two messages" range (exactly two links define an inclusive span; any other count of links is treated as a mistake and aborts the purge with nothing deleted, rather than guessing). A checkbox controls whether the kept range counts toward `<count>`: off (default) behaves like the individual exclusions and digs further back; on treats `<count>` as a fixed window so protected messages reduce how many actually get deleted. History and reply scans use the user token. With thread deletion enabled, all reply pages are checked before selecting a thread; if any reply is excluded or inside the kept range, the whole thread is skipped without consuming the count.

**Web dashboard and API** (`lib/web/`): A Hono app served by `lib/web/server.js`, mounted by
`index.js` alongside the bot and also runnable on its own with `bun run start:web`. Sign-in is
Slack OAuth through Better Auth (`auth.js`), restricted to the workspace the bot is installed in.
The deployment runs behind Cloudflare, so Better Auth resolves client IPs from `cf-connecting-ip`
first, falling back to `x-forwarded-for`/`x-real-ip`; when none are present (local dev, direct
connections), `server.js` fills the header from the socket address.

- `app.js` — routing, security headers, and same-origin checks on every session mutation
- `api.js` — the public, bearer-authenticated `/api/v1` router
- `apiKeys.js` — key minting, hashing, and revocation
- `permissions.js` — maps a Slack user to the channels they can configure
- `sections.js` — the single source of truth for dashboard navigation
- `views.jsx` — hono/jsx server-rendered pages; `dashboard.css` is the only asset

The dashboard is deliberately scoped to API keys right now. The rest of the first pass is parked,
not deleted: nav entries live in `PARKED` in `sections.js`, page components in `views.parked.jsx`,
and their mutation helpers in `channelSettings.js`. Bringing a section back means moving its `PARKED`
entry into `NAV`, adding it to the `pages` map in `views.jsx`, and re-registering its POST routes in
`app.js`. Nothing imports `views.parked.jsx` or `channelSettings.js` in the meantime.

There is no JavaScript on the dashboard — the CSP forbids it — so every interaction is a plain form
POST. Key creation renders its response directly instead of redirecting, because the plaintext key
exists only for that one response.

**API keys** (`lib/web/api.js`): `POST /api/v1/messages/delete` deletes messages programmatically.
Keys are scoped to one channel and one owner, stored only as a SHA-256 hash, and re-checked against
`canManage` on every request, so demoting an owner disables their keys without an explicit
revocation. Deletions reuse `logDelete`/`publicLogDelete` and are attributed to the key's owner.
Per-key throughput is capped at 60 requests per minute in memory, and batches at 50 messages.
`POST /api/v1/threads/delete` takes a `thread_ts` and runs `purge()`, the same path as the
`destroy_thread` shortcut.

Two properties are load-bearing. `LOG_CHANNEL` is mandatory for the endpoint: `logDelete` treats an
unset channel as a successful no-op, so without this guard the API would delete messages with no
record at all. And authorization is rechecked per message rather than once per request, so revoking a
key or demoting its owner halts a batch already in flight. Request bodies are counted in bytes as
they stream and capped at 64 KB, because `Content-Length` is absent under chunked encoding. The
`reason` has its angle brackets stripped — it lands in a mrkdwn block, where `<!channel>` would
otherwise fire a real broadcast ping in the audit channel.

A user may hold `MAX_API_KEYS_PER_USER` (5) active keys in total, across every channel, not per
channel. `createChannelApiKey` counts and inserts inside one transaction behind an advisory lock on
the user id, so concurrent creations cannot both pass the check; it returns `null` at the cap and
`createApiKey` turns that into a user-facing error. The per-key rate limit is a loose temporary
guard, not a quota: Slack's tier 3 limit is the real ceiling and key holders already have the same
power via the Slack shortcut.

## Environment Variables

| Variable               | Purpose                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------ |
| `SLACK_BOT_TOKEN`      | Bot token (xoxb) — used for posting messages                                               |
| `SLACK_USER_TOKEN`     | User token (xoxp) — workspace admin, used for deletion and admin APIs                      |
| `SLACK_APP_TOKEN`      | App-level token (xapp) with `connections:write` for Socket Mode                            |
| `SLACK_SIGNING_SECRET` | Request signing secret                                                                     |
| `DATABASE_URL`         | PostgreSQL connection URL (required)                                                       |
| `DATABASE_POOL_SIZE`   | Maximum PostgreSQL connections per bot instance (optional, defaults to `4`)                |
| `SUPERADMINS`          | Comma-separated Slack user IDs allowed to manage global admins                             |
| `LOG_CHANNEL`          | Channel ID for audit logging with full content (optional)                                  |
| `PUBLIC_LOG_CHANNEL`   | Channel ID for public audit logging — redacted, shows actor/target/channel only (optional) |
| `HACKCLUB_CDN_KEY`     | CDN API key for archiving deleted threads (optional)                                       |
| `SLACK_BROWSER_TOKEN`  | Browser token (xoxc) for undocumented moderation APIs (optional)                           |
| `SLACK_COOKIE`         | Session cookie (`d=` value) paired with browser token (optional)                           |
| `SLACK_CLIENT_ID`      | Slack app client ID for dashboard sign-in (optional)                                       |
| `SLACK_CLIENT_SECRET`  | Slack app client secret for dashboard sign-in (optional)                                   |
| `BETTER_AUTH_SECRET`   | Random 32+ character secret for Better Auth sessions (optional)                            |
| `DASHBOARD_BASE_URL`   | Public HTTPS origin the dashboard and API are served from (optional)                       |
| `PORT`                 | Port the web server listens on (optional, defaults to `3000`)                              |

## Adding a New Command

Create `lib/commands/<name>.js` exporting:

```js
export default {
  name: 'yourcommand',
  async execute({ command, args, respond, client, logger }) { ... }
};
```

It will be auto-discovered and available as `/pro yourcommand`.

## Adding a New Shortcut

Create `lib/shortcuts/<name>.js` exporting:

```js
export default {
  callbackId: 'your_callback',
  viewCallbackId: 'your_view', // optional, for modal submissions
  async execute(args) { ... },
  async handleView(args) { ... }, // optional
};
```

Register the `callback_id` in `slack.manifest.yaml` under `features.shortcuts`.
