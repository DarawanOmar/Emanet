import type { ReactNode } from "react";
import en, { type AgentText } from "@/lib/i18n/guides/agent/en";

/**
 * The guide's two drawings, in the palette's colours so they follow light,
 * dark and every palette. Gold-deep is the backup data itself; grey lines
 * are requests (solid) and their answers (dashed).
 */

const box = "fill-surface stroke-line";
const hi = "fill-gold/25 stroke-gold";
const store = "fill-surface stroke-gold-deep";
const group = "fill-paper stroke-ink-3";
const title = "fill-ink text-[16px] font-semibold";
const small = "fill-ink-3 text-[12.5px]";
const caps = "fill-ink-3 text-[11.5px] font-semibold tracking-[0.08em] uppercase rtl:tracking-normal";
// Labels sit on lines: a halo in the card's colour keeps them readable.
const label = "fill-ink-2 text-[13px] stroke-surface [paint-order:stroke] [stroke-linejoin:round]";
const dataLabel = "fill-ink text-[13px] font-semibold stroke-surface [paint-order:stroke] [stroke-linejoin:round]";
const noteLabel = "fill-ink-2 text-[13px] stroke-surface-2 [paint-order:stroke] [stroke-linejoin:round]";
const line = "fill-none stroke-ink-3";
const data = "fill-none stroke-gold-deep";

function Arrows({ id }: { id: string }) {
  return (
    <defs>
      <marker
        id={`${id}-ah`}
        viewBox="0 0 10 10"
        refX="9"
        refY="5"
        markerWidth="10"
        markerHeight="10"
        markerUnits="userSpaceOnUse"
        orient="auto-start-reverse"
      >
        <path d="M0 0.5L10 5L0 9.5z" className="fill-ink-3" />
      </marker>
      <marker
        id={`${id}-ahd`}
        viewBox="0 0 10 10"
        refX="8"
        refY="5"
        markerWidth="13"
        markerHeight="13"
        markerUnits="userSpaceOnUse"
        orient="auto-start-reverse"
      >
        <path d="M0 0.5L10 5L0 9.5z" className="fill-gold-deep" />
      </marker>
    </defs>
  );
}

type DiagramText = AgentText["diagram"];

function Figure({
  children,
  legend,
  text = en.diagram,
}: {
  children: ReactNode;
  legend: string;
  text?: DiagramText;
}) {
  return (
    <figure className="rounded-3xl bg-surface p-4 shadow-card sm:p-5">
      <div dir="ltr" className="overflow-x-auto">
        <div className="mx-auto min-w-[45rem] max-w-[60rem]">{children}</div>
      </div>
      <figcaption className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 px-1 text-sm text-ink-3">
        <span className="inline-flex items-center gap-2">
          <i aria-hidden className="inline-block w-6 border-t-2 border-ink-3" />
          {text.legendRequest}
        </span>
        <span className="inline-flex items-center gap-2">
          <i aria-hidden className="inline-block w-6 border-t-2 border-dashed border-ink-3" />
          {text.legendAnswer}
        </span>
        <span className="inline-flex items-center gap-2">
          <i aria-hidden className="inline-block w-6 border-t-[3px] border-gold-deep" />
          {legend}
        </span>
        <span className="@2xl:hidden">{text.scroll}</span>
      </figcaption>
    </figure>
  );
}

