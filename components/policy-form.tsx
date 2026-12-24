"use client";

import { MAX_STORAGES } from "@/lib/storages";
import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { KeyRound } from "lucide-react";
import type { RetentionMode, SourceType, TestFrequency } from "@/lib/generated/prisma/enums";
import { revealPassphraseAction, savePolicyAction } from "@/lib/actions/policies";
import { formatRun } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { cronFor, nextRuns, type Frequency } from "@/lib/schedule";
import type { PolicyInput } from "@/lib/server/policies";
import type { RetentionSnapshot } from "@/lib/server/retention";
import { errorText, haptic, run } from "@/components/app-events";
import { Field } from "@/components/field";
import { CodeBlock, Segmented, SelectField, SwitchRow, TextAreaField, useMounted } from "@/components/form";
import { RetentionPreview } from "@/components/retention-preview";
import { Sheet } from "@/components/sheet";
import { Button, Card } from "@/components/ui";

const FREQUENCIES: Frequency[] = ["DAILY", "WEEKLY", "MONTHLY", "CUSTOM"];
const SOURCES: SourceType[] = ["MYSQL", "POSTGRES", "DIRECTORY"];
/** Each database's usual port: switching between them swaps an untouched port. */
const PORTS: Record<Exclude<SourceType, "DIRECTORY">, string> = { MYSQL: "3306", POSTGRES: "5432" };
const RETENTION: RetentionMode[] = ["TIERED", "DAYS", "COUNT", "LATEST"];
const TESTS: TestFrequency[] = ["OFF", "WEEKLY", "MONTHLY"];
/** Makes an account that can only touch the temporary databases. */
const TEST_ACCOUNT: Record<Exclude<SourceType, "DIRECTORY">, string> = {
  MYSQL:
    "CREATE USER 'emanet_test'@'localhost' IDENTIFIED BY 'a-long-password';\nGRANT ALL PRIVILEGES ON `emanet\\_test\\_%`.* TO 'emanet_test'@'localhost';",
  POSTGRES: "CREATE ROLE emanet_test LOGIN CREATEDB PASSWORD 'a-long-password';",
};
/** Makes an account that can read every database, and change nothing. */
const ALL_ACCOUNT: Record<Exclude<SourceType, "DIRECTORY">, string> = {
  MYSQL:
    "CREATE USER 'emanet_backup'@'localhost' IDENTIFIED BY 'a-long-password';\nGRANT SELECT, SHOW VIEW, TRIGGER, EVENT, LOCK TABLES ON *.* TO 'emanet_backup'@'localhost';\n-- MySQL 8 (not MariaDB), for stored procedures:\nGRANT SHOW_ROUTINE ON *.* TO 'emanet_backup'@'localhost';",
  POSTGRES: "-- PostgreSQL 14 or newer:\nCREATE ROLE emanet_backup LOGIN PASSWORD 'a-long-password';\nGRANT pg_read_all_data TO emanet_backup;",
};
const SCOPES = ["ONE", "ALL"] as const;
const LEVELS = ["1", "6", "9"] as const;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      <div className="space-y-4">{children}</div>
    </Card>
  );
}

