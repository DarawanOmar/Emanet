"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArchiveRestore, Check, Download, FlaskConical, TriangleAlert } from "lucide-react";
import type { RestoreMode, SourceType } from "@/lib/generated/prisma/enums";
import { downloadBackupAction, startRestoreAction } from "@/lib/actions/restore";
import { fmt } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { Field } from "@/components/field";
import { SelectField } from "@/components/form";
import { Button, Card, cx } from "@/components/ui";

const MODES: RestoreMode[] = ["NEW_TARGET", "OVERWRITE", "TEST"];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="mb-4 text-lg font-semibold">{title}</h2>
      <div className="space-y-4">{children}</div>
    </Card>
  );
}

/**
 * A choice where each option needs its consequence beside it: stacked cards
 * with a title and a line under it, never cut short. A radio group: arrow
 * keys move between options.
 */
function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; title: string; hint?: string }>;
  onChange: (value: T) => void;
}) {
  const id = useId();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (event: KeyboardEvent, index: number) => {
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + options.length) % options.length;
    refs.current[next]?.focus();
    onChange(options[next].value);
  };
  return (
    <div>
      <p id={id} className="mb-1.5 px-1 text-sm font-medium text-ink-2">
        {label}
      </p>
      <div role="radiogroup" aria-labelledby={id} className="space-y-2">
        {options.map((option, index) => {
          const active = option.value === value;
          return (
            <button
              key={option.value}
              ref={(el) => {
                refs.current[index] = el;
              }}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              onKeyDown={(event) => move(event, index)}
              onClick={() => {
                if (active) return;
                haptic();
                onChange(option.value);
              }}
              className={cx(
                "press flex w-full items-start gap-3 rounded-2xl px-4 py-3 text-start",
                active ? "bg-btn text-btn-ink" : "bg-surface-2 text-ink hover:bg-line",
              )}
            >
              <span
                aria-hidden
                className={cx(
                  "mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border-2",
                  active ? "border-btn-ink bg-btn-ink text-btn" : "border-ink-3",
                )}
              >
                {active && <Check className="size-3" strokeWidth={3.5} />}
              </span>
              <span className="min-w-0">
                <span className="block font-semibold [overflow-wrap:anywhere]">{option.title}</span>
                {option.hint && (
                  <span className={cx("mt-0.5 block text-sm", active ? "opacity-80" : "text-ink-2")}>{option.hint}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export type RestoreServer = { id: string; name: string; agentVersion: string | null; connected: boolean; canRestore: boolean };

/**
 * Where a backup goes and how: a server, a mode (copy / replace / test), the
 * new name, a typed confirmation before replacing, and for a database the account.
 */
export function RestoreForm({
  artifactId,
  source,
  sourceKnown,
  policyUser,
  policyServerId,
  servers,
  defaultTarget,
}: {
  artifactId: string;
  source: { type: SourceType; name: string; excludes: string[] };
  /** False: nobody can tell any more what this backup's original was, so it can't be replaced. */
  sourceKnown: boolean;
  /** The policy's database account; null when it's for another kind of database by now. */
  policyUser: string | null;
  policyServerId: string;
  servers: RestoreServer[];
  defaultTarget: string;
}) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const { name: original, excludes } = source;
  const database = source.type !== "DIRECTORY";
  const postgres = source.type === "POSTGRES";
  const usable = servers.filter((s) => s.canRestore);
  const [serverId, setServerId] = useState(
    usable.find((s) => s.id === policyServerId)?.id ?? usable[0]?.id ?? policyServerId,
  );
  const [mode, setMode] = useState<RestoreMode>("NEW_TARGET");
  const [target, setTarget] = useState(defaultTarget);
  const [confirm, setConfirm] = useState("");
  const [account, setAccount] = useState<"policy" | "other">(policyUser === null ? "other" : "policy");
  const [dbUser, setDbUser] = useState("");
  const [dbPassword, setDbPassword] = useState("");
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, setPending] = useState(false);
  const errorFor = (field: string) => (error?.field === field ? error.message : undefined);
  const serverName = servers.find((s) => s.id === serverId)?.name ?? "";

  const submit = async () => {
    setPending(true);
    setError(null);
    const result = await run(() =>
      startRestoreAction({ artifactId, serverId, mode, target, confirm, account, dbUser, dbPassword }),
    );
    if (!result.ok) {
      setPending(false);
      const message = errorText(t, result);
      setError({ field: result.field, message });
      toast.error(message);
      requestAnimationFrame(() =>
        document.querySelector('[aria-invalid="true"]')?.scrollIntoView({ behavior: "smooth", block: "center" }),
      );
      return;
    }
    haptic([10, 40, 10]);
    toast.success(t.restore.queued);
    router.push(`/${locale}/history/${result.data.jobId}`);
  };

  const serverLabel = (s: RestoreServer) =>
    !s.connected
      ? `${s.name} (${t.restore.serverNoAgent})`
      : !s.canRestore
        ? `${s.name} (${fmt(t.restore.serverOld, { version: s.agentVersion ?? "?" })})`
        : s.name;

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      className="space-y-5"
    >
      <Section title={t.restore.sectionWhere}>
        {usable.length === 0 && (
          <p className="flex gap-2.5 rounded-2xl bg-warn-soft px-4 py-3 text-sm">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
            <span>{t.restore.noServers}</span>
          </p>
        )}
        <SelectField
          label={t.restore.server}
          hint={t.restore.serverHint}
          value={serverId}
          error={errorFor("serverId")}
          options={servers.map((s) => ({ value: s.id, label: serverLabel(s) }))}
          onChange={(e) => setServerId(e.target.value)}
        />
        <div>
          <Choice
            label={t.restore.mode}
            value={mode}
            options={MODES.filter((m) => sourceKnown || m !== "OVERWRITE").map((m) => ({ value: m, title: t.restore.modes[m], hint: t.restore.modeHints[m] }))}
            onChange={(m) => {
              setMode(m);
              setError(null);
            }}
          />
          {!sourceKnown && <p className="mt-2 px-1 text-sm text-ink-2">{t.errors.sourceUnknown}</p>}
        </div>

        {mode === "NEW_TARGET" && (
          <Field
            label={database ? t.restore.newDatabase : t.restore.newFolder}
            hint={database ? t.restore.newDatabaseHint : t.restore.newFolderHint}
            ltr
            autoCapitalize="none"
            spellCheck={false}
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            error={errorFor("target")}
          />
        )}

        {mode === "OVERWRITE" && (
          <>
            <div className="space-y-2 rounded-2xl bg-warn-soft px-4 py-3 text-sm">
              <p className="flex gap-2.5">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
                <span>
                  {fmt(database ? t.restore.overwriteDb : t.restore.overwriteFolder, { name: original, server: serverName })}
                </span>
              </p>
              {!database && excludes.length > 0 && (
                <p className="ps-6.5 text-ink-2">{fmt(t.restore.overwriteExcludes, { excludes: excludes.join(", ") })}</p>
              )}
            </div>
            <Field
              label={fmt(t.restore.confirm, { name: original })}
              ltr
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              placeholder={original}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              error={errorFor("confirm")}
            />
          </>
        )}
      </Section>

      {database && (
        <Section title={t.restore.sectionAccount}>
          <Choice
            label={t.restore.signInAs}
            value={account}
            options={[
              ...(policyUser === null ? [] : [{ value: "policy" as const, title: fmt(t.restore.accountPolicy, { user: policyUser }) }]),
              { value: "other" as const, title: t.restore.accountOther },
            ]}
            onChange={setAccount}
          />
          <p className="px-1 text-sm text-ink-2">{postgres ? t.restore.accountHintPostgres : t.restore.accountHint}</p>
          {account === "other" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field
                label={t.restore.dbUser}
                ltr
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                placeholder={postgres ? "postgres" : "root"}
                value={dbUser}
                onChange={(e) => setDbUser(e.target.value)}
                error={errorFor("dbUser")}
              />
              <Field
                label={t.restore.dbPassword}
                type="password"
                ltr
                autoComplete="new-password"
                value={dbPassword}
                onChange={(e) => setDbPassword(e.target.value)}
                error={errorFor("dbPassword")}
              />
              <p className="px-1 text-sm text-ink-3 sm:col-span-2">
                {postgres ? t.restore.dbPasswordHintPostgres : t.restore.dbPasswordHint}
              </p>
            </div>
          )}
        </Section>
      )}

      <Button
        type="submit"
        size="lg"
        block
        variant={mode === "OVERWRITE" ? "danger" : "primary"}
        loading={pending}
        disabled={usable.length === 0}
      >
        {mode === "TEST" ? <FlaskConical aria-hidden className="size-5" /> : <ArchiveRestore aria-hidden className="size-5" />}
        {mode === "TEST" ? t.restore.startTest : mode === "OVERWRITE" ? t.restore.startOverwrite : t.restore.start}
      </Button>
    </form>
  );
}

/** Asks for a short-lived link and lets the browser download the file straight from storage. */
export function DownloadButton({ artifactId }: { artifactId: string }) {
  const { t } = useI18n();
  const [pending, setPending] = useState(false);
  return (
    <Button
      variant="soft"
      size="sm"
      loading={pending}
      onClick={async () => {
        setPending(true);
        const result = await run(() => downloadBackupAction(artifactId));
        setPending(false);
        if (!result.ok) return void toast.error(errorText(t, result));
        haptic();
        window.location.assign(result.data.url);
      }}
    >
      <Download aria-hidden className="size-4" />
      {t.restore.download}
    </Button>
  );
}
