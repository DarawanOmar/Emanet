import type { ComponentType, ReactNode } from "react";
import type { StorageProvider } from "@/lib/generated/prisma/enums";
import type { GuideId, GuidesDict, StepText } from "@/lib/i18n/guides";
import type { Brand } from "./shot";

/** What a guide needs to know about this installation. */
export type GuideFacts = { redirectUri: string };

/** One guide's pictures and fixed facts; its words are in lib/i18n/guides. */
export type GuideDef<Id extends GuideId> = {
  provider: StorageProvider;
  brand: Brand;
  /** Where the free account is opened. */
  signUpUrl: string;
  /** Whose site that is, where it isn't the provider's own name. */
  signUpName?: string;
  /** The steps in order; each key has its text in the dictionaries. */
  steps: Array<{
    key: keyof GuidesDict["providers"][Id]["steps"] & string;
    Shot: ComponentType<{ label: string }>;
    /** Something to do in the app while on this step (e.g. a policy to copy). */
    extra?: (g: GuidesDict, facts: GuideFacts) => ReactNode;
  }>;
  /** What the storage form ends up with, as an example. Not for Google Drive, whose form differs. */
  example?: {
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
