"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { HardDrive, Link2, Pencil, Plus, PlugZap, Trash2 } from "lucide-react";
import type { StorageProvider, StorageStatus } from "@/lib/generated/prisma/enums";
import type { DriveResult } from "@/lib/drive-results";
import { connectDriveAction, deleteStorageAction, saveStorageAction, testStorageAction } from "@/lib/actions/storage";
import { fmt } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { errorText, haptic, run } from "@/components/app-events";
import { ConfirmSheet } from "@/components/confirm-sheet";
import { Field } from "@/components/field";
import { CodeBlock, Segmented, SwitchRow } from "@/components/form";
import { CardFacts, CardGrid, CardTitle, Pill, type Tone } from "@/components/parts";
import { Sheet } from "@/components/sheet";
import { Button, Card, EmptyState, PageHeader } from "@/components/ui";

export type StorageView = {
  id: string;
  name: string;
  provider: StorageProvider;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  forcePathStyle: boolean;
  accessKeyId: string;
  /** GDRIVE: whose Drive it is; null until connected. */
  driveEmail: string | null;
  status: StorageStatus;
  /** "Checked 5 min ago", made on the server. */
  checkedText: string | null;
  lastError: string | null;
  policies: number;
};

type FormValues = {
  name: string;
  provider: StorageProvider;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  forcePathStyle: boolean;
  accessKeyId: string;
  secretKey: string;
};

const PROVIDERS: StorageProvider[] = ["B2", "S3", "R2", "GDRIVE", "OTHER"];
const STATUS_TONE: Record<StorageStatus, Tone> = { UNTESTED: "neutral", OK: "pos", FAILED: "neg" };

const EMPTY: FormValues = {
  name: "",
  provider: "B2",
  endpoint: "",
  region: "",
  bucket: "",
  prefix: "",
  forcePathStyle: false,
  accessKeyId: "",
  secretKey: "",
};

const DRIVE_FOLDER = "Emanet backups";

/** The endpoint a provider uses for a region, when it can be worked out. */
function endpointFor(provider: StorageProvider, region: string) {
  const r = region.trim();
  if (!r) return "";
  if (provider === "B2") return `https://s3.${r}.backblazeb2.com`;
  if (provider === "S3") return `https://s3.${r}.amazonaws.com`;
  return "";
}

/** Leaves for Google's sign-in page; it comes back to this screen with ?drive=… */
function useConnectDrive() {
  const { t, locale } = useI18n();
  return async (id: string) => {
    const result = await run(() => connectDriveAction(id, locale));
    if (result.ok) window.location.assign(result.data.url);
    else toast.error(errorText(t, result));
    return result.ok;
  };
}

export function StorageScreen({
  rows,
  redirectUri,
  driveResult,
}: {
  rows: StorageView[];
  redirectUri: string;
  /** How the sign-in at Google ended, right after it. */
  driveResult: DriveResult | null;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    if (!driveResult) return;
    const show = driveResult === "connected" ? toast.success : toast.error;
    show(t.storage.driveResults[driveResult], { id: "drive-result", duration: driveResult === "connected" ? 6000 : 15_000 });
    router.replace(pathname);
  }, [driveResult, pathname, router, t]);
  const [editing, setEditing] = useState<StorageView | "new" | null>(null);

  const addButton = (
    <Button size="sm" onClick={() => setEditing("new")}>
      <Plus aria-hidden className="size-4" strokeWidth={2.5} />
      {t.storage.add}
    </Button>
  );

  return (
    <>
      <PageHeader title={t.storage.title} action={rows.length > 0 ? addButton : undefined} />
      {rows.length === 0 ? (
        <EmptyState icon={HardDrive} title={t.storage.emptyTitle} action={addButton}>
          {t.storage.emptyBody}
        </EmptyState>
      ) : (
        <CardGrid>
          {rows.map((row) => (
            <StorageCard key={row.id} row={row} onEdit={() => setEditing(row)} />
          ))}
        </CardGrid>
      )}
      <StorageSheet
        key={editing === null ? "closed" : editing === "new" ? "new" : editing.id}
        editing={editing}
        redirectUri={redirectUri}
        onClose={() => setEditing(null)}
      />
    </>
  );
}

