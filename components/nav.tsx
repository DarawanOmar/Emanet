"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArchiveRestore,
  DatabaseBackup,
  Ellipsis,
  HardDrive,
  History,
  LayoutDashboard,
  Server,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { useI18n } from "@/lib/i18n/client";
import { BrandMark } from "@/components/brand";
import { cx } from "@/components/ui";

type Tab = { href: string; label: string; icon: LucideIcon; active: boolean };

/**
 * The app's sections, five tabs along the
 * bottom on phones (the last is "More"), a rail down the side on wide
 * screens with every section and the mark on top.
 */
export function AppNav() {
  const { locale, t } = useI18n();
  const pathname = usePathname();
  const base = `/${locale}`;
  const path = pathname.slice(base.length) || "/";
  const under = (section: string) => path === section || path.startsWith(`${section}/`);

  const overview: Tab = { href: base, label: t.nav.overview, icon: LayoutDashboard, active: path === "/" };
  const servers: Tab = { href: `${base}/servers`, label: t.nav.servers, icon: Server, active: under("/servers") };
  const backups: Tab = { href: `${base}/backups`, label: t.nav.backups, icon: DatabaseBackup, active: under("/backups") };
  const history: Tab = { href: `${base}/history`, label: t.nav.history, icon: History, active: under("/history") };
  const restore: Tab = { href: `${base}/restore`, label: t.nav.restore, icon: ArchiveRestore, active: under("/restore") };
  const storage: Tab = { href: `${base}/storage`, label: t.nav.storage, icon: HardDrive, active: under("/storage") };
  const settings: Tab = { href: `${base}/settings`, label: t.nav.settings, icon: Settings, active: under("/settings") };
  const more: Tab = {
    href: `${base}/more`,
    label: t.nav.more,
    icon: Ellipsis,
    active: under("/more") || restore.active || history.active || settings.active,
  };

  const rail = [overview, storage, servers, backups, restore, history, settings];
  const phone = [overview, storage, servers, backups, more];

  return (
    <>
      {/* Phones: a bar along the bottom. */}
      <nav
        aria-label={t.common.appName}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-paper/85 pb-[var(--safe-bottom)] ps-[env(safe-area-inset-left)] pe-[env(safe-area-inset-right)] backdrop-blur-xl lg:hidden"
      >
        <div className="mx-auto flex h-[var(--tabbar-h)] max-w-xl items-center px-1">
          {phone.map((tab) => (
            <TabLink key={tab.href} tab={tab} />
          ))}
        </div>
      </nav>

      {/* Wide screens: a rail down the side, the mark on top. */}
      <nav
        aria-label={t.common.appName}
        className="fixed inset-y-0 start-0 z-30 hidden w-[var(--rail-w)] flex-col items-stretch border-e border-line bg-paper/85 pt-[calc(var(--safe-top)+1.25rem)] backdrop-blur-xl lg:flex"
      >
        <Link href={base} aria-label={t.nav.overview} className="press mx-auto mb-5 rounded-2xl">
          <BrandMark size={44} />
        </Link>
        <div className="flex flex-col gap-1">
          {rail.map((tab) => (
            <TabLink key={tab.href} tab={tab} />
          ))}
        </div>
      </nav>
    </>
  );
}

/** The active section is marked by its colour alone: dark icon and label, no pill behind it. */
function TabLink({ tab }: { tab: Tab }) {
  const { href, label, icon: Icon, active } = tab;
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className="press relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 lg:min-h-16 lg:flex-none"
    >
      <span className="grid h-8 w-14 place-items-center">
        <Icon
          aria-hidden
          className={cx("size-[1.375rem] transition-colors duration-150", active ? "text-ink" : "text-ink-3")}
          strokeWidth={active ? 2.1 : 1.75}
        />
      </span>
      <span
        className={cx(
          "max-w-full truncate px-1 text-[0.6875rem] leading-tight",
          active ? "font-semibold text-ink" : "font-medium text-ink-3",
        )}
      >
        {label}
      </span>
    </Link>
  );
}
