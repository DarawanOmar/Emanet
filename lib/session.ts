import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { GOOGLE_COOKIE, PENDING_COOKIE, SESSION_COOKIE } from "@/lib/cookies";

/** Two weeks: this app can delete backups, so sessions are short. */
const MAX_AGE = 60 * 60 * 24 * 14;

function secret() {
  const value = process.env.SESSION_SECRET;
  if (!value || value.length < 32) {
    throw new Error("SESSION_SECRET is missing or too short (min 32 chars).");
  }
  return new TextEncoder().encode(value);
}

const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: MAX_AGE,
};

/** `version` is the account's sessionVersion: bumping it signs every session out. */
export async function createSession(userId: string, version: number) {
  const token = await new SignJWT({ ver: version })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret());
  (await cookies()).set(SESSION_COOKIE, token, cookieOptions);
}

export async function destroySession() {
  (await cookies()).delete(SESSION_COOKIE);
}

export async function readSession(): Promise<{ userId: string; version: number } | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    // A half-finished sign-in (purpose "2fa") is never a session, even if its value is copied over.
    if (!payload.sub || typeof payload.ver !== "number" || payload.purpose !== undefined) return null;
    return { userId: payload.sub, version: payload.ver };
  } catch {
    return null;
  }
}

/** How long the second step of a sign-in may take. */
const PENDING_SECONDS = 5 * 60;

/**
 * The password was right and a code is still due: a short-lived cookie that
 * names the account, and nothing else. Only the code turns it into a session.
 */
export async function createPendingSignIn(userId: string, version: number) {
  const token = await new SignJWT({ ver: version, purpose: "2fa" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime(`${PENDING_SECONDS}s`)
    .sign(secret());
  (await cookies()).set(PENDING_COOKIE, token, { ...cookieOptions, maxAge: PENDING_SECONDS });
}

export async function readPendingSignIn(): Promise<{ userId: string; version: number } | null> {
  const token = (await cookies()).get(PENDING_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    if (!payload.sub || typeof payload.ver !== "number" || payload.purpose !== "2fa") return null;
    return { userId: payload.sub, version: payload.ver };
  } catch {
    return null;
  }
}

export async function clearPendingSignIn() {
  (await cookies()).delete(PENDING_COOKIE);
}

/** How long the owner may take on Google's pages. */
const GOOGLE_SECONDS = 10 * 60;

/**
 * Before the owner goes to Google to connect a Drive: a cookie that names the
 * storage, and the `state` Google sends back. Only an answer with that state,
 * in the browser that asked, is taken.
 */
export async function createGoogleSignIn(storageId: string, locale: string): Promise<string> {
  const state = crypto.randomUUID();
  const token = await new SignJWT({ state, locale, purpose: "google" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(storageId)
    .setIssuedAt()
    .setExpirationTime(`${GOOGLE_SECONDS}s`)
    .sign(secret());
  (await cookies()).set(GOOGLE_COOKIE, token, { ...cookieOptions, maxAge: GOOGLE_SECONDS });
  return state;
}

/** Reads that cookie once: it is gone afterwards. */
export async function takeGoogleSignIn(): Promise<{ storageId: string; state: string; locale: string } | null> {
  const jar = await cookies();
  const token = jar.get(GOOGLE_COOKIE)?.value;
  if (!token) return null;
  jar.delete(GOOGLE_COOKIE);
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: ["HS256"] });
    if (payload.purpose !== "google" || !payload.sub || typeof payload.state !== "string" || typeof payload.locale !== "string") return null;
    return { storageId: payload.sub, state: payload.state, locale: payload.locale };
  } catch {
    return null;
  }
}
