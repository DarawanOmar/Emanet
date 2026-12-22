import { Rich } from "@/components/guides/rich";
import { dirOf, type Locale } from "@/lib/i18n/config";
import { agentTextFor } from "@/lib/i18n/guides/agent";
import { PartsDiagram } from "./diagrams";
import { C, Code, Dim, Grid, List, Note, Section, Step, Steps, Sub, Table, Tile } from "./parts";

/**
 * Settings → Guides → How the agent works: the technical side of agent.js,
 * and how it reaches databases and folders on a server. The Emanet guide
 * (guide.tsx) tells the whole story in plain words; this one shows the
 * commands, files and permissions. The words are in lib/i18n/guides/agent,
 * the commands here. Written from agent/src, lib/server and
 * lib/agent-protocol.ts: keep it in step with them.
 */

const SECTIONS = ["overview", "identity", "jobs", "database", "folder", "file", "open", "security", "source"] as const;
type SectionId = (typeof SECTIONS)[number];

// Prefixed: ids shared with the Emanet guide would get its film's Watch buttons.
const anchor = (id: SectionId) => `agent-${id}`;
const number = (id: SectionId) => String(SECTIONS.indexOf(id) + 1).padStart(2, "0");

/** A comment in a command block, in its own direction: the block itself is left-to-right. */
function Remark({ children }: { children: string }) {
  return (
    <Dim>
      # <bdi>{children}</bdi>
    </Dim>
  );
}

function TextTile({ text, hi }: { text: { title: string; points: string[] }; hi?: boolean }) {
  return (
    <Tile title={<Rich text={text.title} />} hi={hi}>
      {text.points.map((point) => (
        <p key={point}>
          <Rich text={point} />
        </p>
      ))}
    </Tile>
  );
}

