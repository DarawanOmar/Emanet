/**
 * Settings → Guides → How the agent works, in words. `value` is a command, a
 * path or a name in the code (left-to-right in every language), **Label** is
 * bold. The commands themselves are in components/emanet-guide/agent-guide.tsx.
 * Keep the facts in step with agent/src, lib/server and lib/agent-protocol.ts.
 */
const en = {
  intro:
    "What `agent.js` does on your VPS, how it works with this dashboard, and how it gets to your databases and folders, with the real commands, files and permissions.",
  onThisPage: "On this page",
  overview: {
    nav: "Who connects to whom",
    label: "Overview",
    title: "The dashboard never connects to your VPS",
    intro:
      "The agent runs on the VPS as root and calls the dashboard over HTTPS to ask for work. It can reach your databases and folders because it is a local program there.",
    note: "You don’t open an inbound port for Emanet, and the dashboard has no SSH access. The VPS only needs outgoing connections to the dashboard and to the storage bucket.",
  },
  diagram: {
    title: "How the parts connect",
    desc: "You use the web app in a browser. The agent on your server calls the web app over HTTPS and gets answers back. The web app and the worker share one MySQL database, and the worker sends emails. Backup files travel directly between the agent and the storage bucket; the app only starts uploads, checks files and deletes old ones.",
    you: "You, in a browser",
    youSub: "the dashboard, over HTTPS",
    vps: "Your server (VPS)",
    agent: "Agent (agent.js)",
    agentSub: "a systemd service, runs as root",
    data: "Your data",
    dataSub: "Databases · folders",
    noPorts: "No open ports: nothing connects in",
    asks: "asks, reports",
    answers: "answers",
    appServer: "The app’s server",
    web: "Web app (Next.js)",
    webSub: "dashboard + agent API, behind Nginx",
    mysqlSub: ["the app’s memory", "and the job queue"],
    worker: "Worker",
    workerSub: ["one round every", "15 seconds"],
    email: "Email",
    emailSub: "alerts to you",
    sends: "sends",
    bucket: "Storage bucket",
    bucketSub: "Backblaze B2 · Amazon S3 · Cloudflare R2 · Tigris · any S3-compatible",
    files: ["backup files go straight", "up and down (signed links)"],
    manages: ["starts uploads, checks files,", "deletes old ones: holds the keys"],
    legendRequest: "a request",
    legendAnswer: "the answer to it",
    legendData: "backup data",
    scroll: "Scroll the drawing sideways.",
  },
  identity: {
    nav: "How the agent proves who it is",
    label: "Identity",
    title: "How the agent proves who it is",
    intro:
      "The install command carries a one-time token. The agent swaps it for its own long-lived token, and sends that one with every later call.",
    codeOnce: "once, on the VPS (the install token works for 1 hour)",
    codeAfter: "every call after that",
    head: ["Where", "What is kept"],
    program: "The program: one file, built from the TypeScript in `agent/src`. It contains no secret.",
    config: "The dashboard’s address, the server’s id and name, and the agent token. Only root can read it.",
    database: "The dashboard’s database",
    databaseKeeps:
      "Only the SHA-256 hash of the token. Revoking it makes the agent’s next call fail, and the agent stops.",
  },
  jobs: {
    nav: "How a job reaches the server",
    label: "Jobs",
    title: "How a job reaches the server",
    intro: "A job is a row in the dashboard’s database. The agent collects it; nothing is pushed to the VPS.",
    queued: {
      title: "The job is queued",
      body: "Pressing **Run now** adds a row with the status `QUEUED`. For schedules, the worker checks every 15 seconds and queues what is due.",
    },
    claimed: {
      title: "The agent claims it",
      body: "When idle, the agent calls `/jobs/claim` every 5 seconds. The dashboard marks the job `RUNNING` and opens the sealed secrets it needs. It looks only at jobs of the server that the token belongs to.",
    },
    answer: { title: "The answer holds everything needed", folder: "For a folder, the source is:" },
    reports: {
      title: "The agent reports back",
      body: "During the job it sends its stage, progress and log lines to `/jobs/:id/events`. The answer also tells it if you cancelled the run.",
    },
  },
  database: {
    nav: "How it reads a database",
    label: "Databases",
    title: "How it reads a database",
    intro:
      "The agent doesn’t read database files. It signs in like any other client, with the account you entered in the backup policy, and runs the database’s own dump program.",
    mysql: "MySQL and MariaDB (main options)",
    postgres: "PostgreSQL (main options)",
    host: {
      title: "`127.0.0.1` is the VPS",
      points: [
        "The host is looked up from the agent’s machine, not from the dashboard. With `127.0.0.1`, the database can stay closed to the internet.",
        "The host can also be another machine, if the VPS can reach it.",
      ],
    },
    password: {
      title: "Where the password goes",
      points: [
        "The dashboard keeps it sealed with AES-256-GCM. On the VPS it is written to a temporary file that only root can read (mode `0600`), so it isn’t visible in the process list. The file is deleted after the dump.",
      ],
    },
    permissions: {
      title: "Permissions still apply",
      points: [
        "Being root on the VPS doesn’t give the agent more rights here. It can read only what the database account in the policy can read.",
      ],
    },
  },
  folder: {
    nav: "How it reads a folder",
    label: "Folders",
    title: "How it reads a folder",
    intro: "For a folder, the agent runs `tar` on the path in the policy and leaves out the patterns you excluded.",
    points: [
      "The service runs as **root**, so it can normally read any folder, whoever owns it.",
      "The path must be absolute, like `/var/www/shop/public`, and must exist on the server.",
      "Only that folder is saved. A backup of `public` holds no database, source code or uploads kept elsewhere: each needs its own policy.",
    ],
  },
  file: {
    nav: "How the backup file is made and sent",
    label: "The file",
    title: "How the backup file is made and sent",
    intro:
      "The output of the dump or tar flows through each step as a stream, so a large backup never has to fit in memory.",
    flow: ["dump / tar", "gzip", "AES-256-GCM", "temporary file", "storage bucket"],
    encryption: {
      title: "Encryption",
      points: [
        "The key is made from the policy’s passphrase with scrypt. The file is sealed in 1 MiB pieces, so a wrong passphrase, a changed byte or a missing end is noticed when it is opened.",
      ],
    },
    upload: {
      title: "Upload",
      points: [
        "The file goes straight to the bucket through signed links that work for 12 hours. The VPS never gets the storage keys, and the backup never passes through the dashboard.",
      ],
    },
    check: {
      title: "Check",
      points: [
        "The dashboard compares the size, and the checksum where the provider supports it. Only then is the backup `VERIFIED`. The temporary file on the VPS is deleted.",
      ],
    },
    restore:
      "**A restore goes the other way:** download, check the SHA-256, decrypt, unzip, then `mysql`, `psql` or `tar -x`. Before replacing an existing original, the agent makes a safety copy of it on the server.",
  },
  open: {
    nav: "Opening a backup yourself",
    label: "By hand",
    title: "Opening a backup yourself",
    intro:
      "The same `agent.js` can open an encrypted backup on any computer with Node.js 20 or newer. Opening works offline: it never contacts the dashboard.",
    get: "1. get the program, and put it next to the downloaded backup",
    unlock: "2. unlock and unzip it (asks for the policy’s passphrase)",
    extract: "3. a folder backup: take the files out into a new folder",
    after:
      "A database backup ends in `.sql.gz.enc`. After step 2 it is a plain `.sql` file that any text editor can open. The commands also work in the Windows Command Prompt.",
    warn: "The opened files are no longer encrypted. Keep database backups out of synced folders such as OneDrive, and delete them when you’re done.",
  },
  security: {
    nav: "Security points to know",
    label: "Security",
    title: "Security points to know",
    dashboard: {
      title: "Protect the dashboard like root",
      points: [
        "The agent runs as root and can update itself from the dashboard. The new file and its checksum both come from there, so someone who controls the dashboard’s server could control every connected VPS.",
        "Use two-factor sign-in and keep that server up to date. You can turn off automatic updates in Settings.",
      ],
    },
    https: {
      title: "Always use HTTPS",
      points: [
        "The answer to `/jobs/claim` contains database passwords and passphrases. Over plain HTTP, anyone on the way could read them.",
      ],
    },
    key: {
      title: "Keep a copy of `APP_ENCRYPTION_KEY`",
      points: [
        "It is in the dashboard’s `.env`. Without it, the saved passwords, storage keys and passphrases can’t be read.",
      ],
    },
    passphrase: {
      title: "Keep each passphrase somewhere else too",
      points: ["If you lose both the passphrase and the dashboard, nobody can open the encrypted backups."],
    },
  },
  source: {
    nav: "Where to read the code",
    label: "Source",
    title: "Where to read the code",
    head: ["File", "What it does"],
    files: {
      main: "The commands (`enroll`, `run`, `decrypt`) and the loop that asks for work",
      backup: "A backup, from the dump to the upload",
      tools: "The `mysqldump`, `mysql` and `tar` commands",
      postgres: "The `pg_dump` and `psql` commands",
      crypto: "Encrypting and opening backup files",
      restore: "Restores, safety copies and undoing a failed restore",
      claim: "Giving the next job to an agent",
      jobs: "The job’s contents, upload links and verification",
      install: "The install script and the systemd service",
    },
  },
};

export type AgentText = typeof en;
export default en;