/** Who talks to whom: the browser, the app's server, your server, the bucket and email. */
export function PartsDiagram({ text = en.diagram }: { text?: DiagramText }) {
  const ah = "url(#eg1-ah)";
  const ahd = "url(#eg1-ahd)";
  return (
    <Figure legend={text.legendData} text={text}>
      <svg viewBox="0 0 960 556" role="img" aria-labelledby="eg1-title eg1-desc" className="block h-auto w-full [&_text]:[unicode-bidi:plaintext]">
        <title id="eg1-title">{text.title}</title>
        <desc id="eg1-desc">{text.desc}</desc>
        <Arrows id="eg1" />

        {/* You */}
        <rect className={box} strokeWidth={1.5} x="430" y="14" width="260" height="60" rx="14" />
        <text className={title} x="560" y="40" textAnchor="middle">
          {text.you}
        </text>
        <text className={small} x="560" y="60" textAnchor="middle">
          {text.youSub}
        </text>
        <path className={line} strokeWidth={1.6} d="M560 74V162" markerEnd={ah} />

        {/* Your server */}
        <rect className={group} strokeWidth={1.25} strokeDasharray="5 5" x="20" y="124" width="300" height="252" rx="20" />
        <text className={caps} x="40" y="150">
          {text.vps}
        </text>
        <rect className={hi} strokeWidth={1.5} x="40" y="164" width="260" height="62" rx="12" />
        <text className={title} x="170" y="190" textAnchor="middle">
          {text.agent}
        </text>
        <text className={small} x="170" y="210" textAnchor="middle">
          {text.agentSub}
        </text>
        <rect className={box} strokeWidth={1.5} x="40" y="264" width="260" height="70" rx="12" />
        <text className={title} x="170" y="293" textAnchor="middle">
          {text.data}
        </text>
        <text className={small} x="170" y="314" textAnchor="middle">
          {text.dataSub}
        </text>
        <path className={line} strokeWidth={1.6} d="M170 264V228" markerEnd={ah} />
        <text className={label} strokeWidth={6} x="180" y="251">
          dump / tar
        </text>
        <text className={small} x="170" y="361" textAnchor="middle">
          {text.noPorts}
        </text>

        {/* Agent ⇄ app */}
        <path className={line} strokeWidth={1.6} d="M300 184H418" markerEnd={ah} />
        <text className={label} strokeWidth={6} x="359" y="174" textAnchor="middle">
          {text.asks}
        </text>
        <path className={line} strokeWidth={1.6} strokeDasharray="5 4" d="M420 206H302" markerEnd={ah} />
        <text className={label} strokeWidth={6} x="359" y="226" textAnchor="middle">
          {text.answers}
        </text>

        {/* The app's server */}
        <rect className={group} strokeWidth={1.25} strokeDasharray="5 5" x="400" y="124" width="320" height="252" rx="20" />
        <text className={caps} x="418" y="150">
          {text.appServer}
        </text>
        <rect className={hi} strokeWidth={1.5} x="420" y="164" width="280" height="62" rx="12" />
        <text className={title} x="560" y="190" textAnchor="middle">
          {text.web}
        </text>
        <text className={small} x="560" y="210" textAnchor="middle">
          {text.webSub}
        </text>
        <rect className={box} strokeWidth={1.5} x="420" y="246" width="130" height="110" rx="12" />
        <text className={title} x="485" y="284" textAnchor="middle">
          MySQL
        </text>
        <text className={small} x="485" y="305" textAnchor="middle">
          {text.mysqlSub[0]}
        </text>
        <text className={small} x="485" y="322" textAnchor="middle">
          {text.mysqlSub[1]}
        </text>
        <rect className={box} strokeWidth={1.5} x="570" y="246" width="130" height="110" rx="12" />
        <text className={title} x="635" y="284" textAnchor="middle">
          {text.worker}
        </text>
        <text className={small} x="635" y="305" textAnchor="middle">
          {text.workerSub[0]}
        </text>
        <text className={small} x="635" y="322" textAnchor="middle">
          {text.workerSub[1]}
        </text>
        <path className={line} strokeWidth={1.6} d="M485 226V246" />
        <path className={line} strokeWidth={1.6} d="M550 301H570" />

        {/* Email */}
        <rect className={box} strokeWidth={1.5} x="790" y="262" width="150" height="78" rx="12" />
        <text className={title} x="865" y="294" textAnchor="middle">
          {text.email}
        </text>
        <text className={small} x="865" y="315" textAnchor="middle">
          {text.emailSub}
        </text>
        <path className={line} strokeWidth={1.6} d="M700 301H788" markerEnd={ah} />
        <text className={label} strokeWidth={6} x="744" y="291" textAnchor="middle">
          {text.sends}
        </text>

        {/* The bucket */}
        <rect className={store} strokeWidth={2} x="200" y="456" width="560" height="84" rx="16" />
        <text className={title} x="480" y="489" textAnchor="middle">
          {text.bucket}
        </text>
        <text className={small} x="480" y="513" textAnchor="middle">
          {text.bucketSub}
        </text>
        <path className={data} strokeWidth={3} d="M170 378V498H196" markerStart={ahd} markerEnd={ahd} />
        <text className={dataLabel} strokeWidth={6} x="184" y="414">
          {text.files[0]}
        </text>
        <text className={dataLabel} strokeWidth={6} x="184" y="432">
          {text.files[1]}
        </text>
        <path className={line} strokeWidth={1.6} d="M560 376V452" markerEnd={ah} />
        <text className={label} strokeWidth={6} x="574" y="408">
          {text.manages[0]}
        </text>
        <text className={label} strokeWidth={6} x="574" y="426">
          {text.manages[1]}
        </text>
      </svg>
    </Figure>
  );
}

