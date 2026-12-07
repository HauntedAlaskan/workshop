# Haunted Forum

A MyBB-style community forum running on Cloudflare, built with:

- **Runtime:** Next.js (App Router) on Workers via `@opennextjs/cloudflare`.
- **Data:** D1 (Drizzle ORM and SQL migrations).
- **Files and caching:** R2 for uploads, and KV for rate limits and cached settings.
- **Live features:** Durable Objects with WebSockets for the shoutbox and live notifications.
- **Bot and email:** Turnstile for bot protection, and the Cloudflare Email Service REST API for mail.

## Features

- **Accounts**
  - Registration with email verification.
  - PBKDF2-SHA256 password hashing at 100,000 iterations, the maximum the Workers runtime allows.
  - Password reset.
  - TOTP two-factor authentication with backup codes.
  - Email and password change, and account deletion.
  - Sessions stored in D1, plus per-IP and per-account rate limits in KV.
  - Turnstile on register, login, password reset and new thread.
- **Forums**
  - Categories, forums and nested subforums.
  - Per-group, per-forum permissions that subforums inherit.
  - Thread prefixes.
  - Sticky, locked and global-announcement threads.
  - Read/unread tracking, plus "new posts" and "unread" views.
- **Posting**
  - BBCode editor with a toolbar, live preview and `[hide]` (content shown only to members who replied).
  - Quote and multi-quote.
  - Edit history, soft delete and restore.
  - Attachments stored in R2, reactions and pagination.
  - Full-text search with SQLite FTS5.
- **Community**
  - Profiles with avatar, banner, bio and signature.
  - Groups with secondary groups, and post-count ranks.
  - Reputation, credits and credit transfers.
  - Awards.
  - Paid group upgrades through a payment-provider interface. Credits work now; the external card/PayPal provider is a disabled stub (see below).
  - Member list and "who's online".
- **Messaging**
  - Private conversations with several recipients, read receipts and a block list.
  - Notifications delivered live over WebSocket, with optional email.
  - Thread following with daily or weekly email digests.
  - Live shoutbox.
