import type { ReactNode } from "react";
import { ArrowUpRight, CreditCard, Gift, HardDrive, Lightbulb, Timer, TriangleAlert } from "lucide-react";
import { Card, ButtonLink } from "@/components/ui";
import type { Dict } from "@/lib/i18n/dictionaries/en";
import { fmt } from "@/lib/i18n/config";
import type { GuideId, GuidesDict, StepText } from "@/lib/i18n/guides";
import { Rich } from "./rich";
import type { AnyGuideDef, GuideFacts } from "./types";

/** A provider's guide: what the free account gives, then each step with its screenshot. */
export function GuideView({
  id,
  def,
  g,
  t,
  locale,
  facts,
}: {
  id: GuideId;
  def: AnyGuideDef;
  g: GuidesDict;
  t: Dict;
  locale: string;
  facts: GuideFacts;
}) {
  const text = g.providers[id];
  const steps = text.steps as Record<string, StepText>;
  const list: AnyGuideDef["steps"][number][] = def.steps;

  return (
    <div className="animate-rise space-y-5">
      <Card>
        <p className="text-ink-2">
          <Rich text={text.intro} />
        </p>
        <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Fact icon={<Gift aria-hidden className="size-5" strokeWidth={1.75} />} label={g.freeLabel}>
            {text.free.amount}
          </Fact>
          <Fact icon={<CreditCard aria-hidden className="size-5" strokeWidth={1.75} />} label={g.cardLabel}>
            {text.free.card}
          </Fact>
          <Fact icon={<Timer aria-hidden className="size-5" strokeWidth={1.75} />} label={g.timeLabel}>
            {text.free.time}
          </Fact>
        </ul>
        <p className="mt-4 text-sm text-ink-2">
          <Rich text={text.free.note} />
        </p>
        <a
          href={def.signUpUrl}
          target="_blank"
          rel="noreferrer noopener"
          className="press mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-btn px-4 text-sm font-semibold text-btn-ink hover:opacity-90"
        >
          {fmt(g.openSite, { name: def.signUpName ?? text.name })}
          <ArrowUpRight aria-hidden className="size-4 rtl:-scale-x-100" />
        </a>
      </Card>

      <ol className="space-y-5">
        {list.map(({ key, Shot, extra }, index) => {
          const step = steps[key];
          return (
            <li key={key}>
              <Card className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink-3">{fmt(g.stepN, { n: index + 1 })}</p>
                  <h2 className="mt-0.5 text-lg font-semibold">{step.title}</h2>
                  <ol className="mt-3 space-y-2.5">
                    {step.points.map((point, i) => (
                      <li key={i} className="flex gap-3">
                        <span
                          aria-hidden
                          className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-mark text-xs font-bold text-mark-ink"
                        >
                          {i + 1}
                        </span>
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          <Rich text={point} />
                        </span>
                      </li>
                    ))}
                  </ol>
                  {step.tip && (
                    <Callout tone="tip">
                      <Rich text={step.tip} />
                    </Callout>
                  )}
                  {step.warn && (
                    <Callout tone="warn">
                      <Rich text={step.warn} />
                    </Callout>
                  )}
                  {extra && <div className="mt-4">{extra(g, facts)}</div>}
                </div>
                <Shot label={fmt(g.shotLabel, { title: step.title })} />
              </Card>
            </li>
          );
        })}

        <li>
          <Card>
            <p className="text-sm font-semibold text-ink-3">{fmt(g.stepN, { n: def.steps.length + 1 })}</p>
            <h2 className="mt-0.5 text-lg font-semibold">{g.connectTitle}</h2>
            <p className="mt-1 text-ink-2">
              <Rich text={fmt(g.connectBody, { storage: t.nav.storage, add: t.storage.add })} />
            </p>
            <dl className="mt-4 divide-y divide-line overflow-hidden rounded-2xl bg-surface-2">
              <MapRow label={t.storage.provider} value={t.storage.providers[def.provider]} />
              {id === "drive" ? (
                <>
                  <MapRow label={t.storage.folder} value={g.providers.drive.values.folder} example="Emanet backups" />
                  <MapRow label={t.storage.clientId} value={g.providers.drive.values.clientId} />
                  <MapRow label={t.storage.clientSecret} value={g.providers.drive.values.secret} />
                </>
              ) : (
                <BucketRows values={g.providers[id].values} example={def.example!} g={g} t={t} />
              )}
            </dl>
            {id === "drive" && (
              <>
                <Callout tone="tip">
                  <Rich text={fmt(g.providers.drive.values.after, { save: t.storage.saveConnect })} />
                </Callout>
                <Callout tone="warn">
                  <Rich text={g.providers.drive.values.blocked} />
                </Callout>
              </>
            )}
            {id === "other" && (
              <Callout tone="tip">
                <Rich text={g.otherTip} />
              </Callout>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <ButtonLink href={`/${locale}/storage`} size="sm">
                <HardDrive aria-hidden className="size-4" />
                {g.openStorage}
              </ButtonLink>
            </div>
          </Card>
        </li>
      </ol>
    </div>
  );
}

function BucketRows({
  values,
  example,
  g,
  t,
}: {
  values: GuidesDict["providers"]["b2"]["values"];
  example: NonNullable<AnyGuideDef["example"]>;
  g: GuidesDict;
  t: Dict;
}) {
  return (
    <>
      <MapRow label={t.storage.region} value={values.region} example={example.region} />
      <MapRow label={t.storage.endpoint} value={values.endpoint} example={example.endpoint} />
      <MapRow label={t.storage.bucket} value={values.bucket} example={example.bucket} />
      <MapRow label={t.storage.accessKeyId} value={values.keyId} example={example.keyId} />
      <MapRow label={t.storage.secretKey} value={values.secret} />
      <MapRow label={t.storage.pathStyle} value={example.pathStyle ? g.on : g.off} />
    </>
  );
}

function Fact({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-2xl bg-surface-2 px-4 py-3">
      <span className="text-ink-2">{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm text-ink-3">{label}</span>
        <span className="block font-semibold">{children}</span>
      </span>
    </li>
  );
}

function Callout({ tone, children }: { tone: "tip" | "warn"; children: ReactNode }) {
  const Icon = tone === "warn" ? TriangleAlert : Lightbulb;
  return (
    <p
      className={
        tone === "warn"
          ? "mt-4 flex gap-2.5 rounded-2xl bg-warn-soft px-4 py-3 text-sm text-ink"
          : "mt-4 flex gap-2.5 rounded-2xl bg-surface-2 px-4 py-3 text-sm text-ink-2"
      }
    >
      <Icon aria-hidden className={tone === "warn" ? "mt-0.5 size-4 shrink-0 text-warn" : "mt-0.5 size-4 shrink-0"} />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

function MapRow({ label, value, example }: { label: string; value: string; example?: string }) {
  return (
    <div className="grid grid-cols-1 gap-x-4 gap-y-0.5 px-4 py-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
      <dt className="font-semibold">{label}</dt>
      <dd className="min-w-0 text-ink-2">
        <Rich text={value} />
        {example && (
          <span className="mt-0.5 block">
            <code className="code text-ink-3">{example}</code>
          </span>
        )}
      </dd>
    </div>
  );
}
