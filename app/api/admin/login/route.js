// The admin sign-in: type your key on /admin instead of using a link with the key in it.
import { NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "crypto";
import { OWNER_COOKIE, hash, scramble } from "../../../../lib/limits";
import { getCount, increment, setJSON } from "../../../../lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_TRIES = 5; // wrong keys allowed per 15 minutes, per internet connection
const sha = (s) => createHash("sha256").update(String(s)).digest();

export async function POST(req) {
  const ip = (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim();
  const triesKey = `login:fail:${scramble(ip)}`;
  if ((await getCount(triesKey).catch(() => 0)) >= MAX_TRIES) {
    return NextResponse.json({ error: "Too many wrong tries. Please wait 15 minutes and try again." }, { status: 429 });
  }
  let body = {};
  try {
    body = await req.json();
  } catch {}
  const key = String(body.key || "").trim().slice(0, 200);
  // Your sign-in password (ADMIN_PASSWORD in Vercel). Until it's set, your admin key works instead.
  // Kept separate from ADMIN_KEY, because the full-report links you send stores are made from ADMIN_KEY.
  const password = process.env.ADMIN_PASSWORD || process.env.ADMIN_KEY || "";
  const real = process.env.ADMIN_KEY || "";
  // Compare in constant time, so the answer gives nothing away.
  const ok = Boolean(password && real && key) && timingSafeEqual(sha(key), sha(password));
  if (!ok) {
    await increment(triesKey, 15 * 60).catch(() => {});
    return NextResponse.json({ error: "That password isn't right." }, { status: 401 });
  }
  await setJSON(triesKey, 0, 1).catch(() => {});
  const res = NextResponse.json({ ok: true });
  res.cookies.set(OWNER_COOKIE, hash(real), { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return res;
}

// Sign out on this device.
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(OWNER_COOKIE);
  return res;
}
