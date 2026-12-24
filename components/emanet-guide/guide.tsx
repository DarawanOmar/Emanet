import { BackupDiagram, PartsDiagram } from "./diagrams";
import { Beat, C, Code, Dim, Grid, List, Note, Section, Status, Step, Steps, Sub, Table, Tile } from "./parts";

/**
 * Settings → Emanet guide: what each part of the app does, what the install
 * command does on a server, how the agent and the app talk, and every step
 * of a backup and a restore. English in every locale (the page says so).
 * Written from the code: agent/src, lib/server, lib/agent-protocol.ts and
 * docs/plan.md. Keep the numbers in step with those when they change.
 */

const SECTIONS = [
  ["idea", "The idea in one minute"],
  ["parts", "The parts and how they connect"],
  ["install", "Installing the agent on a server"],
  ["talk", "How the agent and the app talk"],
  ["backup", "One backup, from start to finish"],
  ["problems", "When something goes wrong"],
  ["secrets", "Keys, passwords and encryption"],
  ["checks", "Keeping backups healthy"],
  ["restore", "Getting data back: restore"],
  ["update", "How the agent updates itself"],
  ["manage", "Disconnecting and moving agents"],
  ["host", "Where the app itself runs"],
  ["numbers", "All the timings in one table"],
  ["words", "Words you’ll see in the app"],
] as const;

