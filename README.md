# Emanet

Backs up your Linux servers from one dashboard: MySQL, PostgreSQL and folders.
Backups are scheduled, encrypted, sent to an S3-compatible bucket (B2, R2, S3) or Google Drive,
checked, and restorable on any of your servers.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/dashboard-dark.webp">
  <img src="docs/images/dashboard-light.webp" alt="The Emanet dashboard: backup health, servers, stored backups, runs of the last 14 days and the next runs">
</picture>

- **Web app**: the dashboard, on port 3100
- **Worker**: starts scheduled backups, checks storage, sends alerts
- **Agent**: runs on each server you back up and uploads straight to the bucket

## Run locally

Needs Node 22, pnpm, MySQL 8 and Docker (test bucket and mailbox).

```bash
pnpm dev:services        # test bucket and mailbox, in Docker
pnpm install
cp .env.example .env     # fill in SESSION_SECRET and APP_ENCRYPTION_KEY
pnpm db:migrate
pnpm dev:bucket
pnpm dev                 # http://localhost:3100
pnpm worker              # in a second terminal
```

## Deploy

Pick one: [Docker](#deploy-with-docker) (fewest steps) or [PM2](#deploy-with-pm2).

## Deploy with Docker

Needs Docker with the Compose plugin. For a domain, point its DNS at the server first.
MySQL and HTTPS are included.

```bash
git clone https://github.com/DarawanOmar/Emanet.git emanet
cd emanet
cp .env.example .env && chmod 600 .env
nano .env
```

Set these, plus the [settings](#settings) below:

| Setting | Value |
| --- | --- |
| `MYSQL_PASSWORD` | `openssl rand -hex 24` (choose it once: it's fixed at the first start) |
| `COMPOSE_PROFILES` | `https` for automatic HTTPS on your domain (ports 80 and 443). Leave empty to use your own proxy. |

Then start it:

```bash
docker compose up -d --build
docker compose ps        # db, web and worker should be up
```

To try it on your own computer, set `APP_URL=http://localhost:3100`, leave
`COMPOSE_PROFILES` empty, and open that address.

| Task | Command |
| --- | --- |
| Update | `git pull && docker compose up -d --build` |
| Logs | `docker compose logs -f web worker` |
| Turn off two-factor sign-in | `docker compose exec web npx tsx scripts/reset-2fa.ts` |
| Save the database | `docker compose exec db sh -c 'mysqldump --no-tablespaces -uemanet -p"$MYSQL_PASSWORD" emanet' > emanet.sql` |
| Stop | `docker compose down` (adding `-v` deletes the database) |

Next: [first use](#first-use).

## Deploy with PM2

For Ubuntu 22.04 / 24.04 or Debian 12. Replace `backup.example.com` with your
domain, and point its DNS at the server first.

### 1. Install the tools

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y git nodejs nginx certbot python3-certbot-nginx
sudo apt install -y mysql-server     # Debian: install MySQL 8 from MySQL's own repository
sudo npm install -g pnpm@10 pm2
```

### 2. Create the database

Run `sudo mysql`, then:

```sql
CREATE DATABASE emanet CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'emanet'@'localhost' IDENTIFIED BY 'a-long-password';
GRANT ALL PRIVILEGES ON emanet.* TO 'emanet'@'localhost';
```

### 3. Get the app and set it up

```bash
sudo mkdir -p /srv/emanet && sudo chown "$USER" /srv/emanet
git clone https://github.com/DarawanOmar/Emanet.git /srv/emanet
cd /srv/emanet
cp .env.example .env && chmod 600 .env
nano .env
```

Set `DATABASE_URL` to `mysql://emanet:a-long-password@127.0.0.1:3306/emanet`
(write special characters in the password URL-encoded: `@` is `%40`), and fill in
the [settings](#settings) below.

### 4. Start it with PM2

```bash
pnpm install --frozen-lockfile
pnpm db:deploy
pnpm build
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup              # run the command it prints
```

`pm2 status` should show `emanet-web` and `emanet-worker` online.

### 5. Nginx and HTTPS

Create `/etc/nginx/sites-available/emanet`:

```nginx
server {
    listen 80;
    server_name backup.example.com;
    client_max_body_size 4m;

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 120s;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/emanet /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d backup.example.com --redirect
```

### 6. Update

```bash
cd /srv/emanet
bash scripts/update.sh
```

It gets the newest version, installs, updates the database, builds, reloads and checks that the app answers. It stops at the first problem.

### 7. Back up Emanet itself

Emanet's own database holds your servers, schedules and backup history. Save it, and `.env` with it:

```bash
cd /srv/emanet
(umask 077 && mysqldump --no-tablespaces -u emanet -p emanet > ~/emanet.sql && cp .env ~/emanet.env)
```

Copy both files off the server. To move to a new server, follow steps 1 to 3 there with
the saved `.env`, load the database with `mysql -u emanet -p emanet < emanet.sql`, then go on from step 4.

## Watch Emanet itself

If the worker stops, the web app tells you. If the whole server goes down, it can't: have an uptime
monitor on another machine (UptimeRobot, Uptime Kuma, Healthchecks) open
`https://backup.example.com/api/health` every few minutes. It answers 200 when the app, the database
and the worker are fine, and 503 or nothing when they aren't.

## Settings

In `.env`, for both Docker and PM2:

| Setting | Value |
| --- | --- |
| `APP_URL` | `https://backup.example.com` |
| `SESSION_SECRET` | `openssl rand -base64 48` |
| `APP_ENCRYPTION_KEY` | `openssl rand -base64 32` |
| `RESEND_API_KEY` or `SMTP_URL` | For email alerts. Leave both empty for none. Slack and Telegram are connected in the app, under Settings. |
| `MAIL_FROM` | `Emanet <backup@example.com>` |
| `VAPID_*` | Optional, for push notifications (see `.env.example`) |

Remove the `DEV_S3_*` lines.

> Keep a copy of `.env` somewhere safe. Without `APP_ENCRYPTION_KEY`, the saved
> passwords and storage keys can't be read.

## First use

1. Open your domain right away: the first visit creates the owner account.
2. **Settings**: turn on two-factor sign-in, and send a test email.
3. **Storage**: add your bucket and test it, or connect a Google Drive. **Settings → Guides** shows how, step by step.
4. **Servers**: add a server and run its install command there (it needs Node 20+).
5. **Backups**: create a policy, and save its passphrase. A policy can keep every backup in more than one storage (up to five).
6. **Test restores**: switch them on in the policy. Every week or month, the newest backup is restored into a
   temporary place, checked and removed, and you get an alert if that fails.

Agents update themselves when idle after each app update.

Runs, their logs and the audit log are kept for a year. A run whose backup is still stored is kept as long as the backup.

## Tests

`pnpm test` runs the tests. The ones that need MySQL run when `TEST_DATABASE_URL` is set to a database of their own, whose name must end in `_test`:

```bash
TEST_DATABASE_URL="mysql://root@127.0.0.1:3306/emanet_test" pnpm test
```

## Useful commands

| Command | What it does |
| --- | --- |
| `pm2 logs emanet-web` / `pm2 logs emanet-worker` | Show the logs |
| `curl localhost:3100/api/health` | Check the database and the worker |
| `pnpm reset-2fa` | Turn off two-factor sign-in if you're locked out |
| `journalctl -u emanet-agent -f` | Agent log, on a backed-up server |
| `node agent.js decrypt <file.enc> --gunzip` | Open a backup without the app |

How it works inside: [`docs/plan.md`](docs/plan.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Please report security problems
[privately](https://github.com/DarawanOmar/Emanet/security/advisories/new).

## License

[MIT](LICENSE). The Outfit font in `public/font` has its own licence, the
[SIL Open Font License](public/font/OFL.txt).