/** One message between two of the three lifelines (agent 150, app 480, bucket 810). */
function Msg({
  from,
  to,
  y,
  text,
  answer,
  bold,
  at,
}: {
  from: number;
  to: number;
  y: number;
  text: string;
  answer?: boolean;
  bold?: boolean;
  /** Where the label is centred, when the middle of the line falls on a lifeline. */
  at?: number;
}) {
  const end = to > from ? to - 2 : to + 2;
  return (
    <>
      <path
        className={bold ? data : line}
        strokeWidth={bold ? 3 : 1.6}
        strokeDasharray={answer ? "5 4" : undefined}
        d={`M${from} ${y}H${bold ? end - 2 : end}`}
        markerEnd={bold ? "url(#eg2-ahd)" : "url(#eg2-ah)"}
      />
      <text
        className={bold ? dataLabel : label}
        strokeWidth={6}
        x={at ?? (from + to) / 2}
        y={y - (bold ? 10 : 8)}
        textAnchor="middle"
      >
        {text}
      </text>
    </>
  );
}

function NoteBox({ x, y, width, lines }: { x: number; y: number; width: number; lines: string[] }) {
  const height = lines.length === 1 ? 44 : 62;
  return (
    <>
      <rect className="fill-surface-2 stroke-line" x={x} y={y} width={width} height={height} rx="10" />
      {lines.map((text, i) => (
        <text
          key={text}
          className={noteLabel}
          strokeWidth={6}
          x={x + width / 2}
          y={lines.length === 1 ? y + 27 : y + 26 + i * 21}
          textAnchor="middle"
        >
          {text}
        </text>
      ))}
    </>
  );
}

/** A backup as a conversation between the agent, the app and the bucket. */
export function BackupDiagram() {
  const [agent, app, bucket] = [150, 480, 810];
  return (
    <Figure legend="the backup data itself">
      <svg viewBox="0 0 960 872" role="img" aria-labelledby="eg2-title eg2-desc" className="block h-auto w-full">
        <title id="eg2-title">A backup as a conversation between the agent, the app and the bucket</title>
        <desc id="eg2-desc">
          The agent claims a job and gets the backup settings. It makes the backup file on the server, reports
          progress, and asks to upload. The app starts a multipart upload in the bucket and gives the agent one signed
          link per part. The agent uploads the parts straight to the bucket and gets a receipt for each, sends the
          receipts to the app, and the app joins the parts, checks the file&apos;s size and ETag, and marks the backup
          verified.
        </desc>
        <Arrows id="eg2" />

        <rect className={hi} strokeWidth={1.5} x="40" y="14" width="220" height="58" rx="12" />
        <text className={title} x={agent} y="40" textAnchor="middle">
          Agent
        </text>
        <text className={small} x={agent} y="60" textAnchor="middle">
          on your server
        </text>
        <rect className={hi} strokeWidth={1.5} x="370" y="14" width="220" height="58" rx="12" />
        <text className={title} x={app} y="40" textAnchor="middle">
          App
        </text>
        <text className={small} x={app} y="60" textAnchor="middle">
          web app + its database
        </text>
        <rect className={store} strokeWidth={2} x="700" y="14" width="220" height="58" rx="12" />
        <text className={title} x={bucket} y="40" textAnchor="middle">
          Bucket
        </text>
        <text className={small} x={bucket} y="60" textAnchor="middle">
          B2 / S3 / R2 …
        </text>
        <path className="stroke-line" strokeWidth={1.5} strokeDasharray="3 5" d="M150 72V860M480 72V860M810 72V860" />

        <Msg from={agent} to={app} y={112} text="claim: any work for me?" />
        <Msg from={app} to={agent} y={150} text="a backup job: source, settings, passphrase" answer />
        <NoteBox x={56} y={172} width={188} lines={["dump → gzip → encrypt", "temp file + SHA-256"]} />

        <Msg from={agent} to={app} y={270} text="events: stage, progress, log (every 2 s)" />
        <Msg from={app} to={agent} y={306} text="keep going (or: cancel)" answer />

        <Msg from={agent} to={app} y={356} text="upload: size, SHA-256, MD5 of each part" />
        <Msg from={app} to={bucket} y={396} text="start a multipart upload" />
        <Msg from={app} to={agent} y={436} text="one signed link per part (12 h)" answer />

        <Msg from={agent} to={bucket} y={486} text="PUT each part with its MD5, 3 at a time" bold at={315} />
        <Msg from={bucket} to={agent} y={524} text="a receipt (ETag) for each part" answer at={645} />

        <Msg from={agent} to={app} y={574} text="complete: here are the receipts" />
        <Msg from={app} to={bucket} y={614} text="join the parts, then show me the file" />
        <Msg from={bucket} to={app} y={652} text="its size and ETag" answer />
        <NoteBox x={376} y={676} width={208} lines={["compare: all match?", "VERIFIED · run SUCCEEDED"]} />

        <Msg from={app} to={agent} y={774} text="verified" answer />
        <NoteBox x={56} y={796} width={188} lines={["deletes the temp file"]} />
      </svg>
    </Figure>
  );
}
