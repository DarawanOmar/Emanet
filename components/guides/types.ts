import type { ComponentType, ReactNode } from "react";
import type { StorageProvider } from "@/lib/generated/prisma/enums";
import type { GuideId, GuidesDict, StepText } from "@/lib/i18n/guides";
import type { Brand } from "./shot";

/** One guide's pictures and fixed facts; its words are in lib/i18n/guides. */
export type GuideDef<Id extends GuideId> = {
  provider: StorageProvider;
  brand: Brand;
  /** Where the free account is opened. */
  signUpUrl: string;
  /** The steps in order; each key has its text in the dictionaries. */
  steps: Array<{
    key: keyof GuidesDict["providers"][Id]["steps"] & string;
    Shot: ComponentType<{ label: string }>;
    /** Something to do in the app while on this step (e.g. a policy to copy). */
    extra?: (g: GuidesDict) => ReactNode;
  }>;
  /** What the storage form ends up with, as an example. */
  example: {
    region: string;
    endpoint: string;
    bucket: string;
    keyId: string;
    pathStyle: boolean;
  };
};

/** Any one guide's definition (what a page holding a GuideId gets). */
export type AnyGuideDef = { [K in GuideId]: GuideDef<K> }[GuideId];

export type { StepText };
