"use server";

import { done, fail, type ActionResult } from "@/lib/action-types";
import { owner, refreshAll } from "@/lib/actions/guard";
import { audit } from "@/lib/server/audit";
import {
  checkStorage,
  createStorage,
  deleteStorage,
  testStorage,
  updateStorage,
  type StorageInput,
  type TestResult,
} from "@/lib/server/storage";
import { db } from "@/lib/server/db";
import { consentUrl } from "@/lib/server/drive";
import { isLocale } from "@/lib/i18n/config";
import { createGoogleSignIn } from "@/lib/session";

/** Creates (id null) or updates a storage connection. */
export async function saveStorageAction(
  id: string | null,
  input: StorageInput,
): Promise<ActionResult<{ id: string }>> {
  const { actor, ip } = await owner();
  const checked = checkStorage(input, id !== null);
  if (!checked.ok) return fail(checked.error, checked.field);

  const storage = id ? await updateStorage(id, checked.data) : { ok: true as const, ...(await createStorage(checked.data)) };
  if (!storage.ok) return fail(storage.error, storage.field);
  await audit({
    actor,
    ip,
    action: id ? "storage.update" : "storage.create",
    target: { type: "storage", id: storage.id, name: storage.name },
    details: { provider: checked.data.provider, bucket: checked.data.bucket, endpoint: checked.data.endpoint },
  });
  refreshAll();
  return done({ id: storage.id });
}

/** Google's page where the owner lets this app into a Drive. It sends them back to /api/google/callback. */
export async function connectDriveAction(id: string, locale: string): Promise<ActionResult<{ url: string }>> {
  await owner();
  const storage = await db.storageConnection.findUnique({ where: { id } });
  if (!storage || storage.provider !== "GDRIVE") return fail("notFound");
  const state = await createGoogleSignIn(id, isLocale(locale) ? locale : "en");
  return done({ url: consentUrl(storage, state) });
}

export async function testStorageAction(id: string): Promise<ActionResult<TestResult>> {
  const { actor, ip } = await owner();
  const result = await testStorage(id);
  if (!result) return fail("notFound");
  await audit({
    actor,
    ip,
    action: "storage.test",
    target: { type: "storage", id },
    details: result.ok ? { ok: true } : { ok: false, step: result.step },
  });
  refreshAll();
  return done(result);
}

export async function deleteStorageAction(id: string): Promise<ActionResult> {
  const { actor, ip } = await owner();
  const result = await deleteStorage(id);
  if (!result.ok) return fail(result.error);
  await audit({ actor, ip, action: "storage.delete", target: { type: "storage", id, name: result.name } });
  refreshAll();
  return done();
}
