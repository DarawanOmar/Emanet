import type { GuideId } from "@/lib/i18n/guides";
import { s3Guide } from "./aws";
import { b2Guide } from "./b2";
import { driveGuide } from "./drive";
import { r2Guide } from "./r2";
import { otherGuide } from "./tigris";
import type { GuideDef } from "./types";

/** Every guide's pictures and facts, by the id in its URL (/settings/guides/<id>). */
export const GUIDES: { [K in GuideId]: GuideDef<K> } = {
  b2: b2Guide,
  s3: s3Guide,
  r2: r2Guide,
  drive: driveGuide,
  other: otherGuide,
};