function StorageCard({ row, onEdit }: { row: StorageView; onEdit: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const [testing, setTesting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const connectDrive = useConnectDrive();
  const drive = row.provider === "GDRIVE";

  return (
    <Card className="flex flex-col">
      <CardTitle
        title={row.name}
        sub={t.storage.providers[row.provider]}
        badge={<Pill tone={STATUS_TONE[row.status]}>{t.storage.statusLabels[row.status]}</Pill>}
      />
      <CardFacts
        items={[
          {
            label: drive ? t.storage.folder : t.storage.bucket,
            value: (
              <bdi className="code">
                {row.bucket}
                {row.prefix && <span className="text-ink-3">/{row.prefix}</span>}
              </bdi>
            ),
          },
          drive
            ? { label: t.storage.driveAccount, value: row.driveEmail ? <bdi>{row.driveEmail}</bdi> : t.storage.notConnected }
            : { label: t.storage.endpoint, value: <bdi className="code text-ink-2">{row.endpoint}</bdi> },
        ]}
      />

      {row.status === "FAILED" && row.lastError && (
        <p className="code mt-3 rounded-xl bg-neg-soft px-3 py-2 text-neg">{row.lastError}</p>
      )}

      <p className="mt-3 flex flex-wrap gap-x-3 text-sm text-ink-3">
        {row.checkedText && <span>{row.checkedText}</span>}
        <span>{fmt(t.storage.usedBy, { n: row.policies })}</span>
      </p>

      {/* Pinned to the bottom, so cards side by side line their buttons up. */}
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        {drive && (!row.driveEmail || row.status === "FAILED") && (
          <Button
            size="sm"
            loading={connecting}
            onClick={async () => {
              setConnecting(true);
              if (!(await connectDrive(row.id))) setConnecting(false);
            }}
          >
            <Link2 aria-hidden className="size-4" />
            {row.driveEmail ? t.storage.reconnect : t.storage.connectDrive}
          </Button>
        )}
        <Button
          variant="soft"
          size="sm"
          loading={testing}
          onClick={async () => {
            setTesting(true);
            const result = await run(() => testStorageAction(row.id));
            setTesting(false);
            if (!result.ok) return void toast.error(errorText(t, result));
            if (result.data.ok) {
              haptic();
              toast.success(t.storage.testOk);
            } else {
              toast.error(t.storage.testFailed, { description: result.data.message });
            }
            router.refresh();
          }}
        >
          <PlugZap aria-hidden className="size-4" />
          {t.storage.test}
        </Button>
        <Button variant="ghost" size="sm" onClick={onEdit}>
          <Pencil aria-hidden className="size-4" />
          {t.common.edit}
        </Button>
        <Button variant="ghost" size="sm" className="ms-auto text-neg" onClick={() => setConfirming(true)}>
          <Trash2 aria-hidden className="size-4" />
          {t.common.delete}
        </Button>
      </div>

      <ConfirmSheet
        open={confirming}
        onOpenChange={setConfirming}
        title={t.storage.deleteTitle}
        body={fmt(t.storage.deleteBody, { name: row.name })}
        confirmLabel={t.common.delete}
        action={() => deleteStorageAction(row.id)}
        onDone={() => {
          toast.success(t.storage.deleted);
          router.refresh();
        }}
      />
    </Card>
  );
}

function StorageSheet({
  editing,
  redirectUri,
  onClose,
}: {
  editing: StorageView | "new" | null;
  redirectUri: string;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const connectDrive = useConnectDrive();
  const router = useRouter();
  const existing = editing && editing !== "new" ? editing : null;
  const [values, setValues] = useState<FormValues>(
    existing ? { ...existing, secretKey: "" } : EMPTY,
  );
  // The endpoint follows the region until it's typed in by hand.
  const [endpointTouched, setEndpointTouched] = useState(!!existing);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [pending, setPending] = useState(false);

  const drive = values.provider === "GDRIVE";
  // A bucket never turns into a Drive, or a Drive into a bucket: their backups would be lost from sight.
  const providers = existing ? PROVIDERS.filter((p) => (p === "GDRIVE") === (existing.provider === "GDRIVE")) : PROVIDERS;

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) =>
    setValues((current) => {
      const next = { ...current, [key]: value };
      if (!endpointTouched && (key === "region" || key === "provider")) {
        next.endpoint = endpointFor(next.provider, next.region);
      }
      if (key === "provider" && value === "R2" && !current.region) next.region = "auto";
      if (key === "provider" && value === "GDRIVE" && !current.bucket) next.bucket = DRIVE_FOLDER;
      if (key === "provider" && current.provider === "GDRIVE" && current.bucket === DRIVE_FOLDER) next.bucket = "";
      return next;
    });
  const errorFor = (field: string) => (error?.field === field ? error.message : undefined);

  /** Saving goes on to Google: not signed in yet, or with another client. */
  const connects = drive && (!existing?.driveEmail || existing.accessKeyId !== values.accessKeyId.trim());

  const save = async () => {
    setPending(true);
    setError(null);
    const result = await run(() => saveStorageAction(existing?.id ?? null, values));
    // A Drive is of use only once Google was asked: go there straight away.
    if (result.ok && connects) {
      if (await connectDrive(result.data.id)) return;
    }
    setPending(false);
    if (!result.ok) {
      setError({ field: result.field, message: errorText(t, result) });
      return;
    }
    haptic();
    toast.success(t.common.saved);
    onClose();
    router.refresh();
  };

  return (
    <Sheet
      open={editing !== null}
      onOpenChange={(open) => !open && onClose()}
      title={existing ? t.storage.editTitle : t.storage.newTitle}
      description={drive ? t.storage.driveNote : t.storage.keysNote}
      footer={
        <>
          {error && !error.field && (
            <p role="alert" className="rounded-2xl bg-neg-soft px-4 py-3 text-sm text-neg">
              {error.message}
            </p>
          )}
          <Button size="lg" block loading={pending} onClick={save}>
            {connects ? t.storage.saveConnect : t.common.save}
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
          label={t.storage.name}
          placeholder={t.storage.namePlaceholder}
          value={values.name}
          onChange={(e) => set("name", e.target.value)}
          error={errorFor("name")}
        />
        <Segmented
          label={t.storage.provider}
          value={values.provider}
          columns={2}
          options={providers.map((p) => ({ value: p, label: t.storage.providers[p] }))}
          onChange={(p) => set("provider", p)}
        />
        {values.provider === "GDRIVE" ? (
          <>
            <Field
              label={t.storage.folder}
              hint={t.storage.folderHint}
              value={values.bucket}
              onChange={(e) => set("bucket", e.target.value)}
              error={errorFor("bucket")}
            />
            <div>
              <p className="mb-1.5 px-1 text-sm font-medium text-ink-2">{t.storage.redirectUri}</p>
              <CodeBlock value={redirectUri} label={t.storage.redirectUri} />
              <p className="mt-1.5 px-1 text-sm text-ink-3">{t.storage.redirectHint}</p>
              <Link
                href={`/${locale}/settings/guides/drive`}
                className="mt-1.5 inline-block px-1 text-sm font-semibold underline decoration-gold decoration-2 underline-offset-4"
              >
                {t.storage.driveGuide}
              </Link>
            </div>
          </>
        ) : (
          <>
            <Field
              label={t.storage.region}
              ltr
              autoCapitalize="none"
              spellCheck={false}
              hint={t.storage.regionHints[values.provider]}
              value={values.region}
              onChange={(e) => set("region", e.target.value)}
              error={errorFor("region")}
            />
            <Field
              label={t.storage.endpoint}
              ltr
              type="url"
              inputMode="url"
              autoCapitalize="none"
              spellCheck={false}
              hint={t.storage.endpointHints[values.provider]}
              value={values.endpoint}
              onChange={(e) => {
                setEndpointTouched(true);
                set("endpoint", e.target.value);
              }}
              error={errorFor("endpoint")}
            />
            <Field
              label={t.storage.bucket}
              ltr
              autoCapitalize="none"
              spellCheck={false}
              value={values.bucket}
              onChange={(e) => set("bucket", e.target.value)}
              error={errorFor("bucket")}
            />
            <Field
              label={t.storage.prefix}
              ltr
              autoCapitalize="none"
              spellCheck={false}
              placeholder="servers/"
              hint={t.storage.prefixHint}
              value={values.prefix}
              onChange={(e) => set("prefix", e.target.value)}
              error={errorFor("prefix")}
            />
          </>
        )}
        <Field
          label={drive ? t.storage.clientId : t.storage.accessKeyId}
          ltr
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          value={values.accessKeyId}
          onChange={(e) => set("accessKeyId", e.target.value)}
          error={errorFor("accessKeyId")}
        />
        <Field
          label={drive ? t.storage.clientSecret : t.storage.secretKey}
          type="password"
          ltr
          autoComplete="new-password"
          hint={existing ? t.storage.secretKeepHint : undefined}
          value={values.secretKey}
          onChange={(e) => set("secretKey", e.target.value)}
          error={errorFor("secretKey")}
        />
        {!drive && (
          <SwitchRow
            label={t.storage.pathStyle}
            hint={t.storage.pathStyleHint}
            checked={values.forcePathStyle}
            onChange={(checked) => set("forcePathStyle", checked)}
          />
        )}
        {/* Enter in a field submits. */}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}
