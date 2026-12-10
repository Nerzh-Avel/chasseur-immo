import type { Db } from "../engine/db";
import { kvGet, kvSet } from "../engine/db";

const enc = new TextEncoder();
const COOKIE = "ci_session";
const MAX_AGE = 90 * 24 * 3600;

async function sign(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export async function createSessionCookie(secret: string, secure: boolean): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  const value = `${exp}.${await sign(secret, String(exp))}`;
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${MAX_AGE}${secure ? "; Secure" : ""}`;
}

export function clearSessionCookie(secure: boolean): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
}

export async function isAuthenticated(req: Request, secret: string): Promise<boolean> {
  const cookie = req.headers.get("Cookie") ?? "";
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return false;
  const [exp, sig] = m[1].split(".");
  if (!exp || !sig || Number(exp) < Date.now() / 1000) return false;
  return timingSafeEqual(sig, await sign(secret, exp));
}

export async function checkPassword(db: Db, given: string, expected: string): Promise<{ ok: boolean; locked: boolean }> {
  const now = Date.now();
  const fails = ((await kvGet<number[]>(db, "login_failures")) ?? []).filter((t) => now - t < 15 * 60000);
  if (fails.length >= 5) return { ok: false, locked: true };
  const ok = !!expected && timingSafeEqual(await sign("pw", given), await sign("pw", expected));
  if (!ok) await kvSet(db, "login_failures", [...fails, now]);
  else await kvSet(db, "login_failures", []);
  return { ok, locked: false };
}

export function bearerOk(req: Request, token: string | undefined): boolean {
  const h = req.headers.get("Authorization") ?? "";
  return !!token && h.startsWith("Bearer ") && timingSafeEqual(h.slice(7), token);
}
