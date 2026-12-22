import { Cloud, Flame, Layers, Triangle } from "lucide-react";
import { cx } from "@/components/ui";
import type { Brand } from "./shot";

/** A provider's mark in its own colours, for the guides list and a guide's title. */
export function BrandTile({ brand, small = false }: { brand: Brand; small?: boolean }) {
  const icon = cx(small ? "size-4" : "size-5");
  return (
    <span aria-hidden className={cx("shot-tile", small && "shot-tile-sm")} data-brand={brand}>
      {brand === "b2" && <Flame className={cx(icon, "fill-current")} />}
      {brand === "aws" && <span className="text-[0.8em] leading-none font-extrabold">aws</span>}
      {brand === "cf" && <Cloud className={cx(icon, "fill-current")} />}
      {brand === "gd" && <Triangle className={icon} strokeWidth={2.5} />}
      {brand === "tg" && <Layers className={icon} />}
    </span>
  );
}
