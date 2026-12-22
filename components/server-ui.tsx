"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus, Server, TerminalSquare, Trash2, Unplug } from "lucide-react";
import type { ServerEnvironment } from "@/lib/generated/prisma/enums";
import {
  deleteServerAction,
  installCommandAction,
  revokeAgentAction,
  saveServerAction,
} from "@/lib/actions/servers";
import { fmt } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { ConfirmSheet } from "@/components/confirm-sheet";
import { Field } from "@/components/field";
import { CodeBlock, Segmented, TextAreaField } from "@/components/form";
import { Sheet } from "@/components/sheet";
import { Button, Card, EmptyState } from "@/components/ui";

const ENVIRONMENTS: ServerEnvironment[] = ["PRODUCTION", "STAGING", "DEVELOPMENT", "OTHER"];

type ServerValues = { name: string; environment: ServerEnvironment; notes: string };

/** "Add server": the button, and on an empty list the empty state that carries it. */
export function AddServer({ empty }: { empty: boolean }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const button = (
    <Button size="sm" onClick={() => setOpen(true)}>
      <Plus aria-hidden className="size-4" strokeWidth={2.5} />
      {t.servers.add}
    </Button>
  );
  return (
    <>
      {empty ? (
        <EmptyState icon={Server} title={t.servers.emptyTitle} action={button}>
          {t.servers.emptyBody}
        </EmptyState>
      ) : (
        button
      )}
      <ServerSheet
        open={open}
        onOpenChange={setOpen}
        initial={null}
        onSaved={(id) => router.push(`/${locale}/servers/${id}`)}
      />
    </>
  );
}

export function ServerSheet({
  open,
  onOpenChange,
  initial,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null: a new server. */
  initial: ({ id: string } & ServerValues) | null;
  onSaved: (id: string) => void;
}) {
  const { t } = useI18n();
  const [values, setValues] = useState<ServerValues>(
    initial ?? { name: "", environment: "PRODUCTION", notes: "" },
  );
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, setPending] = useState(false);
  const errorFor = (field: string) => (error?.field === field ? error.message : undefined);

  const save = async () => {
    setPending(true);
    setError(null);
    const result = await run(() => saveServerAction(initial?.id ?? null, values));
    setPending(false);
    if (!result.ok) return setError({ field: result.field, message: errorText(t, result) });
    haptic();
    toast.success(t.common.saved);
    onOpenChange(false);
    onSaved(result.data.id);
  };

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={initial ? t.servers.editTitle : t.servers.newTitle}
      footer={
        <>
          {error && !error.field && (
            <p role="alert" className="rounded-2xl bg-neg-soft px-4 py-3 text-sm text-neg">
              {error.message}
            </p>
          )}
          <Button size="lg" block loading={pending} onClick={save}>
            {t.common.save}
          </Button>
        </>
      }
    >
      <form
        className="space-y-4 pt-1"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field
          label={t.servers.name}
          placeholder={t.servers.namePlaceholder}
          autoCapitalize="none"
          value={values.name}
          onChange={(e) => setValues({ ...values, name: e.target.value })}
          error={errorFor("name")}
        />
        <Segmented
          label={t.servers.environment}
          value={values.environment}
          columns={2}
          options={ENVIRONMENTS.map((env) => ({ value: env, label: t.servers.environments[env] }))}
          onChange={(environment) => setValues({ ...values, environment })}
        />
        <TextAreaField
          label={t.servers.notes}
          placeholder={t.servers.notesPlaceholder}
          value={values.notes}
          maxLength={500}
          onChange={(e) => setValues({ ...values, notes: e.target.value })}
          error={errorFor("notes")}
        />
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}

/** The one-time install command: made on request, shown until the page is left. */
export function InstallCard({ serverId, timezone }: { serverId: string; timezone: string }) {
  const { locale, t } = useI18n();
  const [pending, setPending] = useState(false);
  const [command, setCommand] = useState<{ command: string; expiresAt: string } | null>(null);

  const create = async () => {
    setPending(true);
    const result = await run(() => installCommandAction(serverId));
    setPending(false);
    if (!result.ok) return void toast.error(errorText(t, result));
    haptic();
    setCommand(result.data);
  };

  const expires = command
    ? new Intl.DateTimeFormat(`${locale}-u-nu-latn`, {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZone: timezone,
      }).format(new Date(command.expiresAt))
    : null;

  return (
    <Card>
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-ink-2">
          <TerminalSquare aria-hidden className="size-5" strokeWidth={1.75} />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{t.servers.installTitle}</h2>
          <p className="mt-0.5 text-ink-2">{t.servers.installBody}</p>
        </div>
      </div>
      {command ? (
        <div className="mt-4 animate-fade space-y-2">
          <CodeBlock value={command.command} label={t.servers.installTitle} />
          <p className="px-1 text-sm text-ink-3">{fmt(t.servers.expires, { time: expires ?? "" })}</p>
        </div>
      ) : null}
      <p className="mt-3 px-1 text-sm text-ink-3">{t.servers.installRequirements}</p>
      <div className="mt-4">
        <Button variant={command ? "soft" : "primary"} size="sm" loading={pending} onClick={create}>
          {command ? t.servers.newCommand : t.servers.createCommand}
        </Button>
      </div>
    </Card>
  );
}

/** Edit, disconnect the agent, delete. */
export function ServerActions({
  server,
  canRevoke,
}: {
  server: { id: string } & ServerValues;
  canRevoke: boolean;
}) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [deleting, setDeleting] = useState(false);

  return (
    <Card>
      <h2 className="text-lg font-semibold">{t.servers.dangerZone}</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="soft" size="sm" onClick={() => setEditing(true)}>
          <Pencil aria-hidden className="size-4" />
          {t.common.edit}
        </Button>
        {canRevoke && (
          <Button variant="soft" size="sm" onClick={() => setRevoking(true)}>
            <Unplug aria-hidden className="size-4" />
            {t.servers.revoke}
          </Button>
        )}
        <Button variant="danger" size="sm" onClick={() => setDeleting(true)}>
          <Trash2 aria-hidden className="size-4" />
          {t.common.delete}
        </Button>
      </div>

      <ServerSheet
        key={editing ? "open" : "closed"}
        open={editing}
        onOpenChange={setEditing}
        initial={server}
        onSaved={() => router.refresh()}
      />
      <ConfirmSheet
        open={revoking}
        onOpenChange={setRevoking}
        title={t.servers.revokeTitle}
        body={fmt(t.servers.revokeBody, { name: server.name })}
        confirmLabel={t.servers.revoke}
        action={() => revokeAgentAction(server.id)}
        onDone={() => {
          toast.success(t.servers.revoked);
          router.refresh();
        }}
      />
      <ConfirmSheet
        open={deleting}
        onOpenChange={setDeleting}
        title={t.servers.deleteTitle}
        body={fmt(t.servers.deleteBody, { name: server.name })}
        confirmLabel={t.common.delete}
        action={() => deleteServerAction(server.id)}
        onDone={() => {
          toast.success(t.servers.deleted);
          router.push(`/${locale}/servers`);
        }}
      />
    </Card>
  );
}
