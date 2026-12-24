"use client";

import { useMemo } from "react";
import { formatBytes, formatDateTime } from "@/lib/format";
import { fmt, isolate } from "@/lib/i18n/config";
import { useI18n } from "@/lib/i18n/client";
import { previewRule, type RetentionRule } from "@/lib/retention";
import type { RetentionSnapshot } from "@/lib/server/retention";
import { Pill } from "@/components/parts";
import { cx } from "@/components/ui";

/** With many databases in one policy there can be thousands. */
const LISTED = 200;

/** What the rule in the form would keep and delete of the backups there are now, before it is saved. */
export function RetentionPreview({
  rule,
  storageIds,
  autoClean,
  snapshot,
}: {
  rule: RetentionRule;
  storageIds: string[];
  autoClean: boolean;
  snapshot: RetentionSnapshot;
}) {
  const { t } = useI18n();
  const { items, goes, freedBytes } = useMemo(
    () => previewRule(rule, storageIds, snapshot.copies, snapshot.now),
    [rule, storageIds, snapshot],
  );
  if (items.length === 0) return null;

  return (
    <div className="rounded-2xl bg-surface-2 px-4 py-3">
      <div aria-live="polite">
        <p className="text-sm font-medium text-ink-2">{t.backups.previewTitle}</p>
        <p className="mt-1 font-semibold">
          {goes === 0
            ? fmt(t.backups.previewAll, isolate({ n: items.length }))
            : fmt(t.backups.previewSome, isolate({ keep: items.length - goes, goes, size: formatBytes(freedBytes) }))}
        </p>
        {goes > 0 && (
          <p className="text-sm text-ink-3">
            {snapshot.held ? t.backups.previewHeld : autoClean ? t.backups.previewAuto : t.backups.previewManual}
          </p>
        )}
      </div>
      <ul tabIndex={0} aria-label={t.backups.previewTitle} className="mt-2 max-h-72 overflow-y-auto">
        {items.slice(0, LISTED).map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line py-2 text-sm">
            <span className={cx("flex min-w-0 flex-1 flex-wrap gap-x-3", item.goes && "text-ink-3")}>
              {item.database !== null && <bdi className="code">{item.database}</bdi>}
              <span>{formatDateTime(t, item.createdAt, rule.timezone)}</span>
              <span className="num text-ink-3">{formatBytes(item.size)}</span>
            </span>
            {item.goes ? (
              <Pill tone="warn">{t.backups.previewGoes}</Pill>
            ) : item.tiers.length > 0 ? (
              item.tiers.map((tier) => (
                <Pill key={tier} tone="pos">
                  {t.backups.tiers[tier]}
                </Pill>
              ))
            ) : (
              <Pill tone="pos">{t.backups.previewStays}</Pill>
            )}
          </li>
        ))}
        {items.length > LISTED && (
          <li className="border-t border-line py-2 text-sm text-ink-3">{fmt(t.backups.moreStored, { n: items.length - LISTED })}</li>
        )}
      </ul>
    </div>
  );
}
