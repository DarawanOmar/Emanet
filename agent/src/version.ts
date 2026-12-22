/** Set by agent/build.mjs; "dev" when run from source with tsx. */
declare const __AGENT_VERSION__: string | undefined;

export const AGENT_VERSION = typeof __AGENT_VERSION__ === "string" ? __AGENT_VERSION__ : "dev";