- **Moderation (Mod CP)**
  - Report queue and approval queue for new members' posts.
  - Thread tools: lock, sticky, move, merge, split, prefix and rename.
  - Delete, restore and purge.
  - Warnings with automatic mute or ban levels, mutes and bans.
  - IP lookup and moderation log.
  - **Report CSAM** button that escalates apparent child sexual abuse material for an NCMEC CyberTipline report (see [Child safety reporting](#child-safety-reporting-ncmec)).
- **Administration (Admin CP)**
  - Dashboard.
  - Forum structure and the permission matrix, prefixes.
  - Members, groups (with badges and animated name and title effects such as fire, rainbow, gold and ghost), ranks, awards, upgrades.
  - Warning levels, word filters.
  - Every site setting, including the announcement banner.
  - Email templates with test sends.
  - Full audit log with IP addresses.
- **Security**
  - zod validation on every input.
  - Signed CSRF tokens on every Server Action, plus an `Origin` check in the Worker.
  - Nonce-based CSP and security headers (HSTS, frame denial, no sniffing).
  - Secure `__Host-` cookies on HTTPS.
  - Uploaded files are checked by content type and served with `nosniff` and download disposition.
- **Accessibility**
  - Semantic landmarks, labelled controls and keyboard-friendly menus.
  - Visible focus, and form errors linked to their fields.
  - Dark theme by default, with a light theme toggle.

The seed creates these groups: Administrators, Moderators, Members, Banned, Awaiting verification, Guests and VIP. Guests holds the permissions for logged-out visitors. VIP is the group sold by the sample upgrade.

## Requirements

- Node.js 22.18 or newer. The seed and E2E scripts run TypeScript directly.
- A Cloudflare account on the **Workers Paid** plan. Password hashing (PBKDF2, 100k iterations) needs more CPU time than the free plan's 10 ms limit. The paid plan is also required for Email Service and gives Durable Objects headroom.
- A domain on Cloudflare with **Email Service** sending enabled. Without it, email is only available in development.

## Local development

Install dependencies and create your local secrets file:

```bash
npm install
```

```bash
cp .dev.vars.example .dev.vars
```

In `.dev.vars`, set `SESSION_SECRET` (for example from `openssl rand -base64 48`) and the `ADMIN_*` values. Leave the email and Turnstile values empty while developing:

- Turnstile checks are skipped in development.
- Emails appear at http://localhost:8787/dev/mail.

Then create the local database and start the Worker:

```bash
npm run db:migrate:local
```

```bash
npm run seed:local
```

```bash
npm run preview
```

`npm run preview` builds the Worker and runs it with `wrangler dev` at http://localhost:8787. It runs the real Workers runtime, with local D1, KV, R2 and Durable Objects.

`npm run dev` (plain `next dev`) also works for UI work. Bindings come from wrangler's platform proxy (`initOpenNextCloudflareForDev` in `next.config.ts`). WebSockets and cron need `npm run preview`.

### Tests

- Unit and integration tests use in-memory D1, KV and R2 fakes:
  ```bash
  npm test
  ```
- Type checking:
  ```bash
  npm run typecheck
  ```
- End-to-end tests:
  ```bash
  npm run e2e
  ```
  The E2E covers registering, verifying the email, posting a thread, a second member replying, and a private message with a reply. It starts its own isolated server on port 8788 with fresh state in `.wrangler/e2e`, and builds the Worker first if `.open-next/` is missing. It uses Playwright's Chromium. If you have not installed it, run `npx playwright install chromium` once.

## Deploying

Log in to Cloudflare:

```bash
npx wrangler login
```

1. **Create the resources.** Paste the printed ids into `wrangler.jsonc`: `database_id` for D1 and `id` for KV.
   ```bash
   npx wrangler d1 create emberboard
   ```
   ```bash
   npx wrangler kv namespace create KV
   ```
   ```bash
   npx wrangler r2 bucket create emberboard-uploads
   ```
   The Durable Objects (`ShoutboxRoom`, `NotificationHub`) and the cron triggers (hourly maintenance, plus the daily digest at 07:00 UTC) are created automatically on deploy.

2. **Apply the database migrations** (`0000_init`, `0001_search_fts`, `0002_pm_email`):
   ```bash
   npm run db:migrate:remote
   ```

3. **Set the secrets.** Each command prompts for the value. See [Secrets and variables](#secrets-and-variables).
   ```bash
   npx wrangler secret put SESSION_SECRET
   ```
   ```bash
   npx wrangler secret put SITE_URL
   ```
   ```bash
   npx wrangler secret put CLOUDFLARE_ACCOUNT_ID
   ```
   ```bash
   npx wrangler secret put EMAIL_API_TOKEN
   ```
   ```bash
   npx wrangler secret put EMAIL_FROM
   ```
   ```bash
   npx wrangler secret put EMAIL_FROM_NAME
   ```
   ```bash
   npx wrangler secret put TURNSTILE_SITE_KEY
   ```
   ```bash
   npx wrangler secret put TURNSTILE_SECRET_KEY
   ```
   `wrangler secret put` needs the Worker to exist. On the very first deploy, run step 5 once, then set the secrets.

4. **Seed the database** with groups, forums, ranks, awards and the first admin. The script hashes the password locally and sends only the hash to D1.
   ```bash
   ADMIN_USERNAME=admin ADMIN_EMAIL=you@example.com ADMIN_PASSWORD='a-long-password' npm run seed:remote
   ```

5. **Build and deploy:**
   ```bash
   npm run deploy
   ```

   The Cloudflare resources keep the internal name `emberboard` (Worker, database and bucket). Visitors never see it; the board name shown on the site is set in **Admin CP > Settings**.

6. **Add a custom domain** in the dashboard (Workers & Pages > emberboard > Settings > Domains & Routes) so that it matches `SITE_URL`. Then log in as the admin and go to **Admin CP > Dashboard**: the configuration checks show anything still missing.

### Email domain

In the Cloudflare dashboard, go to **Email > Email Sending** and onboard the domain you will send from. Cloudflare adds the SPF/DKIM records. Then create an API token with the **Email Sending: Edit** permission for the account.

The forum sends mail with:

```
POST https://api.cloudflare.com/client/v4/accounts/{CLOUDFLARE_ACCOUNT_ID}/email/sending/send
Authorization: Bearer {EMAIL_API_TOKEN}
```

The sender is `EMAIL_FROM`.

## Secrets and variables

Each value is read from the Worker's environment. Set it with `wrangler secret put` in production, or in `.dev.vars` locally.

| Name | Required | Purpose |
| --- | --- | --- |
| `SESSION_SECRET` | yes | 32+ random characters. HMAC key for session ids and CSRF tokens. Rotating it signs everyone out. |
| `SITE_URL` | yes | Public origin, e.g. `https://forum.example.com` (no trailing slash). Used for links in emails and the same-origin check. `https://` enables Secure/`__Host-` cookies and HSTS. |
| `CLOUDFLARE_ACCOUNT_ID` | for email | Account whose Email Service sends mail. |
| `EMAIL_API_TOKEN` | for email | API token with Email Sending: Edit, sent as a Bearer token. |
| `EMAIL_FROM` | for email | Sender address on an onboarded domain. |
| `EMAIL_FROM_NAME` | no | Sender display name. |
| `TURNSTILE_SITE_KEY` | yes in production | Public Turnstile widget key. |
| `TURNSTILE_SECRET_KEY` | yes in production | Turnstile server-side verification key. |
| `ENVIRONMENT` | set in `wrangler.jsonc` | `production` when deployed. `development` (in `.dev.vars`) turns on the dev mailbox and skips Turnstile when no secret is set. |
| `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | seed only | Read by `scripts/seed.ts` on your machine to create the first admin. They are never deployed. |

Bindings, configured in `wrangler.jsonc`:

| Binding | Type | Holds |
| --- | --- | --- |
| `DB` | D1 | All forum data |
| `KV` | KV | Rate limits and cached settings |
| `UPLOADS` | R2 | Avatars, banners, badges, award images and attachments |
| `SHOUTBOX`, `NOTIFY` | Durable Objects | Shoutbox room and per-user live notifications |
| `ASSETS`, `WORKER_SELF_REFERENCE` | Assets and service | Used by OpenNext |

Two things fail closed in production when their secrets are missing:

- **Turnstile:** without the secret, protected forms are rejected.
- **Email:** without the email secrets, registration cannot send verification mail.

## Child safety reporting (NCMEC)

In the US, a service that learns of apparent child sexual abuse material (CSAM) must report it to the NCMEC CyberTipline and preserve it for one year after the report (18 U.S.C. § 2258A). The forum handles everything except the report itself.

**Moderators.** Every post shows a **Report CSAM** button in its moderator tools, and so does each reported post in the Mod CP report queue. It opens a confirmation page that shows no content. Escalating:

- Sets the post to `held` status, or the whole thread if it's the opening post. Held content is hidden from everyone, staff included, and every moderation tool skips it.
- Moves its uploaded files to the private `preserved/ncmec/` prefix in R2, which `/files` never serves, and records each file's SHA-256.
- Saves a snapshot of the post, the account (username, email, registration IP), the account's last 200 IP events and any links in the post.
- Bans and logs out the poster unless the moderator unticks that box. The ban reason doesn't mention the report. Moderators can't ban other staff, so in that case the post is still held and an admin decides.
- Closes any open reports on the post, then emails and notifies every admin.

**Admins.** Cases are under **Admin CP > Child safety (NCMEC)**. Each case page is laid out to match the CyberTipline form: incident, reported person, files and a summary to paste into the report. To file:

1. File the report at <https://report.cybertip.org/>. Download the preserved files from the case page if the form asks for them. Downloads work only while the case is open, and each one is written to the audit log.
2. Enter the CyberTip report number on the case. This starts the 365-day preservation period.
3. Once the period ends, **Destroy material** deletes the files and the post. The case record, with the report number, is kept.

If a post was escalated by mistake, **Decline case** turns it back into an ordinary soft-deleted post with its files restored. Any ban stays until someone lifts it.

Only admins see cases. Every action is in the audit log under `ncmec.*`, and these entries are kept out of the moderators' mod log.

**Automated reporting.** Reports can also be submitted through NCMEC's CyberTipline Reporting API, but only by providers NCMEC has registered. To register, contact NCMEC's ESP team (see <https://www.missingkids.org/gethelpnow/cybertipline>). Once you have API credentials, ask for the case flow to submit automatically. Until then, reports are filed through the web form as described above.

## Payments

Upgrades are bought with forum credits through `creditsProvider`.

`externalProvider` in `src/server/services/upgrades.ts` is a **disabled stub** that implements the `PaymentProvider` interface. To accept real payments:

1. Implement `startCheckout` to create a checkout session with your provider. Use a new secret for its API key.
2. Add a webhook route that verifies the provider's signature and calls `grantUpgrade(ctx, userId, upgrade, "external", ref, false)`.
3. Return `true` from `enabled()` once the provider's secrets are set.

## Project layout

```
worker.ts                 Worker entry: headers/CSP, origin check, WebSocket routing, cron
src/app/                  Pages and Server Actions (admin/, mod/, messages/, settings/, ...)
src/server/               Context, sessions, CSRF, email, settings, Durable Objects
src/server/services/      Business logic (one module per area), unit-tested
src/lib/                  BBCode, crypto, permissions, validation
src/db/                   Drizzle schema and seed data
drizzle/migrations/       SQL migrations (D1)
tests/unit/               Vitest suites
tests/e2e/                Playwright suite and its isolated server
```

Migrations are plain SQL. After changing `src/db/schema.ts`, run `npm run db:generate` (or write the SQL by hand for FTS/trigger changes), then apply it locally and remotely.