export function EmanetGuide({ appUrl }: { appUrl: string }) {
  return (
    <div lang="en" dir="ltr" className="@container animate-rise pb-6">
      <p className="max-w-3xl text-[1.0625rem] text-ink-2">
        Emanet keeps copies of your Linux servers’ databases and folders.
        This guide explains what each part does, what the install command does on a server, how the agent and the app
        talk to each other, and what happens, step by step, during a backup and a restore.
      </p>

      <nav aria-label="On this page" className="mt-6">
        <p className="px-1 pb-2 text-xs font-semibold tracking-[0.08em] text-ink-3 uppercase">On this page</p>
        <ol className="grid grid-cols-1 gap-2 @xl:grid-cols-2 @4xl:grid-cols-3 @7xl:grid-cols-4">
          {SECTIONS.map(([id, name], i) => (
            <li key={id}>
              <a
                href={`#${id}`}
                className="press hover-surface flex h-full items-baseline gap-2.5 rounded-2xl bg-surface px-4 py-3 shadow-card"
              >
                <span className="num text-xs text-ink-3">{String(i + 1).padStart(2, "0")}</span>
                <span className="font-semibold">{name}</span>
              </a>
            </li>
          ))}
        </ol>
      </nav>

      {/* 01 */}
      <Section
        id="idea"
        n="01"
        label="The idea"
        title="The idea in one minute"
        intro="You have Linux servers (VPS) with MySQL or PostgreSQL databases and folders you can’t afford to lose. Emanet copies them on a schedule, locks each copy with a password, stores it in a cloud storage bucket, checks that every copy arrived complete, deletes old copies by your rules, and puts the data back when you need it. You do all of this from one dashboard."
      >
        <Grid>
          <Tile kicker="The manager" title="The app">
            <p>
              It knows the schedules, keeps the records, holds the storage keys and checks every result. It gives the
              orders, but it never does the heavy work itself.
            </p>
          </Tile>
          <Tile kicker="The worker on each server" title="The agent">
            <p>
              A small program installed on each server. It asks the app for work, makes the backup file, and sends it
              straight to storage. For a restore, it does the same in reverse.
            </p>
          </Tile>
          <Tile kicker="The safe" title="The storage bucket">
            <p>
              It holds the backup files, in Backblaze B2, Amazon S3, Cloudflare R2 or another S3-compatible service.
              Your data goes from your server to the bucket directly, never through the app. Google Drive works too: there,
              backups also go up directly, and only restores and downloads come back through the app.
            </p>
          </Tile>
        </Grid>
        <Note>
          <p>
            <b className="font-semibold">The one rule that explains most of the design:</b> the agent always calls the
            app, and the app never calls the agent. That’s why you don’t open any port on your servers, and why it works
            even when a server sits behind a firewall or a home router. As long as the server can open a website, the
            agent can do its job.
          </p>
        </Note>
      </Section>

      {/* 02 */}
      <Section
        id="parts"
        n="02"
        label="The parts"
        title="The parts and how they connect"
        intro="There are six pieces. Three of them run on the app’s own server, one runs on each server you back up, and two are outside services."
      >
        <PartsDiagram />
        <Grid>
          <Tile kicker="On the app’s server" title="1. The web app">
            <p>
              A Next.js website with two jobs. It’s the <b className="font-semibold text-ink">dashboard</b> you open in a
              browser (Overview, Servers, Backups, History, Restore, Storage, Settings, in English, Kurdish and Arabic).
              It’s also the <b className="font-semibold text-ink">agent API</b> at <C>/api/agent/v1/…</C>, the addresses
              that agents call. There is one owner account, with optional two-factor sign-in.
            </p>
          </Tile>
          <Tile kicker="On the app’s server" title="2. The worker">
            <p>
              A second program next to the web app, with no screen. Every 15 seconds it does one round (a “tick”): it
              queues backups that are due, gives up on stuck runs, notices agents that went quiet, re-checks old
              backups, tests storage, deletes expired backups, and sends emails. Without it, “Run now” still works, but
              nothing runs on a schedule.
            </p>
          </Tile>
          <Tile kicker="On the app’s server" title="3. The app’s database (MySQL)">
            <p>
              The app’s memory: servers, storage connections, backup policies, every run and its log, a record of every
              backup file, the email outbox and the audit log. It’s also the{" "}
              <b className="font-semibold text-ink">job queue</b>: a run waiting for an agent is just a row with the
              status <C>QUEUED</C>. No Redis or other queue service is needed.
            </p>
          </Tile>
          <Tile kicker="On each server you back up" title="4. The agent" hi>
            <p>
              One JavaScript file, <C>agent.js</C>, run by Node.js as a systemd service called{" "}
              <C>emanet-agent</C>. It runs <C>mysqldump</C>, <C>pg_dump</C> or <C>tar</C>, compresses, encrypts and uploads. For
              a restore, it downloads, checks, decrypts and writes the data back. It runs at a lower CPU and disk
              priority, so your website stays fast during a backup.
            </p>
          </Tile>
          <Tile kicker="Outside service" title="5. The storage bucket">
            <p>
              Where the backup files live. Only the app has the bucket’s keys. The agent never sees them: for each
              upload or download, the app gives it a <b className="font-semibold text-ink">signed link</b> that works for
              one file, for a limited time.
            </p>
          </Tile>
          <Tile kicker="Outside service" title="6. Email">
            <p>
              Resend (or any SMTP mail server). The app emails you when a backup fails, when an agent goes quiet, when storage
              stops working, and when a restore finishes. You can turn on emails for successful backups too. The same
              alerts can also arrive as push notifications on your phone or computer.
            </p>
          </Tile>
        </Grid>
      </Section>

      {/* 03 */}
      <Section
        id="install"
        n="03"
        label="Install"
        title="Installing the agent on a server"
        intro="You install the agent with one command, which you copy from the app and run on the server. These are the steps, and what happens behind each one."
      >
        <Steps>
          <Step n={1} title="Add the server in the app">
            <p>
              Go to <b className="font-semibold text-ink">Servers → Add server</b>. Give it a name (for example “Shop
              VPS”), pick its environment (production, staging, development or other), and add notes if you like. At
              this point it’s only a record in the app, shown as <b className="font-semibold text-ink">not connected</b>.
            </p>
          </Step>
          <Step n={2} title="Create the install command">
            <p>
              On the server’s page, the app makes a <b className="font-semibold text-ink">one-time install token</b>: a
              long random code that works once, for one hour. The app stores only a fingerprint (hash) of it, so even
              someone who reads the database can’t use it. Creating a new command cancels any older one that wasn’t
              used. You get a line like this:
            </p>
            <Code>{`curl -fsSL ${appUrl}/api/agent/v1/install.sh | sudo bash -s -- --token <one-time token>`}</Code>
            <List>
              <li>
                <C>curl … install.sh</C> downloads the install script from the app. The script is public and contains no
                secrets.
              </li>
              <li>
                <C>sudo bash</C> runs it as root, because it installs a system service.
              </li>
              <li>
                <C>--token</C> gives it the one-time token, so this server can prove it’s the one you added.
              </li>
            </List>
          </Step>
          <Step n={3} title="Run it on the server: checks first">
            <p>
              The script stops with a clear message if it isn’t running as root, if the machine isn’t Linux, or if
              Node.js is missing or older than version 20. It doesn’t stop for missing tools, but it warns you: <C>tar</C>{" "}
              is needed for folder backups, <C>mysqldump</C> (or <C>mariadb-dump</C>) for MySQL backups, the{" "}
              <C>mysql</C> client for MySQL restores, and <C>pg_dump</C> with <C>psql</C> for PostgreSQL.
            </p>
          </Step>
          <Step n={4} title="It downloads the agent">
            <p>
              It saves the agent to <C>/opt/emanet/agent.js</C>, and creates <C>/etc/emanet</C> and{" "}
              <C>/var/lib/emanet</C>, which only root can open.
            </p>
          </Step>
          <Step n={5} title="It connects the agent to the app (enrollment)">
            <p>
              The script runs <C>node agent.js enroll --url … --token …</C>. The agent sends the one-time token to the
              app, with facts about the machine: hostname, operating system, CPU type, agent version and free disk
              space. The app then:
            </p>
            <List>
              <li>checks that the token exists, hasn’t been used and hasn’t expired;</li>
              <li>marks it used, in a way that lets only one request win, even if two arrive at the same moment;</li>
              <li>cuts off any older agent of the same server (a server has one agent at a time);</li>
              <li>
                creates a new, long-lived <b className="font-semibold text-ink">agent token</b>, keeps only its
                fingerprint, and sends the token back.
              </li>
            </List>
            <p>
              The agent saves the app’s address, the server’s id and name, and its agent token in{" "}
              <C>/etc/emanet/agent.json</C>, readable by root only. From now on, that token is how the agent
              proves who it is on every call.
            </p>
          </Step>
          <Step n={6} title="It becomes a service">
            <p>
              The script writes <C>/etc/systemd/system/emanet-agent.service</C>, turns it on at boot, and starts
              it. The service is set up so that:
            </p>
            <List>
              <li>if the agent crashes, systemd starts it again after 10 seconds;</li>
              <li>
                if the agent exits with code <C>78</C> (“the app revoked my access”), systemd leaves it stopped, because
                restarting wouldn’t help;
              </li>
              <li>
                it runs with a lower CPU priority (<C>Nice=10</C>) and a low disk priority, so your own programs come
                first.
              </li>
            </List>
          </Step>
          <Step n={7} title="The app shows it online">
            <p>
              The agent sends its first check-in straight away. The server’s page turns{" "}
              <b className="font-semibold text-ink">Online</b> and shows the hostname, operating system, agent version
              and free disk space. You can now create backup policies for it.
            </p>
          </Step>
        </Steps>

        <Note tone="plain">
          <p>
            <b className="font-semibold text-ink">No systemd?</b> Inside a plain Docker container, for example, there’s
            no systemd. The script still connects the agent, then tells you to start it yourself with{" "}
            <C>node /opt/emanet/agent.js run</C>.
          </p>
          <p>
            <b className="font-semibold text-ink">Running the command again</b> with a new token reinstalls the agent and
            reconnects it. That’s also how you repair a broken install.
          </p>
        </Note>

        <Sub>What’s on the server after the install</Sub>
        <Table
          head={["Path", "What it is"]}
          rows={[
            [<C key="p">/opt/emanet/agent.js</C>, "The agent program: one file, run by Node.js."],
            [<C key="p">/opt/emanet/agent.js.prev</C>, "The previous version, kept after the agent updates itself."],
            [<C key="p">/etc/emanet/agent.json</C>, "The app’s address, the server’s id and name, and the agent token. Root only."],
            [
              <C key="p">/var/lib/emanet/tmp</C>,
              "Where a backup file is written before upload, and deleted after. It needs room for your largest compressed backup.",
            ],
            [
              <C key="p">/var/lib/emanet/safety</C>,
              "Safety copies of databases, made before a restore replaces them. Kept until you delete them.",
            ],
            [<C key="p">/etc/systemd/system/emanet-agent.service</C>, "The service definition that keeps the agent running."],
          ]}
        />

        <Sub>Handy commands on the server</Sub>
        <Code>
          systemctl status emanet-agent{"          "}
          <Dim># is it running?</Dim>
          {"\n"}journalctl -u emanet-agent -f{"          "}
          <Dim># watch its log live</Dim>
          {"\n"}sudo systemctl restart emanet-agent{"    "}
          <Dim># restart it</Dim>
          {"\n"}node /opt/emanet/agent.js version{"      "}
          <Dim># which version is installed</Dim>
        </Code>

        <Sub>What the server needs</Sub>
        <Grid cols={2}>
          <Tile title="Programs">
            <List>
              <li>
                Linux with <b className="font-semibold text-ink">Node.js 20 or newer</b>, <C>curl</C> and root access.
              </li>
              <li>
                <C>tar</C> for folder backups and restores.
              </li>
              <li>
                <C>mysqldump</C> or <C>mariadb-dump</C> for MySQL backups (<C>apt install mysql-client</C> or{" "}
                <C>mariadb-client</C>).
              </li>
              <li>
                The <C>mysql</C> or <C>mariadb</C> client for MySQL restores.
              </li>
              <li>
                <C>pg_dump</C> and <C>psql</C> for PostgreSQL (<C>apt install postgresql-client</C>). <C>pg_dump</C>{" "}
                must be the same major version as the database server or newer: for a newer server, install{" "}
                <C>postgresql-client-16</C> (or whichever) from apt.postgresql.org. The agent picks the right one
                when several are installed, and says which is missing.
              </li>
            </List>
          </Tile>
          <Tile title="A MySQL account for backups">
            <p>
              It only needs to read: <C>SELECT</C>, <C>SHOW VIEW</C>, <C>TRIGGER</C>, <C>EVENT</C> and{" "}
              <C>LOCK TABLES</C> on the database, plus <C>SHOW_ROUTINE</C> on MySQL 8.
            </p>
            <p className="text-warn">
              For a policy that backs up all databases, give the same on <C>*.*</C>: MySQL doesn’t even list the ones an
              account can’t read.
            </p>
            <p className="text-warn">
              Without <C>SHOW_ROUTINE</C>, mysqldump leaves stored procedures out of the backup without any error.
            </p>
          </Tile>
          <Tile title="A PostgreSQL account for backups">
            <p>
              It needs to read everything in the database: use the database’s owner, or a user with the{" "}
              <C>pg_read_all_data</C> role (PostgreSQL 14 and newer). A table it can’t read stops the backup with a
              clear error, rather than leaving the table out.
            </p>
          </Tile>
        </Grid>
      </Section>

      {/* 04 */}
      <Section
        id="talk"
        n="04"
        label="Communication"
        title="How the agent and the app talk"
        intro="Think of the agent as a worker who phones the office. The office never phones the worker. It waits for the call and gives its instructions in the answer. Every call is a small HTTPS request with a JSON body, and every call carries the agent token."
      >
        <div className="grid grid-cols-1 gap-4 @xl:grid-cols-2 @5xl:grid-cols-4">
          <Beat value="5" unit="s">
            When it has nothing to do, the agent asks: “any work for me?”
          </Beat>
          <Beat value="30" unit="s">
            A check-in (“heartbeat”): I’m alive, here’s my free disk space, my version, and whether I’m busy.
          </Beat>
          <Beat value="2" unit="s">
            While a job runs: its stage, progress and new log lines. At least every 20 s, even with nothing new.
          </Beat>
          <Beat value="2" unit="min">
            No check-in for 2 minutes and the server shows Offline. After 10 minutes you get one email, and another when
            it’s back.
          </Beat>
        </div>

        <Sub>What one call looks like</Sub>
        <Code>
          <Dim># the agent → the app</Dim>
          {`\nPOST ${appUrl}/api/agent/v1/heartbeat\nAuthorization: Bearer <agent token>\nContent-Type: application/json\n\n{ "hostname": "shop-vps", "os": "Ubuntu 24.04 LTS", "arch": "x64",\n  "agentVersion": "0.8.0", "diskFreeBytes": 41234567890, "diskTotalBytes": 84825604096,\n  "busy": false }\n\n`}
          <Dim># the app → the agent</Dim>
          {`\n{ "ok": true, "serverTime": "2026-12-10T09:00:00.000Z" }`}
        </Code>
        <p className="max-w-3xl text-ink-2">
          The app turns the token into its fingerprint and looks it up. If it’s unknown or was revoked, the answer is{" "}
          <C>401</C>, and the agent stops. If a newer agent is waiting, the heartbeat answer also says so (see{" "}
          <a href="#update" className="underline underline-offset-2">
            self-update
          </a>
          ).
        </p>

        <Sub>Every call, in plain words</Sub>
        <Table
          head={["Call", "When", "The agent sends", "The app answers"]}
          rows={[
            [<C key="c">POST /enroll</C>, "Once, during install", "The one-time token and facts about the machine", "The agent token and the server’s name"],
            [<C key="c">POST /heartbeat</C>, "Every 30 s", "Machine facts and “busy or not”", "“OK”, and sometimes “a newer agent is ready: version and checksum”"],
            [<C key="c">POST /jobs/claim</C>, "Every 5 s when idle", "Nothing", "The next job, with everything needed to run it, or “nothing to do”"],
            [<C key="c">POST /jobs/:id/events</C>, "Every 2 s during a job", "Stage, bytes done and total, new log lines", "“Keep going” or “cancel”"],
            [<C key="c">POST /jobs/:id/upload</C>, "The backup file is ready", "Size, SHA-256, part size, MD5 of each part", "One signed upload link per part"],
            [<C key="c">POST /jobs/:id/complete</C>, "All parts are uploaded", "Each part’s receipt (ETag) from storage", "“Verified”, with the checks it made"],
            [<C key="c">POST /jobs/:id/fail</C>, "Something went wrong, or it was cancelled", "The error, the stage, whether a retry could help", "“OK” (the app decides about retrying)"],
            [<C key="c">POST /jobs/:id/download</C>, "Restore, when the download link expired", "Nothing", "A fresh signed download link"],
            [<C key="c">POST /jobs/:id/restored</C>, "A restore finished", "Where it wrote, counts, details, safety copy", "“OK”"],
            [<C key="c">GET /install.sh</C>, "Install", "Nothing (public)", "The install script"],
            [<C key="c">GET /agent.js</C>, "Install and self-update", "Nothing (public)", "The agent program"],
          ]}
        />

        <Grid cols={2}>
          <Tile title="When the connection is bad">
            <List>
              <li>
                Network errors, app errors (5xx) and “too many requests” (429) are tried again, with growing pauses:
                1.5 s, 3 s, 6 s, 12 s, up to 30 s.
              </li>
              <li>A refusal (any other 4xx) isn’t retried: retrying wouldn’t change the answer.</li>
              <li>While the app is down, the agent keeps trying, but writes only one warning a minute to its log.</li>
              <li>
                A <C>401</C> means its access was revoked. The agent logs it, exits with code 78, and systemd leaves it
                stopped.
              </li>
            </List>
          </Tile>
          <Tile title="What a “signed link” is">
            <p>
              A signed (presigned) link is a web address the app creates with the bucket’s secret key. It allows exactly
              one thing, like “upload part 3 of this file” or “download this file”, and stops working after a set time.
            </p>
            <p>
              The agent can use the link without ever seeing the key. Upload links also lock in the part’s MD5 checksum,
              so storage refuses a part whose bytes changed on the way.
            </p>
          </Tile>
        </Grid>
      </Section>

      {/* 05 */}
      <Section
        id="backup"
        n="05"
        label="A backup run"
        title="One backup, from start to finish"
        intro="Everything starts with a backup policy. A policy says what to back up (one MySQL or PostgreSQL database, all databases of a server, or one folder with optional exclusions), on which server, when (daily, weekly, monthly or a custom schedule, in your time zone), to which storage, how much to compress (gzip level 1 to 9), whether to encrypt, and how long to keep the backups. Each time a policy runs, that’s a run (a job), and you can follow it in History."
      >
        <div className="flex flex-wrap items-center gap-2 px-1" aria-label="Status of a run">
          <Status>QUEUED</Status>
          <span className="text-sm text-ink-3">→</span>
          <Status>RUNNING</Status>
          <span className="text-sm text-ink-3">→</span>
          <Status tone="pos">SUCCEEDED</Status>
          <span className="text-sm text-ink-3">or</span>
          <Status tone="neg">FAILED</Status>
          <span className="text-sm text-ink-3">or</span>
          <Status tone="neg">CANCELED</Status>
        </div>

        <Steps>
          <Step n={1} title="It’s queued">
            <p>
              Every 15 seconds the worker looks for policies whose next run time has come, and adds a run with the
              status <C>QUEUED</C>. Pressing <b className="font-semibold text-ink">Run now</b> adds one straight away. A
              policy never runs twice at once: if its last run is still going when the next time comes, the new one is
              skipped and that’s noted in the running one’s log.
            </p>
          </Step>
          <Step n={2} title="The agent picks it up">
            <p>
              Within about 5 seconds, the server’s agent asks for work. The app marks the run <C>RUNNING</C> and answers
              with the whole job: the source (database host, port, user, password and name, or the folder path and its
              exclusions), the compression level, and the encryption passphrase. These secrets travel only inside this
              HTTPS answer. In the app’s database they stay sealed.
            </p>
          </Step>
          <Step n={3} title="Get ready" stage="PREPARE">
            <p>
              The agent checks the free space in <C>/var/lib/emanet/tmp</C> (warns below 512 MB, and later stops before the disk fills up), finds{" "}
              <C>mysqldump</C>, <C>pg_dump</C> or <C>tar</C>, and checks that the folder exists. For a database it
              writes the password to a temporary file that only root can read, so it never shows up in the server’s
              list of running programs. For PostgreSQL it first asks the server its version, and picks the{" "}
              <C>pg_dump</C> that matches.
            </p>
          </Step>
          <Step n={4} title="Make the backup file" stage="CREATE">
            <p>
              It runs <C>mysqldump --single-transaction</C>, which takes a consistent copy without locking the tables
              (for InnoDB tables), <C>pg_dump</C> (always a consistent snapshot, written without owners and grants so
              it restores anywhere), or <C>tar</C> for a folder. The output flows through gzip, then through encryption,
              into one temporary file. It’s a stream, so even a very large database never has to fit in memory. On the
              way, the agent computes the file’s SHA-256 fingerprint.
            </p>
          </Step>
          <Step n={5} title="Prepare the checksums" stage="PROTECT">
            <p>
              It splits the file into parts of 16 MB (bigger parts for very large files, at most 10,000 parts) and
              computes the MD5 checksum of each part.
            </p>
          </Step>
          <Step n={6} title="Upload" stage="TRANSFER">
            <p>
              The agent tells the app the file’s size, SHA-256 and part checksums. The app starts a multipart upload in
              the bucket and answers with one signed link per part, valid for 12 hours. The agent then uploads straight
              to the bucket, 3 parts at a time:
            </p>
            <List>
              <li>If the connection fails, each part is tried again for up to an hour, so a network cut doesn’t throw the backup away. Parts already sent are kept.</li>
              <li>If a link expires, the agent asks the app for fresh links to the same upload.</li>
              <li>Storage checks each part’s MD5 when it arrives and refuses a damaged one.</li>
            </List>
          </Step>
          <Step n={7} title="Check it" stage="VERIFY">
            <p>
              The agent sends the app the receipt (ETag) that storage gave for each part. The app asks the bucket to
              join the parts into one file, then looks at the finished file: the size must match, and so must the ETag,
              for providers that compute it from MD5s. Only then is the run <C>SUCCEEDED</C> and the file{" "}
              <C>VERIFIED</C>, a restore point you can trust. If anything doesn’t match, the app deletes the file and the
              run fails.
            </p>
          </Step>
          <Step n={8} title="Clean up">
            <p>
              Whatever happened, the agent deletes the temporary backup file and the login file. Nothing stays behind on
              your server.
            </p>
          </Step>
        </Steps>

        <Sub>The same backup, as a conversation</Sub>
        <BackupDiagram />

        <Grid cols={2}>
          <Tile title="Where the file ends up">
            <p>
              Each backup gets a name (an “object key”) in the bucket, built from the server, the policy, the time (UTC)
              and the run:
            </p>
            <Code>shop-vps/shop-db/20261209T020000Z-3f9a1c2b.sql.gz.enc</Code>
            <p>If the storage connection has a folder prefix, it comes first.</p>
          </Tile>
          <Tile title="The file types">
            <List>
              <li>
                <C>.sql.gz</C>: a MySQL or PostgreSQL dump (plain SQL), compressed with gzip.
              </li>
              <li>
                <C>.tar.gz</C>: a folder, packed with tar and compressed.
              </li>
              <li>
                <C>.enc</C> at the end: the same, encrypted with the policy’s passphrase.
              </li>
            </List>
          </Tile>
        </Grid>
      </Section>

      {/* 06 */}
      <Section
        id="problems"
        n="06"
        label="Failures"
        title="When something goes wrong"
        intro="Servers reboot, networks drop and disks fill up. The app has a clear rule for each case, so a run never stays “running” forever, and you hear about real problems once, not ten times."
      >
        <Grid>
          <Tile title="A scheduled backup fails">
            <p>
              It’s tried again after 5 minutes, then after 15 minutes: 3 tries in all, each its own row in History. You
              get the failure email only when the last try fails.
            </p>
          </Tile>
          <Tile title="A backup you started by hand fails">
            <p>It isn’t retried. You see the error on the run’s page and decide what to do.</p>
          </Tile>
          <Tile title="Retrying can’t help">
            <p>
              A missing folder, a wrong password, “access denied” or a missing tool needs you to fix something first.
              The agent marks these “not retryable”, so no retries are wasted on them.
            </p>
          </Tile>
          <Tile title="The agent goes silent during a run">
            <p>The agent may be waiting out a network cut, so the run stays open. After 75 minutes with no report, the worker marks it failed, and retries it if it was scheduled. If you cancel it, it closes after 3 minutes of silence.</p>
          </Tile>
          <Tile title="The agent restarts in the middle of a run">
            <p>
              A reboot or a crash: the next time the agent asks for work, the app fails the interrupted run first (and
              retries it if it was scheduled). The agent also deletes any half-written temporary files when it starts.
            </p>
          </Tile>
          <Tile title="The server is offline when a run is due">
            <p>
              The run waits in the queue. If the agent is still offline 2 hours after the start time, the run fails,
              without a retry.
            </p>
          </Tile>
          <Tile title="The app was down at schedule time">
            <p>
              When it’s back, each missed policy runs once (not once for every slot it missed), then continues on its
              normal schedule.
            </p>
          </Tile>
          <Tile title="You press Cancel">
            <p>
              A waiting run is cancelled at once. A running one stops at the agent’s next report (about 2 seconds): the
              agent kills mysqldump or tar, the app removes the half-finished upload from the bucket, and the temporary
              files are deleted.
            </p>
          </Tile>
          <Tile title="The uploaded file doesn’t match">
            <p>
              If the size or the ETag is different, the file is deleted from the bucket and the run fails. A file that
              doesn’t match is useless as a restore point.
            </p>
          </Tile>
          <Tile title="The agent service is stopped mid-run">
            <p>
              On a shutdown or <C>systemctl stop</C>, the agent waits up to 15 seconds to tell the app the run was
              interrupted, so it can be retried instead of left hanging.
            </p>
          </Tile>
        </Grid>
      </Section>

      {/* 07 */}
      <Section
        id="secrets"
        n="07"
        label="Security"
        title="Keys, passwords and encryption"
        intro="There are two different keys, and it’s important not to mix them up: one locks the backup files, the other locks the secrets saved in the app’s database."
      >
        <Grid cols={2}>
          <Tile kicker="Locks the backup files" title="The policy’s passphrase" hi>
            <List>
              <li>
                The app makes it when you create an encrypted policy: 24 characters in six groups, like{" "}
                <C>7K2M-QX9D-…</C>, with no letters that look alike.
              </li>
              <li>
                It’s shown <b className="font-semibold text-ink">once</b>. Save it in your password manager. You can show
                it again later by typing your account password, and that’s recorded in the audit log.
              </li>
              <li>It never changes, so older backups can always be opened.</li>
              <li>
                Encryption is AES-256-GCM. The file is sealed in 1 MB pieces, each with its own check, so a file that
                was cut short, reordered or changed won’t open.
              </li>
              <li>
                It works without the app. With the passphrase and the agent file, you can open any backup on any machine
                with Node.js:
              </li>
            </List>
            <Code>node agent.js decrypt backup.sql.gz.enc --gunzip</Code>
          </Tile>
          <Tile kicker="Locks the app’s saved secrets" title={<C>APP_ENCRYPTION_KEY</C>}>
            <List>
              <li>
                32 random bytes, kept in the app’s <C>.env</C> file.
              </li>
              <li>
                It seals the secrets saved in the app’s database: the storage secret keys, the database passwords and the
                policies’ passphrases.
              </li>
              <li>
                If you lose it, those secrets can’t be read, and you have to type them all in again. The backups
                themselves still open with their passphrases.
              </li>
              <li>
                Keep a copy of the whole <C>.env</C> file in your password manager.
              </li>
            </List>
          </Tile>
        </Grid>

        <Sub>Other protections</Sub>
        <Grid>
          <Tile title="Storage keys stay in the app">
            <p>
              Agents only ever get signed links, each for one file and a limited time. A stolen agent can’t list, read or
              delete the rest of your bucket.
            </p>
          </Tile>
          <Tile title="Tokens are kept as fingerprints">
            <p>
              Install tokens, agent tokens and two-factor recovery codes are stored as SHA-256 hashes, never as the real
              values.
            </p>
          </Tile>
          <Tile title="No passwords on the command line">
            <p>
              The database password reaches mysqldump, pg_dump or psql through a temporary file only root can read
              (for PostgreSQL, a <C>PGPASSFILE</C>), which is deleted afterwards.
            </p>
          </Tile>
          <Tile title="Encrypted on the way">
            <p>
              Everything between the agent and the app goes over HTTPS (Nginx with a Let’s Encrypt certificate). Uploads
              to the bucket are HTTPS too.
            </p>
          </Tile>
          <Tile title="Sign-in">
            <p>
              One owner account. Two-factor sign-in with an authenticator app (TOTP), and ten one-time recovery codes.
              Changing the password signs out every other device.
            </p>
          </Tile>
          <Tile title="Audit log">
            <p>
              Settings → Audit log records who did what and when, and from which IP address: enrollments, revokes, policy
              changes, passphrase views, sign-ins and more.
            </p>
          </Tile>
        </Grid>
      </Section>

      {/* 08 */}
      <Section
        id="checks"
        n="08"
        label="After the upload"
        title="Keeping backups healthy"
        intro="A backup that was fine yesterday could be missing today: someone deletes it, a key changes, a bill isn’t paid. So the worker keeps checking, and tells you when something needs a look."
      >
        <Grid>
          <Tile title="Daily check of every backup">
            <p>
              Once a day, each verified backup is looked up in storage. If it’s gone or its size changed, it becomes{" "}
              <C>MISSING</C>: it’s no longer offered for restore, and you get an alert.{" "}
              <b className="font-semibold text-ink">Check storage</b> on a policy’s page does this right away. A missing
              backup that turns up again becomes a restore point again.
            </p>
          </Tile>
          <Tile title="Storage tests">
            <p>
              Every storage that a policy uses is tested every 6 hours: write a small file, read it, delete it. While a
              storage is failing, it’s tested every 30 minutes, so you see when it recovers. You get one alert when it
              stops working, not one per test.
            </p>
          </Tile>
          <Tile title="Retention: deleting old backups">
            <p>
              Each policy has a rule: keep some daily, weekly and monthly backups (7, 4 and 12 to start with), keep backups for
              N days, keep the last N, or keep only the latest. While you edit the rule, the form shows which of your backups
              stay and which go. You can press{" "}
              <b className="font-semibold text-ink">Delete expired</b>, or turn on auto-clean and the worker does it
              every 10 minutes.
            </p>
            <p>It never deletes the newest verified backup, whatever the rule says, or a backup that a restore is reading. And
              when a backup comes out far smaller than usual, nothing of that policy is deleted until you confirm it’s fine.</p>
          </Tile>
          <Tile title="Email alerts">
            <p>
              Failures, offline agents and storage problems are on by default. Successful backups are off by default. A
              finished restore always sends an email. Emails can be in English, Kurdish or Arabic.
            </p>
            <p>
              Emails go through an outbox. If the mail server refuses one, it’s tried again after 1, 5, 15 and 60
              minutes. Anything older than a day is dropped.
            </p>
            <p>
              Turn on <b className="font-semibold text-ink">Notifications on this device</b> in Settings, on each phone or
              computer, and the same alerts arrive there as push notifications, in that device’s language, even when the app is
              closed. Tapping one opens the run, server or storage it’s about. On an iPhone, add the app to the Home Screen
              first. Signing out of a device turns its notifications off.
            </p>
          </Tile>
          <Tile title="The Overview page">
            <p>
              It says “all healthy”, or lists what needs a look, most serious first: the worker isn’t running, storage
              is failing, agents are offline, a policy’s last run failed, backups are missing, or a policy has no new
              verified backup for two of its intervals plus an hour. Below that are the next runs and a 14-day chart.
            </p>
          </Tile>
          <Tile title="A health address for monitoring">
            <p>
              <C>/api/health</C> answers <C>200</C> when the database works and the worker ran in the last 2 minutes,
              and <C>503</C> otherwise. Point an uptime monitor (UptimeRobot, Healthchecks…) at it.
            </p>
          </Tile>
        </Grid>
      </Section>

      {/* 09 */}
      <Section
        id="restore"
        n="09"
        label="Restore"
        title="Getting data back: restore"
        intro="A restore is a job like a backup, run by an agent, but in the other direction. You can restore onto any connected server, not only the one the backup came from. That’s what saves you when the original server is gone: install the agent on a new machine and restore there."
      >
        <Grid>
          <Tile kicker="The default" title="As a copy" hi>
            <p>
              Restores next to the original, into a new database such as <C>shop_restored_20261209</C>, or a new folder
              ending in <C>-restored-&lt;date&gt;-&lt;time&gt;</C>. Nothing that exists is changed.
            </p>
          </Tile>
          <Tile kicker="Careful" title="Replace the original">
            <p>
              You must type the original’s name again to confirm. First, a safety copy is made: the database is dumped to{" "}
              <C>/var/lib/emanet/safety/…-before-restore-…sql.gz</C>, or the folder is renamed to{" "}
              <C>&lt;path&gt;.emanet-before-restore-&lt;time&gt;</C>. Only then is the original replaced.
            </p>
          </Tile>
          <Tile kicker="Proof" title="Test only">
            <p>
              Restores into a temporary database (<C>emanet_test_…</C>) or a temporary folder, counts what came back, then
              removes it. It’s the proof that a backup really restores, without touching anything.
            </p>
          </Tile>
        </Grid>

        <Sub>The steps</Sub>
        <Steps>
          <Step n={1} title="Choose what and where">
            <p>
              On the Restore page, pick a restore point (only verified ones are offered), the mode, and the server to
              restore onto. Its agent must be version 0.3.0 or newer (0.5.0 for PostgreSQL). For a database, pick an
              account that can write: the backup account usually can only read. With an empty password on a local host,
              the agent signs in through the local socket, which is how MySQL’s root and PostgreSQL’s postgres work on
              Debian and Ubuntu.
            </p>
          </Step>
          <Step n={2} title="The agent picks it up">
            <p>
              As with backups, only one job per policy runs at a time. The agent gets the target, the file’s details
              (size and the SHA-256 recorded at upload), a signed download link valid for 12 hours, and the passphrase.
            </p>
          </Step>
          <Step n={3} title="Get ready" stage="PREPARE">
            <p>
              It checks the tools, the database connection, the target name (a new target must not exist yet, or be empty)
              and the free space.
            </p>
          </Step>
          <Step n={4} title="Download" stage="TRANSFER">
            <p>
              It downloads the file straight from the bucket (from Google Drive, through the app). If the connection drops, it continues from where it
              stopped instead of starting over. If the link expires, it asks the app for a new one.
            </p>
          </Step>
          <Step n={5} title="Check before touching anything" stage="VERIFY">
            <p>
              The file’s SHA-256 must match the one recorded at upload, and the passphrase must open the first encrypted
              piece. Nothing on the server has been changed up to this point.
            </p>
          </Step>
          <Step n={6} title="Write the data back" stage="RESTORE">
            <p>
              It makes the safety copy if it’s replacing something. Then it imports the SQL with the <C>mysql</C> or{" "}
              <C>psql</C> client, or unpacks the folder with <C>tar</C>, keeping file permissions and owners. For
              MySQL, it removes <C>DEFINER=</C> from the CREATE lines, so views, triggers and procedures belong to the
              account doing the restore. The data lines are never touched. For PostgreSQL, the import is one
              transaction (all or nothing), and everything restored belongs to the database’s owner, so the app that
              owns it keeps its access after a replace. Grants to other roles aren’t in the backup: give them again if
              you need them.
            </p>
          </Step>
          <Step n={7} title="Report">
            <p>
              It tells the app where it wrote, how many tables or files came back, and details like “12 tables, 3 views,
              2 procedures”. You get an email, whether it worked or not.
            </p>
          </Step>
        </Steps>

        <Note>
          <p>
            <b className="font-semibold">Automatic undo.</b> Every change the restore makes is recorded as it’s made. If
            the restore fails, or you cancel it, the changes are undone newest first: a half-made new database or folder
            is removed, and a replaced original is put back from its safety copy. The run’s page says whether everything
            was put back, and if not, where the safety copy is.
          </p>
        </Note>
        <Note tone="plain">
          <p>
            <b className="font-semibold text-ink">Download a backup in the browser.</b> The Restore page can also give
            you the file itself, through a signed link valid for 15 minutes. If it’s encrypted, open it with{" "}
            <C>node agent.js decrypt &lt;file&gt; --gunzip</C> and the policy’s passphrase.
          </p>
          <p>
            <b className="font-semibold text-ink">A MySQL note.</b> With binary logging on (the MySQL 8 default),
            creating triggers and procedures also needs the SUPER privilege, or{" "}
            <C>SET GLOBAL log_bin_trust_function_creators = 1</C>. If that’s the problem, the error message says so.
          </p>
          <p>
            <b className="font-semibold text-ink">A PostgreSQL note.</b> Creating the database needs{" "}
            <C>CREATEDB</C>, or restore as <C>postgres</C>. Extensions the backup uses (PostGIS, for example) must be
            installed on the server you restore onto. Replacing a database first ends the sessions still connected to it.
          </p>
        </Note>
      </Section>

      {/* 10 */}
      <Section
        id="update"
        n="10"
        label="Self-update"
        title="How the agent updates itself"
        intro="From version 0.4.0, you never have to log in to your servers to update the agent. When you update the app, every agent follows by itself, safely."
      >
        <Steps>
          <Step n={1} title="You update the app">
            <p>
              The app’s build also builds a new <C>agent.js</C>, and the app knows its version and its SHA-256 checksum.
            </p>
          </Step>
          <Step n={2} title="The heartbeat answer offers it">
            <p>
              On the agent’s next check-in, the answer says: “version 0.4.1 is ready, and this is its checksum”. This
              only happens if automatic updates are on (Settings → Agents; on by default).
            </p>
          </Step>
          <Step n={3} title="The agent waits until it’s idle">
            <p>
              It doesn’t update in the middle of a job. While it updates, it takes no new work. A job claimed just before
              finishes first.
            </p>
          </Step>
          <Step n={4} title="It downloads and checks">
            <p>
              It downloads <C>/agent.js</C> and checks that the file matches the checksum. The checksum came over its own
              signed-in connection, so a changed file is caught.
            </p>
          </Step>
          <Step n={5} title="It test-runs the new file">
            <p>
              It runs <C>agent.js version</C> on the new file, to be sure it starts and is the version promised.
            </p>
          </Step>
          <Step n={6} title="It swaps and restarts">
            <p>
              It keeps the current file as <C>agent.js.prev</C>, puts the new one in its place, and exits with code 75.
              systemd starts it again, now on the new version. In testing this took about 24 seconds.
            </p>
          </Step>
        </Steps>
        <Note tone="plain">
          <p>
            <b className="font-semibold text-ink">If anything fails</b> (a wrong checksum, or the new file won’t start),
            the agent stays on its current version and doesn’t try that version again.
          </p>
          <p>
            <b className="font-semibold text-ink">To keep an agent as it is:</b> turn updates off for all servers in
            Settings → Agents, or for one server by adding <C>&quot;autoUpdate&quot;: false</C> to{" "}
            <C>/etc/emanet/agent.json</C> (or setting <C>EMANET_AUTO_UPDATE=0</C>). Agents older than 0.4.0 need one
            manual update: create a new install command on the server’s page and run it.
          </p>
        </Note>
      </Section>

      {/* 11 */}
      <Section id="manage" n="11" label="Managing agents" title="Disconnecting and moving agents">
        <Grid>
          <Tile title="Revoke (cut off) an agent">
            <p>
              On the server’s page, press <b className="font-semibold text-ink">Revoke</b>. The agent’s token stops
              working on its very next call, within seconds. The agent logs that its access was revoked and exits with
              code 78, and systemd leaves it stopped. Any unused install command for that server stops working too.
            </p>
          </Tile>
          <Tile title="Reconnect or reinstall">
            <p>
              Create a new install command on the server’s page and run it on the machine. A server has one agent at a
              time: when a new agent connects, the old one is cut off automatically.
            </p>
          </Tile>
          <Tile title="Move to a new machine">
            <p>
              Run the server’s new install command on the new machine. Or add it as a new server, and restore the old
              server’s backups onto it.
            </p>
          </Tile>
          <Tile title="Delete a server">
            <p>
              The app lets you delete a server only when no policy uses it. A policy, in turn, can’t be deleted while its
              backups are still in storage, because the policy holds the passphrase that opens them.
            </p>
          </Tile>
          <Tile title="Remove the agent from a machine">
            <p>There’s no uninstall button. Revoke it in the app, then on the server:</p>
            <Code>
              {`sudo systemctl disable --now emanet-agent
sudo rm /etc/systemd/system/emanet-agent.service
sudo rm -r /opt/emanet /etc/emanet
sudo systemctl daemon-reload`}
            </Code>
            <p className="text-warn">
              Look in <C>/var/lib/emanet/safety</C> before you delete <C>/var/lib/emanet</C>: it may hold
              safety copies from restores.
            </p>
          </Tile>
        </Grid>
      </Section>

      {/* 12 */}
      <Section
        id="host"
        n="12"
        label="The app’s server"
        title="Where the app itself runs"
        intro="The app runs on one Linux server of its own (Ubuntu 22.04 or 24.04, or Debian 12). A small machine is enough, 1 vCPU and 1 GB of RAM, because the backup data never passes through it."
      >
        <Grid>
          <Tile title="Two processes under PM2">
            <p>
              <C>emanet-web</C> is the Next.js app, listening only on <C>127.0.0.1:3100</C>.{" "}
              <C>emanet-worker</C> is the worker. PM2 keeps both running and starts them again after a reboot.
            </p>
          </Tile>
          <Tile title="Nginx and HTTPS in front">
            <p>
              Nginx receives the public traffic and passes it to the app. Certbot gets a free Let’s Encrypt certificate
              and renews it by itself. The firewall allows only SSH and the web. MySQL listens only on the machine
              itself.
            </p>
          </Tile>
          <Tile title="Updating the app">
            <p>
              <C>git pull</C>, install packages, apply database changes, build, and <C>pm2 reload</C>. The build includes
              the new agent, and the agents update themselves when idle.
            </p>
          </Tile>
          <Tile title="Backing up the app itself">
            <p>
              Install the agent on the app’s own server too, and add a MySQL policy for the app’s database, with its own
              passphrase. Keep <C>.env</C> in your password manager: a backup of the database is useless without{" "}
              <C>APP_ENCRYPTION_KEY</C>.
            </p>
          </Tile>
          <Tile title="Locked out of two-factor?">
            <p>
              On the app’s server, <C>pnpm reset-2fa</C> turns two-factor sign-in off and signs every session out.
              Nothing on the web can do that, which is the point.
            </p>
          </Tile>
        </Grid>
      </Section>

      {/* 13 */}
      <Section id="numbers" n="13" label="Reference" title="All the timings in one table">
        <Table
          head={["What", "Value", "Who"]}
          rows={[
            ["Install command works for", "1 hour, once", "App"],
            ["Agent asks for work (when idle)", "every 5 s", "Agent"],
            ["Agent check-in (heartbeat)", "every 30 s", "Agent"],
            ["Progress report during a job", "every 2 s, at least every 20 s", "Agent"],
            ["Server shown offline after", "2 min without a check-in", "App"],
            ["“Agent offline” email after", "10 min, once (plus a “back online” email)", "Worker"],
            ["Worker round (tick)", "every 15 s", "Worker"],
            ["Running job with no report is failed after", "75 min (3 min if cancelled)", "Worker"],
            ["Queued job fails if its agent is still offline", "2 h after its start time", "Worker"],
            ["Retries of a scheduled backup", "after 5 min, then 15 min (3 tries)", "App"],
            ["Upload part size", "16 MB (bigger for very large files)", "Agent"],
            ["Parts uploaded at the same time", "3", "Agent"],
            ["A part keeps trying when the network is down", "up to 1 h (15 min if nothing was sent yet)", "Agent"],
            ["Signed upload links / restore download link", "12 h", "App"],
            ["Browser download link", "15 min", "App"],
            ["Each backup re-checked in storage", "once a day", "Worker"],
            ["Storage test", "every 6 h; every 30 min while failing", "Worker"],
            ["Auto-clean of expired backups (when on)", "every 10 min", "Worker"],
            ["Email retries", "after 1, 5, 15, 60 min; dropped after a day", "Worker"],
            ["Same storage alert repeated at most", "once every 6 h", "Worker"],
            ["Health check says the worker is down after", "2 min without a tick", "App"],
          ]}
        />
      </Section>

      {/* 14 */}
      <Section id="words" n="14" label="Glossary" title="Words you’ll see in the app">
        <Table
          head={["Word", "Meaning"]}
          rows={[
            ["Server", "A Linux machine you back up. In the app, it’s a record that an agent connects to."],
            ["Agent", "The small program on each server that does the real work."],
            ["Enrollment", "The moment the agent connects for the first time and swaps the one-time install token for its own agent token."],
            ["Agent token", "The agent’s long-lived password for talking to the app. Revoking it cuts the agent off."],
            ["Heartbeat", "The agent’s check-in every 30 seconds, which keeps the server “Online”."],
            ["Policy", "The rules for one backup: what, where from, when, where to, encryption and how long to keep."],
            ["Run / job", "One backup or restore, with its stages, progress and log. Listed in History."],
            ["Stage", "A step in a run: PREPARE, CREATE, PROTECT, TRANSFER, VERIFY (and RESTORE for restores)."],
            ["Restore point", "A backup file that passed verification and can be restored."],
            ["Storage / bucket", "The cloud storage where the backup files live (B2, S3, R2…)."],
            ["Signed link", "A web address that allows one upload or download, for a limited time, without sharing the storage key."],
            ["Multipart upload", "Uploading a big file in parts, which the bucket then joins into one file."],
            ["SHA-256 / MD5 / ETag", "Fingerprints of a file or part. If one byte changes, the fingerprint changes, so they prove the file arrived complete."],
            ["Passphrase", "The policy’s password that encrypts its backups. Needed to open them, even without the app."],
            ["Retention", "The rule for how long backups are kept before they’re deleted."],
            ["Safety copy", "A copy of what a restore replaces, saved first so it can be put back."],
            ["Worker / tick", "The background program, and its round of checks every 15 seconds."],
            ["Verified / Missing", "Verified: the file in storage matches what was sent. Missing: the daily check couldn’t find it, or its size changed."],
          ]}
        />
      </Section>

      <p className="mt-14 max-w-3xl border-t border-line pt-5 text-sm text-ink-3">
        Written from Emanet’s own code and docs, December 2026, for agent 0.5.
      </p>
    </div>
  );
}
