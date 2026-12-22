/** How connecting a Google Drive ended: in the address the callback sends the owner back to (/storage?drive=…). */
export const DRIVE_RESULTS = ["connected", "untested", "denied", "expired", "account", "failed"] as const;
export type DriveResult = (typeof DRIVE_RESULTS)[number];