export function PolicyForm({
  policyId,
  initial,
  hasDbPassword,
  hasPassphrase,
  hasTestDbPassword,
  servers,
  storage,
  timezones,
  snapshot,
}: {
  /** null: a new policy. */
  policyId: string | null;
  initial: PolicyInput;
  hasDbPassword: boolean;
  hasPassphrase: boolean;
  hasTestDbPassword: boolean;
  servers: Array<{ id: string; name: string }>;
  storage: Array<{ id: string; name: string; bucket: string }>;
  timezones: string[];
  /** The backups there are now, to preview the keep rule on; null for a new policy. */
  snapshot: RetentionSnapshot | null;
}) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const mounted = useMounted();
  const [values, setValues] = useState<PolicyInput>(initial);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<{ id: string; passphrase: string } | null>(null);

  const set = <K extends keyof PolicyInput>(key: K, value: PolicyInput[K]) =>
    setValues((current) => ({ ...current, [key]: value }));
  const errorFor = (field: string) => (error?.field === field ? error.message : undefined);
  const detailHref = (id: string) => `/${locale}/backups/${id}`;

  const upcoming = useMemo(() => {
    if (!mounted) return [];
    const cron = cronFor(values);
    return cron ? nextRuns(cron, values.timezone, 3) : [];
  }, [mounted, values]);

  const { retentionMode, retentionValue, keepDaily, keepWeekly, keepMonthly, timezone, storageId, extraStorageIds } = values;
  const rule = useMemo(
    () => ({ retentionMode, retentionValue, keepDaily, keepWeekly, keepMonthly, timezone }),
    [retentionMode, retentionValue, keepDaily, keepWeekly, keepMonthly, timezone],
  );
  const storageIds = useMemo(() => [storageId, ...extraStorageIds], [storageId, extraStorageIds]);

  const save = async () => {
    setPending(true);
    setError(null);
    const result = await run(() => savePolicyAction(policyId, values));
    setPending(false);
    if (!result.ok) {
      const message = errorText(t, result);
      setError({ field: result.field, message });
      toast.error(message);
      // Bring the field with the error into view.
      requestAnimationFrame(() =>
        document.querySelector('[aria-invalid="true"]')?.scrollIntoView({ behavior: "smooth", block: "center" }),
      );
      return;
    }
    haptic();
    if (result.data.passphrase) {
      setSaved({ id: result.data.id, passphrase: result.data.passphrase });
      return;
    }
    toast.success(t.common.saved);
    router.push(detailHref(result.data.id));
  };

  const database = values.sourceType === "DIRECTORY" ? null : values.sourceType;
  const pickSource = (next: SourceType) =>
    setValues((current) => {
      const usual = Object.values(PORTS);
      const port = next !== "DIRECTORY" && (!current.dbPort || usual.includes(current.dbPort)) ? PORTS[next] : current.dbPort;
      return { ...current, sourceType: next, dbPort: port };
    });

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      className="grid animate-rise grid-cols-1 items-start gap-5 lg:grid-cols-2"
    >
      <div className="space-y-5">
        <Section title={t.backups.sectionWhat}>
          <Field
            label={t.backups.name}
            placeholder={t.backups.namePlaceholder}
            value={values.name}
            onChange={(e) => set("name", e.target.value)}
            error={errorFor("name")}
          />
          <Segmented
            label={t.backups.sourceType}
            value={values.sourceType}
            options={SOURCES.map((s) => ({ value: s, label: t.backups.sourceShort[s] }))}
            onChange={pickSource}
          />
          {database ? (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Field
                  className="col-span-2"
                  label={t.backups.dbHost}
                  ltr
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="127.0.0.1"
                  value={values.dbHost}
                  onChange={(e) => set("dbHost", e.target.value)}
                  error={errorFor("dbHost")}
                />
                <Field
                  label={t.backups.dbPort}
                  ltr
                  inputMode="numeric"
                  placeholder={PORTS[database]}
                  value={values.dbPort}
                  onChange={(e) => set("dbPort", e.target.value.replace(/\D/g, ""))}
                  error={errorFor("dbPort")}
                />
              </div>
              <Segmented
                label={t.backups.scope}
                value={values.allDatabases ? "ALL" : "ONE"}
                options={SCOPES.map((scope) => ({ value: scope, label: t.backups.scopes[scope] }))}
                onChange={(scope) => set("allDatabases", scope === "ALL")}
              />
              {values.allDatabases ? (
                <>
                  <p className="px-1 text-sm text-ink-3">{t.backups.allHint}</p>
                  <TextAreaField
                    label={t.backups.dbExcludes}
                    ltr
                    spellCheck={false}
                    placeholder={"test_*"}
                    hint={t.backups.dbExcludesHint}
                    value={values.dbExcludes}
                    onChange={(e) => set("dbExcludes", e.target.value)}
                    error={errorFor("dbExcludes")}
                  />
                </>
              ) : (
                <Field
                  label={t.backups.dbName}
                  ltr
                  autoCapitalize="none"
                  spellCheck={false}
                  hint={database === "POSTGRES" ? t.backups.dbHintPostgres : t.backups.dbHint}
                  value={values.dbName}
                  onChange={(e) => set("dbName", e.target.value)}
                  error={errorFor("dbName")}
                />
              )}
              <Field
                label={t.backups.dbUser}
                ltr
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                value={values.dbUser}
                onChange={(e) => set("dbUser", e.target.value)}
                error={errorFor("dbUser")}
              />
              <Field
                label={t.backups.dbPassword}
                type="password"
                ltr
                autoComplete="new-password"
                hint={hasDbPassword ? t.backups.dbPasswordKeep : undefined}
                value={values.dbPassword}
                onChange={(e) => set("dbPassword", e.target.value)}
                error={errorFor("dbPassword")}
              />
              {values.allDatabases && (
                <div>
                  <p className="mb-1.5 px-1 text-sm text-ink-3">{t.backups.allAccountHow}</p>
                  <CodeBlock value={ALL_ACCOUNT[database]} label={t.backups.allAccountHow} multiline />
                </div>
              )}
            </>
          ) : (
            <>
              <Field
                label={t.backups.sourcePath}
                ltr
                autoCapitalize="none"
                spellCheck={false}
                placeholder={t.backups.sourcePathPlaceholder}
                value={values.sourcePath}
                onChange={(e) => set("sourcePath", e.target.value)}
                error={errorFor("sourcePath")}
              />
              <TextAreaField
                label={t.backups.excludes}
                ltr
                spellCheck={false}
                placeholder={"cache/\n*.log"}
                hint={t.backups.excludesHint}
                value={values.excludes}
                onChange={(e) => set("excludes", e.target.value)}
                error={errorFor("excludes")}
              />
            </>
          )}
        </Section>

        <Section title={t.backups.sectionWhere}>
          <SelectField
            label={t.backups.server}
            placeholder={t.backups.choose}
            value={values.serverId}
            onChange={(e) => set("serverId", e.target.value)}
            options={servers.map((s) => ({ value: s.id, label: s.name }))}
            error={errorFor("serverId")}
          />
          <SelectField
            label={t.backups.storage}
            placeholder={t.backups.choose}
            value={values.storageId}
            onChange={(e) =>
              setValues((current) => ({
                ...current,
                storageId: e.target.value,
                extraStorageIds: current.extraStorageIds.filter((id) => id !== e.target.value),
              }))
            }
            options={storage.map((s) => ({ value: s.id, label: `${s.name} · ${s.bucket}` }))}
            error={errorFor("storageId")}
          />
          {/* One more than chosen, as long as there is a storage left to choose. */}
          {Array.from({ length: Math.min(values.extraStorageIds.length + 1, storage.length - 1, MAX_STORAGES - 1) }, (_, index) => (
            <SelectField
              key={index}
              label={fmt(t.backups.extraStorage, { n: index + 2 })}
              hint={index === 0 ? t.backups.extraStorageHint : undefined}
              value={values.extraStorageIds[index] ?? ""}
              onChange={(e) => {
                const ids = [...values.extraStorageIds];
                ids.splice(index, 1, ...(e.target.value ? [e.target.value] : []));
                set("extraStorageIds", ids);
              }}
              options={[
                { value: "", label: t.backups.extraStorageNone },
                ...storage
                  .filter((s) => s.id !== values.storageId && !values.extraStorageIds.some((id, other) => id === s.id && other !== index))
                  .map((s) => ({ value: s.id, label: `${s.name} · ${s.bucket}` })),
              ]}
              error={errorFor(`extraStorageIds.${index}`)}
            />
          ))}
        </Section>

        <Section title={t.backups.sectionProtect}>
          <Segmented
            label={t.backups.compression}
            value={String(values.compressionLevel) as (typeof LEVELS)[number]}
            options={LEVELS.map((level) => ({ value: level, label: t.backups.compressionLevels[level] }))}
            onChange={(level) => set("compressionLevel", Number(level))}
          />
          <SwitchRow
            label={t.backups.encrypt}
            hint={hasPassphrase ? `${t.backups.encryptHint} ${t.backups.encryptKept}` : t.backups.encryptHint}
            checked={values.encrypt}
            onChange={(checked) => set("encrypt", checked)}
          />
        </Section>

        <Section title={t.backups.testTitle}>
          <Segmented
            label={t.backups.testHow}
            value={values.testEvery}
            options={TESTS.map((every) => ({ value: every, label: t.backups.testEvery[every] }))}
            onChange={(every) => set("testEvery", every)}
          />
          <p className="px-1 text-sm text-ink-3">{t.backups.testHint}</p>
          {database && values.testEvery !== "OFF" && (
            <>
              <Field
                label={t.backups.testDbUser}
                ltr
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                hint={t.backups.testDbUserHint}
                value={values.testDbUser}
                onChange={(e) => set("testDbUser", e.target.value)}
                error={errorFor("testDbUser")}
              />
              {values.testDbUser.trim() !== "" && (
                <Field
                  label={t.backups.dbPassword}
                  type="password"
                  ltr
                  autoComplete="new-password"
                  hint={hasTestDbPassword && values.testDbUser.trim() === initial.testDbUser ? t.backups.dbPasswordKeep : undefined}
                  value={values.testDbPassword}
                  onChange={(e) => set("testDbPassword", e.target.value)}
                  error={errorFor("testDbPassword")}
                />
              )}
              <div>
                <p className="mb-1.5 px-1 text-sm text-ink-3">{t.backups.testAccountHow}</p>
                <CodeBlock value={TEST_ACCOUNT[database]} label={t.backups.testAccountHow} multiline />
              </div>
            </>
          )}
        </Section>
      </div>

      <div className="space-y-5">
        <Section title={t.backups.sectionWhen}>
          <Segmented
            label={t.backups.frequency}
            value={values.frequency}
            columns={2}
            options={FREQUENCIES.map((f) => ({ value: f, label: t.backups.frequencies[f] }))}
            onChange={(f) => set("frequency", f)}
          />
          {values.frequency === "CUSTOM" ? (
            <Field
              label={t.backups.cron}
              ltr
              autoCapitalize="none"
              spellCheck={false}
              placeholder="30 3 * * 1-5"
              hint={t.backups.cronHint}
              value={values.cron}
              onChange={(e) => set("cron", e.target.value)}
              error={errorFor("cron")}
            />
          ) : (
            <div className={values.frequency === "DAILY" ? "" : "grid grid-cols-2 gap-3"}>
              <Field
                label={t.backups.time}
                type="time"
                ltr
                value={values.time}
                onChange={(e) => set("time", e.target.value)}
                error={errorFor("time")}
              />
              {values.frequency === "WEEKLY" && (
                <SelectField
                  label={t.backups.weekday}
                  value={String(values.weekday)}
                  onChange={(e) => set("weekday", Number(e.target.value))}
                  options={t.backups.weekdays.map((day, i) => ({ value: String(i), label: day }))}
                />
              )}
              {values.frequency === "MONTHLY" && (
                <SelectField
                  label={t.backups.monthDay}
                  value={String(values.monthDay)}
                  onChange={(e) => set("monthDay", Number(e.target.value))}
                  options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))}
                />
              )}
            </div>
          )}
          <SelectField
            label={t.backups.timezone}
            value={values.timezone}
            onChange={(e) => set("timezone", e.target.value)}
            options={timezones.map((zone) => ({ value: zone, label: zone.replaceAll("_", " ") }))}
            error={errorFor("timezone")}
          />
          <div className="rounded-2xl bg-surface-2 px-4 py-3">
            <p className="text-sm font-medium text-ink-2">{t.backups.nextRuns}</p>
            {upcoming.length > 0 ? (
              <ul className="mt-1 space-y-0.5 font-semibold">
                {upcoming.map((date) => (
                  <li key={date.getTime()}>{formatRun(t, date, values.timezone)}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-ink-3">{mounted ? t.backups.noNextRuns : "…"}</p>
            )}
          </div>
        </Section>

        <Section title={t.backups.sectionKeep}>
          <Segmented
            label={t.backups.retentionMode}
            value={values.retentionMode}
            columns={1}
            options={RETENTION.map((mode) => ({ value: mode, label: t.backups.retentionModes[mode] }))}
            onChange={(mode) => {
              set("retentionMode", mode);
              if (mode === "DAYS" && values.retentionMode !== "DAYS") set("retentionValue", 30);
              if (mode === "COUNT" && values.retentionMode !== "COUNT") set("retentionValue", 7);
            }}
          />
          {values.retentionMode === "TIERED" && (
            <div>
              <div className="grid grid-cols-3 gap-3">
                {(["keepDaily", "keepWeekly", "keepMonthly"] as const).map((field) => (
                  <Field
                    key={field}
                    label={t.backups[field]}
                    ltr
                    inputMode="numeric"
                    value={String(values[field])}
                    onChange={(e) => set(field, Number(e.target.value.replace(/\D/g, "") || 0))}
                    error={errorFor(field)}
                  />
                ))}
              </div>
              <p className="mt-2 px-1 text-sm text-ink-3">{t.backups.tieredHint}</p>
            </div>
          )}
          {(values.retentionMode === "DAYS" || values.retentionMode === "COUNT") && (
            <Field
              label={values.retentionMode === "DAYS" ? t.backups.retentionDays : t.backups.retentionCount}
              ltr
              inputMode="numeric"
              value={String(values.retentionValue)}
              onChange={(e) => set("retentionValue", Number(e.target.value.replace(/\D/g, "") || 0))}
              error={errorFor("retentionValue")}
            />
          )}
          <SwitchRow
            label={t.backups.autoClean}
            hint={t.backups.autoCleanHint}
            checked={values.autoClean}
            onChange={(checked) => set("autoClean", checked)}
          />
          {snapshot && <RetentionPreview rule={rule} storageIds={storageIds} autoClean={values.autoClean} snapshot={snapshot} />}
        </Section>

        {error && !error.field && (
          <p role="alert" className="rounded-2xl bg-neg-soft px-4 py-3 text-sm text-neg">
            {error.message}
          </p>
        )}
        <Button type="submit" size="lg" block loading={pending}>
          {policyId ? t.common.save : t.backups.create}
        </Button>
      </div>

      <PassphraseSheet
        open={saved !== null}
        name={values.name}
        passphrase={saved?.passphrase ?? ""}
        onDone={() => saved && router.push(detailHref(saved.id))}
      />
    </form>
  );
}

/** Shown once, right after a passphrase is made. Closing it counts as "saved". */
function PassphraseSheet({
  open,
  name,
  passphrase,
  onDone,
}: {
  open: boolean;
  name: string;
  passphrase: string;
  onDone: () => void;
}) {
  const { t } = useI18n();
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => !next && onDone()}
      title={t.backups.passphraseTitle}
      description={fmt(t.backups.passphraseBody, { name })}
      footer={
        <Button size="lg" block onClick={onDone}>
          {t.backups.passphraseDone}
        </Button>
      }
    >
      <div className="flex items-center gap-3 pb-1">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-gold text-gold-ink">
          <KeyRound aria-hidden className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <CodeBlock value={passphrase} label={t.backups.passphraseTitle} />
        </div>
      </div>
    </Sheet>
  );
}

