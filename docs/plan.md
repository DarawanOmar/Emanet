# Emanet Backup — implementation plan

A personal backup manager for my own Linux servers, based on
`BackupBridge_Project_Proposal.docx`. One owner account, several servers,
backups to Backblaze B2 (any S3-compatible storage), verified, retained and
restorable from one dashboard.

## Decisions

| Topic | Choice |
| --- | --- |
| App | Next.js 16 full-stack (App Router, Cache Components, Server Actions) in this folder |
| Database | MySQL 8 via Prisma 7 (`@prisma/adapter-mariadb`). Laragon locally |
| Queue | No Redis: a `Job` table in MySQL is the queue; agents claim jobs from it |
| Background work | `worker/worker.ts`, a second process (tsx in dev, PM2 or Docker in production) |
| Agent | Node.js / TypeScript in `agent/`, bundled with esbuild into one `agent.js` |
| Agent ↔ app | Agent polls over HTTPS: `/api/agent/v1/*`, bearer token per server |
| Storage | `@aws-sdk/client-s3` in the app only. The agent never sees storage keys: it uploads with presigned multipart URLs |
| Local services | Docker Compose: SeaweedFS (local S3; MinIO's images are no longer published) and Mailpit (catches email). MySQL stays on Laragon |
| UI | Outfit + Noto Kufi Arabic, OKLCH palettes, light/dark looks, rail + tab bar, sheets (vaul) |
| Languages | English, Kurdish (Sorani), Arabic, with RTL — `/en`, `/ckb`, `/ar` |
| Later move to NestJS | All logic in `lib/server/*` (plain TS, no Next imports). Route handlers and actions stay thin. The agent API keeps its paths, so agents don't change |

## Architecture

```
Browser ── Next.js (pages + Server Actions) ──┐
                                              ├── MySQL (Prisma)
Agent on each server ── /api/agent/v1/* ──────┤
                                              │
Worker process (scheduler, timeouts, ─────────┘
retention, offline alerts, email)

Agent ── presigned PUT/GET ──> B2 / S3 bucket   (backup data never passes through the app)
Agent ── upload session ─────> Google Drive     (restores and downloads come back through the app)
```

### Agent protocol (`/api/agent/v1`, `Authorization: Bearer <agent token>`)

| Call | Purpose |
| --- | --- |
| `POST /enroll` | One-time enrollment token → server's agent token |
| `POST /heartbeat` | Last seen, hostname, OS, agent version, free disk |
| `POST /jobs/claim` | Next queued job for this server, with everything needed to run it |
| `POST /jobs/:id/events` | Stage, progress and log lines; reply says if the job was cancelled |
| `POST /jobs/:id/upload` | Size, SHA-256 and per-part MD5s → presigned multipart part URLs |
| `POST /jobs/:id/complete` | Part ETags → app completes the upload and verifies it |
| `POST /jobs/:id/fail` | Error and stage; `retryable: false` for problems a retry can't fix; `canceled` after a cancel; `safetyCopy` for a restore |
| `POST /jobs/:id/download` | Restore: a fresh presigned GET for the backup file (the first comes with the claim) |
| `POST /jobs/:id/restored` | Restore done: target, counts, details, safety copy |
| `GET /install.sh` | The install script behind the server page's command (public, no secrets) |
| `GET /agent.js` | The bundled agent (public, no secrets) |

Types and constants of this contract live in `lib/agent-protocol.ts`, which
the agent bundles too. Errors are `{ error, message }` with a 4xx/5xx status;
the agent retries network errors and 5xx, and exits with code 78 on 401
(revoked), which the systemd unit doesn't restart.

### Backup lifecycle

1. **Prepare** — agent checks the source, temp space and tools (`mysqldump`, `tar`).
2. **Create** — `mysqldump --single-transaction` (one database per policy, so it restores under any name) or `tar` of a directory with excludes.
3. **Protect** — gzip, then optional encryption in the RBB1 format: header `RBB1 | log2 N | r | p | salt(16) | nonce prefix(7)`, then 1 MiB segments, each AES-256-GCM with its own 16-byte tag. Key: scrypt(passphrase, salt, N=2^15, r=8, p=1). Segment nonce = prefix | counter (uint32) | last-segment flag, so a truncated or reordered file fails to open, and every segment is checked before its bytes are used (no 64 GiB GCM limit per file). Written to a temp file while the SHA-256 is computed; per-part MD5s are a second pass over the file, once its size (and so the part size: 16 MiB, larger above ~140 GiB) is known.
4. **Transfer** — multipart upload with presigned URLs; each part carries `Content-MD5`, so the provider rejects corrupted parts. Each part is retried for up to an hour without progress (15 min if nothing was ever sent); a refusal from storage gets 5 tries. The agent stops before a disk it writes to has less than 512 MB free.
5. **Verify** — the app completes the upload, then `HeadObject` must match size (and multipart ETag where the provider uses MD5 ETags). Only then is the job `SUCCEEDED` and the artifact `VERIFIED`.
6. **Retain** — per policy: keep N days, keep last N, or keep latest only. Preview first; automatic cleanup is off until switched on. The latest verified backup is never deleted. Deletes use the stored `VersionId`, so versioned buckets really free the data. Cloudflare R2 has no versioning (it returns a version id on upload but answers 501 to any request naming one), so for R2 none is kept or sent (`keepsVersions`, `clientFor` in `lib/server/storage.ts`).
7. **Restore** — agent downloads with a presigned GET, checks SHA-256, decrypts, then restores into a **new** database / directory by default. Overwrite requires confirmation and first saves a safety copy (DB dump or renamed directory).

The encryption passphrase is shown once and must be kept in a password manager: `node agent.js decrypt` can open any backup offline with it, even if this app is gone.

### Data model (Prisma, MySQL)

`User`, `Server`, `EnrollmentToken`, `AgentCredential`, `StorageConnection`
(secret key encrypted with `APP_ENCRYPTION_KEY`), `BackupPolicy` (source,
schedule as cron + timezone, compression, encryption, retention, paused,
`nextRunAt`), `Job` (kind `BACKUP`/`RESTORE`, status, stage, progress,
attempt, heartbeat), `JobEvent` (log lines), `Artifact` (object key, size,
SHA-256, version id, status, last storage check), `Notification` (the email
outbox), `AuditEvent`, `Setting`.

### Screens

| Wide-screen rail | Phone tab bar | Contents |
| --- | --- | --- |
| Overview | Overview | Health, alerts, running jobs with progress, next runs, 14-day chart, recent activity |
| Servers | Servers | Status, install command, enrollment, revoke; detail page per server |
| Backups | Backups | Policies: source, schedule, destination, encryption, retention; run now, pause; retention preview |
| History | History | Jobs with filters; detail: stage timeline, log, artifact, verification |
| Restore | More → | Restore points by policy; restore to new target or overwrite; download |
| Storage | More → | S3/B2 connections, test connection, usage |
| Settings | More → | Appearance, language, account and password, timezone, notifications, audit log |

## Phases

Status: all phases (0–5) done (2026-12-09). Deploying: [README](../README.md#deploy).

- **Phase 0 — Foundation**: dependencies, Docker Compose (MinIO, Mailpit), env, Prisma schema and first migration, design system, i18n (en/ckb/ar), first-run setup + login, app shell (rail + tab bar), empty states on every screen.
- **Phase 1 — Configuration**: storage connections (encrypted keys, test), servers (enrollment token, install command, revoke), backup policies (forms, schedule preview, validation), settings, audit log.
- **Phase 2 — Agent and jobs**: agent API routes, agent package (enroll, heartbeat, claim, MySQL + directory backup, encrypt, multipart upload), worker (scheduler, stuck-job timeouts, retries, overlap prevention), run now, history pages, live progress. Also done early: upload verification (size + multipart ETag), the install script with its systemd unit, and `agent.js decrypt`.
- **Phase 3 — Safety**: verification, retention preview + apply + auto-clean, email notifications (failure, success, agent offline, storage error), overview dashboard with real data. Also done: daily storage re-checks of every backup, storage tests every 6 h, the email outbox, and a "worker isn't running" alert.
- **Phase 4 — Restore**: restore center, database and directory restore, safety copies, download, `decrypt` command, restore tests. Done, with restores onto any server with an agent (a new machine when the old one is gone), automatic undo on failure or cancel, and a "test only" mode. Agent 0.3.0.
- **Phase 5 — Production**: PM2 ecosystem (web + worker), Nginx + HTTPS notes, agent install script + systemd unit, agent self-update, TOTP two-factor sign-in. Done, with password change, a bundled worker (no tsx in production), `/api/health`, and `pnpm reset-2fa`. Agent 0.4.0.

## Runs: rules the code follows (Phase 2)

- **One run per policy at a time.** Queueing locks the policy row; a scheduled slot that comes while a run is still going is skipped and noted in that run's log.
- **Missed schedules run once.** If the app was down, the worker queues one run when it's back, then moves `nextRunAt` on from now.
- **Retries.** Scheduled runs get 3 attempts (after 5 min, then 15 min), each its own row in History. Runs started by hand, cancelled runs, and failures marked not retryable (missing folder, access denied, missing tool) aren't retried.
- **Stuck runs.** The agent reports at least every 20 s; a run silent for 75 min is failed (and retried), or after 3 min if it was cancelled: agents wait out a network outage of up to an hour without losing the backup they made (agent 0.5.1). A queued run whose agent stays offline 2 h past its start time fails without retry. An agent that restarts fails whatever it had running before taking new work.
- **Cancel.** A waiting run is cancelled at once; a running one stops at the agent's next report (within ~2 s), its child process is killed, the multipart upload aborted and temp files removed.
- **MySQL privileges.** `SELECT, SHOW VIEW, TRIGGER, EVENT, LOCK TABLES` on the database, plus `SHOW_ROUTINE` (MySQL 8) — without it mysqldump leaves stored procedures out *silently*. The password reaches mysqldump through a root-only option file, never the command line.
- **Tested end to end** (2026-12-09) with the agent in a Debian 12 container (MariaDB 10.11 mysqldump, GNU tar 1.34) against Laragon's MySQL 8 and SeaweedFS: encrypted dump restored into a new database with identical data, folder excludes, 3-part and 28-part uploads, cancel during create and upload, agent killed mid-run, stale-run timeout, retry chain, non-retryable failure, revoke.

- **All databases in one policy** (from 0.6.0, agent 0.9.0; `lib/server/batches.ts`, `agent/src/list.ts`). `allDatabases` replaces `dbName`, with names or `*` patterns to leave out. Each time, a `LIST` run asks the agent which databases there are and queues an ordinary `BACKUP` run for each (`parentId`, `database`), so uploads, retries, copies and restores work per database. The list run stands for them on screens, in counts and in alerts (`batchStatus`, one alert when the last has ended). Other runs of the server go ahead of the waiting ones. The keep rule, size check and its hold, test restores and extra copies all work per database (`Artifact.database`, `PolicyDatabase`).
- **A database that disappears** is alerted on once, and the keep rule leaves its backups alone until the owner deletes them on the policy's page or it comes back. No database at all is a failed run. MySQL hides databases an account can't read: the run's log warns when it has no `SELECT` on `*.*`.
- **No output is no backup** (agent 0.9.0). Up to agent 0.8.0, with encryption on, a dump that ended while the key was still being derived was lost, and an empty backup (66 bytes) was uploaded and verified. The key now comes first, and a dump that writes nothing fails the run.
- **Tested** (2026-12-24) on Windows with the production build, worker and agent, MySQL 8.0 and PostgreSQL 16.4, and a stand-in for S3: names with spaces, quotes, `=` and a leading dash, test restores, a restore into a new database, replacing one, one that disappeared and new ones. Then in Docker, on Linux in the `C` locale: MySQL 8.4, MariaDB 11.4 and PostgreSQL 16 with Kurdish database and table names (until agent 0.9.0 the MariaDB client failed restores of such tables), and **Delete expired** and auto-clean against a versioned SeaweedFS bucket and a second one: only the expired versions went, no delete markers stayed, and the kept backups restored. Not with real cloud storage. On Windows, mysqldump can't be given a Kurdish database name. The MariaDB client of Debian 13 refuses the self-signed certificate of a MySQL on another machine; on the same machine it doesn't check.

## Safety: rules the code follows (Phase 3)

- **Retention** (`lib/server/retention.ts`). Rules count verified backups only: keep N days, keep the last N, keep the latest, or (from 0.5.0, and preselected for new policies) `TIERED`: the newest backup of each of the last 7 days, 4 weeks from Monday and 12 months that have one, in the policy's time zone. Periods without a backup aren't counted, and one backup can count for all three. The rule itself is in `lib/retention.ts`, without the database, so the form's live preview and the deletes use the same code. The newest verified backup is never deleted, whatever the rule, and neither is one an active restore is reading. The policy page lists every restore point with what the rule lets go (the preview) and a "Delete expired" button. With auto-clean on, the worker deletes them every 10 minutes. Deletes name the stored `VersionId`, and the first refusal stops the clean-up, keeps the rest and sends a storage alert. A 404 counts as already deleted.
- **Backups stay checked** (`lib/server/verify.ts`). Each verified backup is looked up in storage (`HeadObject` with its version) once a day, a few per worker tick, oldest check first. Gone, or a different size, and it becomes `MISSING`: never offered for restore, logged on its run, and alerted on. "Check storage" on the policy page does all of a policy's backups now, and a `MISSING` one found again is a restore point again. A connection error isn't "missing": the storage is marked failing and its backups wait.
- **Storage tests.** Every storage a policy uses is tested (write, read, delete) every 6 h, and every 30 min while it's failing, so recovery shows up on its own. An alert goes out when it stops working, not on every failed test.
- **Email alerts** (`lib/server/notifications.ts`, `emails.ts`). Events add a row to the `Notification` outbox and the worker sends it in the same tick, so a slow or broken mail server never holds up an agent. Refused sends are retried after 1, 5, 15 and 60 min, then dropped; nothing older than a day is sent. Settings → Email alerts holds the recipients (owner's address by default), one switch per kind and the email language. Everything but successes is on by default. A failed backup is emailed only once no retry is coming. An agent is reported offline after 10 min without a check-in, once, plus a "back online" email. Storage alerts with the same key are sent at most once per 6 h. In Kurdish and Arabic emails every inserted value is wrapped in Unicode isolates, so sizes and names keep their order.
- **Overview.** It shows "all healthy" or a list of what needs a look, most serious first: the worker isn't running (no tick for 2 min, shown while any policy is active), storage failing, agents offline, a policy whose last run failed (unless a retry is under way), backups missing from storage, and an overdue policy: two of its scheduled runs, plus an hour, without a new verified backup (`lib/server/overdue.ts`). The last one is emailed too, once until the next backup. Below that: next runs, a 14-day chart of verified vs failed runs (status colours checked for colour-blind separation in both modes), and recent runs.
- **Alerts in Slack and Telegram** (`lib/server/chat.ts`). They get the same alerts as email, under the same switches and language. Slack is an incoming webhook, Telegram the owner's own bot; both secrets are sealed in the `chats` setting and saved only once a first message has arrived. A bot can be written to by anyone, so the owner picks the chat from those that wrote to it. `Notification.delivered` lists where an alert has arrived, so a retry goes only to the ones that refused it. Tests use `tests/fake-chat.ts` (`CHAT_TEST_URL`).
- **Early warnings.** *Unusual size* (`lib/server/size-check.ts`): a finished backup is compared with the median of up to 7 before it (at least 3) from the same source; under half or over three times that is logged on the run and alerted on, once until the size changes again. Deleted backups count, so it works with "keep the latest". A far smaller one also puts the policy on hold (`cleanHoldAt`): neither auto-clean nor "Delete expired" deletes anything of it until the owner confirms the backup on the policy page, whether or not the alert is switched on. Auto-clean leaves out backups verified in the last minute, so it can't get ahead of this check. *Low disk* (`lib/server/disk.ts`): agents from 0.8.0 on report the size of the disk their work folder is on; under a tenth free (between 1 and 10 GiB; 2 GiB for older agents) is alerted on once, until half as much again is free. Other disks aren't watched, and nor is a server while a job runs, since the backup's own file is there then.
- **Weekly summary** (`lib/server/weekly.ts`): Mondays at 08:00 in the app's time zone, for the 7 days before. The attempts of one scheduled run count once. One missed while the worker was down goes out when it is back; none goes out right after an install or update.
- **The worker is watched** (`lib/server/worker-watch.ts`). It sends all alerts, so the web app looks after it: 5 min without a tick while a policy is active, and the web app sends that alert (and the rest of the outbox) itself, once, plus one when the worker is back. A server that is down altogether takes an outside monitor on `/api/health`.
- **History is kept a year** (`lib/server/history.ts`): runs, logs and audit entries. Runs of backups still in storage stay, and so do `policy.update` entries, which old backups are judged by.
- **Migrations are written on Windows**, where MySQL lower-cases table names: check each new `migration.sql` for lower-cased table names (`` ALTER TABLE `artifact` ``) and restore their case (`Artifact`), or the migration fails on a Linux server. Prisma 7's `migrate dev` also doesn't regenerate the client: run `prisma generate` after it.
- **Tested end to end** (2026-12-09) against Laragon MySQL, SeaweedFS and Mailpit, with a stand-in agent driving the real agent API: success and failure emails (failure only once final), offline then back-online, a backup removed from the bucket behind the app's back (→ `MISSING` + alert), a storage with a wrong key (→ failing + one alert, then recovered by the 30-minute retest), a delete refused by storage (backup kept + alert), "Delete expired" and "Check storage" in the browser, auto-clean through the worker, test email, emails in Sorani, and RTL, dark and phone layouts.

## More than one storage: rules the code follows (0.3)

- **One backup, a copy per storage.** A policy has its main storage and up to four extra ones (`PolicyStorage`, `MAX_STORAGES` in `lib/storages.ts`). The file is made once and uploaded to one storage after the other, those that are failing last; each copy is its own `Artifact` (same `jobId` and `createdAt`), uploaded, checked, verified daily and deleted on its own. Backups are counted per run, not per file.
- **Every storage must be another place**: not the same bucket at the same endpoint, or the same Drive folder.
- **One storage failing doesn't fail the backup.** If one copy is verified the run succeeds, with a warning in its log naming the storages without one, also when the agent stops or the owner cancels after that. No copy at all is a failed run, and is retried as before.
- **A missing copy is made from a good one** (`lib/server/copies.ts`, runs of kind `COPY`, one storage each): the agent downloads the newest backup, checks its SHA-256 and uploads it as it is, still encrypted. That covers a failed upload, a copy that arrived damaged, was never confirmed or is gone from storage, and a storage just added to the policy. The worker queues it when the server is online and idle and both storages work: up to three attempts per storage, 15 minutes and 2 hours apart, then one alert (`COPY_FAILED`, under the storage switch); a storage that waits or has used up its attempts doesn't hold up the others. Only the newest backup is copied. A cancelled copy isn't tried again. The overview warns after 6 hours without a copy.
- **Keep rule.** It counts backups, and an expired one goes from every storage. The newest verified copy in each storage the policy uses always stays, so a storage that misses the latest backup isn't emptied. A storage that refuses a delete doesn't stop the clean-up of the others.
- **Restores and test restores** take a copy whose storage works; the restore page links to the others.
- **Agents before 0.7.0** upload to one storage only. The run's log says so, and the other copies follow once the agent has updated.
- **Tested end to end** (2026-12-23) with the production build and worker, an agent in a Debian 12 container (PostgreSQL 15, MariaDB 10.11) and two SeaweedFS servers: agent 0.6.1 backed up to one storage, updated itself to 0.7.0, and the second copies followed; MySQL, encrypted PostgreSQL and encrypted folder backups to both; automatic test restores of all three (PostgreSQL with a `CREATEDB` account), nothing left behind; second storage stopped during a backup, copied once it was back; first storage stopped, all three restored from the second with identical data. Not with real cloud storages.

## Restore: rules the code follows (Phase 4)

- **Where from, where to.** Any verified backup, onto any server whose agent is 0.3.0 or newer (older agents are refused before queueing, and refuse the job if one slips through). One job per policy at a time: a restore and a backup of the same policy never overlap, and retention never deletes a backup a restore is reading.
- **Three modes.** *As a copy* (default): a new database (`<db>_restored_<date>`) or folder (`<path>-restored-<date>-<time>`) that must not exist or must be empty; nothing existing changes. *Replace the original*: needs the original's name typed again. *Test only*: restores into `emanet_test_<id>` / a temporary folder, counts what came back, removes it: the proof a backup restores.
- **Order of work on the agent.** Prepare (tools, connection, target, free space) → download through the presigned GET (resumes with HTTP Range, renews an expired link) → check the SHA-256 against the one recorded at upload, and the passphrase on the first encrypted segment → only then touch the target. Nothing is changed before the file is known good.
- **Safety copies.** Replacing a database first dumps it (same mysqldump flags as backups, gzip) to `/var/lib/emanet/safety/<db>-before-restore-<stamp>.sql.gz`, then drops and recreates it with its old character set. Replacing a folder renames it to `<path>.emanet-before-restore-<stamp>` and recreates it with the same mode and owner. Safety copies stay until the owner deletes them; the run page shows where. Files a policy leaves out (excludes) end up only in the safety copy, and the form says so.
- **The original is the backup's own.** Each run writes down its source when it starts, and its backup keeps it (`Artifact.source`), so editing a policy never changes what "replace the original" means. A backup from before 0.5.2 can replace its original only if its policy wasn't edited since.
- **Undo.** How to take the change back is written to `/var/lib/emanet/safety/undo-<job>.json` before the change is made (root only; it holds the restore's database login) and removed when the restore ends. On failure or cancel the change is undone (a partial new database or folder is removed; a replaced original is put back from its safety copy), without the cancelled job's signal so the undo itself isn't cut short. A service stop waits for it; after a kill or a reboot the agent's next start does it, before any new work. Once a restore is complete nothing undoes it, even if the app can't be told. The run says whether everything was put back; if not, where the safety copy is.
- **MySQL details.** A restore writes, so the policy's read-only backup account is usually not enough: the form offers another account (its password is sealed on the job and cleared when it ends), and an empty password on a local host signs in through the socket (root on Debian/Ubuntu). `DEFINER=` clauses are removed from CREATE lines only (lines starting with `CREATE` or `/*!`), so views, triggers and routines restore under the restoring account; data lines are never touched, in MySQL's and MariaDB's dump layouts. With binary logging on (MySQL 8 default), creating triggers and routines also needs SUPER or `log_bin_trust_function_creators = ON`; the error says so.
- **Download.** A presigned GET valid 15 minutes, with a file name that says what it is; encrypted files open with `node agent.js decrypt <file> --gunzip` and the passphrase.
- **Automatic test restores** (`lib/server/auto-test.ts`, per policy: off, weekly, monthly). The worker queues a *test only* restore of the newest verified backup when the server is online, has no job, and no backup is due there within the hour (after a day of waiting it goes anyway). It can sign in with its own account (`testDbUser`), because the backup account is usually read-only. Passing sends nothing and sets `lastTestedAt`; failing alerts, shows on the overview, and is tried once more a day later. From agent 0.6.1, a temporary copy that can't be removed fails the test too.
- **A backup that comes due during a restore of its policy** waits for it, and isn't skipped.
- **Emails.** A finished restore always emails (done or failed, not cancelled), whatever the switches; an automatic test only when it fails.
- **Tested end to end** (2026-12-09) with agent 0.3.0 in a Debian 12 container (MariaDB 10.11 client, GNU tar 1.34) against Laragon's MySQL 8 and SeaweedFS: encrypted MySQL backup restored as a copy (all table checksums equal, Kurdish/Arabic text, view, trigger, procedure), test restore (temporary database removed), replace after changing the live database (exact match again; safety dump holds the changed state), read-only account refused with nothing created, error 1419 with binary logging, folder copy (permissions, owner, symlink, Unicode names), folder replace (byte-identical; safety folder kept), folder test, cancel mid-import and mid-extraction (original restored exactly), path and name refusals, old agent refused, browser download (checksum, offline decrypt), restore emails, and the form in the browser (refused confirmation, test restore to the end).

## Production: rules the code follows (Phase 5)

- **Two-factor sign-in (TOTP, RFC 6238).** HMAC-SHA1, 30-second steps, 6 digits, one step of drift either way; no dependency (`lib/server/totp.ts`, tested against the RFC vectors). Turning it on: password → new secret (sealed with `APP_ENCRYPTION_KEY`) shown as QR code and key → one code proves it was saved → ten recovery codes (`xxxxx-xxxxx`, 50 bits each, stored as SHA-256) shown once. Other sessions are signed out when it's turned on. Every code works once: the last accepted step is stored, and the account row is locked while a code is checked. Turning it off or making new recovery codes needs the password and a code (a recovery code counts).
- **Sign-in with two-factor.** A right password sets a 5-minute `emanet_2fa` cookie naming the account (purpose "2fa"), never a session: a session token must have no purpose, so copying one into the other doesn't work. The code step is limited to 5 tries a minute, logs failures, and checks the account's session version (a password change in between ends it). Few recovery codes left → straight to Settings.
- **Locked out.** `pnpm reset-2fa [email]` on the server turns it off and signs every session out (audited as SYSTEM). Nothing on the web can do that.
- **Password change** needs the current password (and a code with two-factor on), signs every other session out, keeps this one.
- **Agent self-update (from 0.4.0).** The heartbeat reply names a newer version and its SHA-256 when automatic updates are on (Settings → Agents; on by default). An idle agent downloads `/agent.js`, checks the hash, runs `agent.js version` on the new file, keeps the current one as `agent.js.prev`, swaps, and exits with 75 so systemd (`Restart=on-failure`) starts the new one. No new work is claimed during an update; a job claimed meanwhile finishes first. A version that fails (bad checksum, won't start) isn't tried again. Outside systemd it only says to restart. Opt out per server with `"autoUpdate": false` in the agent config or `EMANET_AUTO_UPDATE=0`.
- **Production processes.** `pnpm build` also bundles the worker into `worker/dist/worker.mjs` (ESM, packages from node_modules), run with `node --env-file=.env`. `ecosystem.config.cjs` runs it and `next start -H 127.0.0.1` under PM2; Nginx sets `X-Forwarded-For` to `$remote_addr` (not appended), so the sign-in limiter and audit log can't be fed a made-up address. `/api/health`: 200 when the database answers and the worker ticked in the last two minutes, else 503.
- **Tested** (2026-12-09): TOTP against RFC 6238/4226 vectors; two-factor end to end in the browser (setup with wrong password and wrong first code, QR and key, ten recovery codes, other sessions signed out, code step, wrong code, replayed code refused, recovery code once only, expired second step, pending token pasted as session refused, password change signing other devices out, turning it off); `pnpm reset-2fa`; self-update of a real agent in a Debian container (0.4.0 → 0.4.1 in ~24 s with restart, tampered build refused once and not retried, switched off then on); production build run with `next start` on 127.0.0.1 and the bundled worker, health 503 → 200, security headers.

## Local development

```bash
pnpm dev:services               # SeaweedFS S3 :8333, Mailpit :8025
pnpm install
cp .env.example .env            # fill in the secrets (generator commands inside)
pnpm db:migrate                 # creates the schema in Laragon's MySQL
pnpm dev:bucket                 # creates the local bucket once
pnpm dev                        # app on http://localhost:3100
pnpm worker                     # scheduler and background jobs
```

## Google Drive (2026-12-22)

- **Two kinds of storage behind one interface**: `lib/server/files.ts` (`begin`, `targets`, `finish`, `look`, `remove`, `abort`) for S3 buckets and Google Drive. Drive's own calls are in `lib/server/drive.ts`.
- **Sign-in**: the owner's own OAuth client (Settings → Guides → Google Drive) with the scope `drive.file`: only files Emanet made. The refresh token is sealed with `APP_ENCRYPTION_KEY`. `/api/google/callback` finishes it, bound to the browser by a signed 10-minute cookie.
- **Upload**: the app opens a resumable session under a file id made beforehand (kept in `Artifact.versionId`) and hands the agent only the session's address. The agent (0.6.0 on) sends 16 MiB pieces in order, asks Drive how far it got after any trouble, and the app opens a new session if the old one is gone. The run counts only when Drive's SHA-256 of the whole file matches.
- **Restore and download**: through the app (`/api/files/<token>`: signed, for one backup, runs out), because Drive has no presigned links and a Google token on a server could delete every backup.
- **"Not found" isn't believed blindly**: Drive says it for files of another account too, so a file counts as gone only while the sign-in still opens the account the backups were written to. With backups stored, another account or client ID is refused.
- **Tests**: `tests/fake-drive.ts` stands in for Google (`GOOGLE_TEST_URL`).