export function AgentGuide({ appUrl, locale }: { appUrl: string; locale: Locale }) {
  const x = agentTextFor(locale);
  const section = (id: SectionId) => ({ id: anchor(id), n: number(id), label: x[id].label, title: x[id].title });
  const what = x.source.files;
  const sources: Array<[string, string]> = [
    ["agent/src/main.ts", what.main],
    ["agent/src/backup.ts", what.backup],
    ["agent/src/tools.ts", what.tools],
    ["agent/src/postgres.ts", what.postgres],
    ["agent/src/crypto.ts", what.crypto],
    ["agent/src/restore.ts", what.restore],
    ["lib/server/claim.ts", what.claim],
    ["lib/server/jobs.ts", what.jobs],
    ["lib/server/install-script.ts", what.install],
  ];

  return (
    <div lang={locale} dir={dirOf(locale)} className="@container animate-rise pb-6">
      <p className="max-w-3xl text-[1.0625rem] text-ink-2">
        <Rich text={x.intro} />
      </p>

      <nav aria-label={x.onThisPage} className="mt-6">
        <p className="px-1 pb-2 text-xs font-semibold tracking-[0.08em] text-ink-3 uppercase rtl:tracking-normal">
          {x.onThisPage}
        </p>
        <ol className="grid grid-cols-1 gap-2 @xl:grid-cols-2 @4xl:grid-cols-3">
          {SECTIONS.map((id) => (
            <li key={id}>
              <a
                href={`#${anchor(id)}`}
                className="press hover-surface flex h-full items-baseline gap-2.5 rounded-2xl bg-surface px-4 py-3 shadow-card"
              >
                <span className="num text-xs text-ink-3">{number(id)}</span>
                <span className="font-semibold">{x[id].nav}</span>
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <Section {...section("overview")} intro={<Rich text={x.overview.intro} />}>
        <PartsDiagram text={x.diagram} />
        <Note>
          <p>
            <Rich text={x.overview.note} />
          </p>
        </Note>
      </Section>

      <Section {...section("identity")} intro={<Rich text={x.identity.intro} />}>
        <Code>
          <Remark>{x.identity.codeOnce}</Remark>
          {`\ncurl -fsSL ${appUrl}/api/agent/v1/install.sh | sudo bash -s -- --token <install token>\n\n`}
          <Remark>{x.identity.codeAfter}</Remark>
          {`\nPOST ${appUrl}/api/agent/v1/jobs/claim\nAuthorization: Bearer <agent token>`}
        </Code>
        <Table
          head={x.identity.head}
          rows={[
            [<C key="p">/opt/emanet/agent.js</C>, <Rich key="t" text={x.identity.program} />],
            [<C key="p">/etc/emanet/agent.json</C>, <Rich key="t" text={x.identity.config} />],
            [x.identity.database, <Rich key="t" text={x.identity.databaseKeeps} />],
          ]}
        />
      </Section>

      <Section {...section("jobs")} intro={<Rich text={x.jobs.intro} />}>
        <Steps>
          <Step n={1} title={x.jobs.queued.title}>
            <p>
              <Rich text={x.jobs.queued.body} />
            </p>
          </Step>
          <Step n={2} title={x.jobs.claimed.title}>
            <p>
              <Rich text={x.jobs.claimed.body} />
            </p>
          </Step>
          <Step n={3} title={x.jobs.answer.title}>
            <Code>{`{ "job": {
    "kind": "BACKUP",
    "source": { "type": "MYSQL", "host": "127.0.0.1", "port": 3306,
                "user": "backup", "password": "…", "database": "shop" },
    "compressionLevel": 6,
    "encryption": { "passphrase": "…" }
} }`}</Code>
            <p>{x.jobs.answer.folder}</p>
            <Code>{`"source": { "type": "DIRECTORY", "path": "/var/www/shop/public", "excludes": [] }`}</Code>
          </Step>
          <Step n={4} title={x.jobs.reports.title}>
            <p>
              <Rich text={x.jobs.reports.body} />
            </p>
          </Step>
        </Steps>
      </Section>

      <Section {...section("database")} intro={<Rich text={x.database.intro} />}>
        <Sub>{x.database.mysql}</Sub>
        <Code>{`mysqldump --defaults-extra-file=/var/lib/emanet/tmp/emanet-<job>.cnf \\
  --single-transaction --quick --routines --events --triggers --hex-blob <database>`}</Code>
        <Sub>{x.database.postgres}</Sub>
        <Code>{`PGPASSFILE=/var/lib/emanet/tmp/emanet-<job>.pgpass \\
pg_dump --no-password --host 127.0.0.1 --port 5432 --username backup --dbname=<database> \\
  --format=plain --no-owner --no-privileges`}</Code>
        <Grid>
          <TextTile text={x.database.host} />
          <TextTile text={x.database.password} />
          <TextTile text={x.database.permissions} />
        </Grid>
      </Section>

      <Section {...section("folder")} intro={<Rich text={x.folder.intro} />}>
        <Code>{`tar -c -f - -C /var/www/shop/public --exclude=cache .`}</Code>
        <List>
          {x.folder.points.map((point) => (
            <li key={point}>
              <Rich text={point} />
            </li>
          ))}
        </List>
      </Section>

      <Section {...section("file")} intro={<Rich text={x.file.intro} />}>
        <Code>
          {x.file.flow.map((name, i) => (
            <span key={name}>
              {i > 0 && "  →  "}
              <bdi>{name}</bdi>
            </span>
          ))}
        </Code>
        <Grid>
          <TextTile text={x.file.encryption} />
          <TextTile text={x.file.upload} />
          <TextTile text={x.file.check} />
        </Grid>
        <Note tone="plain">
          <p>
            <Rich text={x.file.restore} />
          </p>
        </Note>
      </Section>

      <Section {...section("open")} intro={<Rich text={x.open.intro} />}>
        <Code>
          <Remark>{x.open.get}</Remark>
          {`\ncurl -fsSL ${appUrl}/api/agent/v1/agent.js -o agent.js\n\n`}
          <Remark>{x.open.unlock}</Remark>
          {`\nnode agent.js decrypt backup.tar.gz.enc --gunzip\n\n`}
          <Remark>{x.open.extract}</Remark>
          {`\nmkdir my-backup\ntar -xf backup.tar -C my-backup`}
        </Code>
        <p className="max-w-3xl text-ink-2">
          <Rich text={x.open.after} />
        </p>
        <Note tone="warn">
          <p>
            <Rich text={x.open.warn} />
          </p>
        </Note>
      </Section>

      <Section {...section("security")}>
        <Grid cols={2}>
          <TextTile text={x.security.dashboard} hi />
          <TextTile text={x.security.https} />
          <TextTile text={x.security.key} />
          <TextTile text={x.security.passphrase} />
        </Grid>
      </Section>

      <Section {...section("source")}>
        <Table
          head={x.source.head}
          rows={sources.map(([file, text]) => [<C key="f">{file}</C>, <Rich key="w" text={text} />])}
        />
      </Section>
    </div>
  );
}