/** "Show passphrase": the account password first, then the passphrase. */
export function RevealPassphrase({ policyId, name }: { policyId: string; name: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [passphrase, setPassphrase] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);

  const reveal = async () => {
    setPending(true);
    setError(undefined);
    const result = await run(() => revealPassphraseAction(policyId, password));
    setPending(false);
    if (!result.ok) return setError(errorText(t, result));
    setPassphrase(result.data.passphrase);
    setPassword("");
  };

  return (
    <>
      <Button variant="soft" size="sm" onClick={() => setOpen(true)}>
        <KeyRound aria-hidden className="size-4" />
        {t.backups.reveal}
      </Button>
      <Sheet
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            // Forget it as soon as the sheet closes.
            setPassphrase(null);
            setPassword("");
            setError(undefined);
          }
        }}
        title={t.backups.reveal}
        description={passphrase ? fmt(t.backups.passphraseBody, { name }) : fmt(t.backups.revealBody, { name })}
        footer={
          passphrase ? (
            <Button size="lg" block variant="soft" onClick={() => setOpen(false)}>
              {t.common.close}
            </Button>
          ) : (
            <Button size="lg" block loading={pending} onClick={reveal}>
              {t.backups.revealButton}
            </Button>
          )
        }
      >
        {passphrase ? (
          <CodeBlock value={passphrase} label={t.backups.passphraseTitle} />
        ) : (
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void reveal();
            }}
          >
            <Field
              label={t.auth.password}
              type="password"
              ltr
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={error}
            />
          </form>
        )}
      </Sheet>
    </>
  );
}
