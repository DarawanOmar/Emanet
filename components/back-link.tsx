import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/** The round "back" button before a detail screen's title. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="press hover-surface -ms-2 grid size-11 shrink-0 place-items-center rounded-full"
    >
      <ArrowLeft aria-hidden className="size-5 rtl:rotate-180" />
    </Link>
  );
}
