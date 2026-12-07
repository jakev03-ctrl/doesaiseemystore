import { NextResponse, after } from "next/server";
import { randomBytes, randomUUID } from "crypto";
import { readShop, normaliseUrl } from "../../../lib/shop";
import { newCost } from "../../../lib/analyse";
import { runCheck, buildReportV3 } from "../../../lib/search3";
import { getJSON, setJSON } from "../../../lib/store";
import { publicView } from "../../../lib/report";
import { countEvent, logScan, errorType } from "../../../lib/stats";
import { DEVICE_COOKIE, OWNER_COOKIE, isOwner, checkLimit, recordScan, hash, fullToken } from "../../../lib/limits";
import { alertOnFailures } from "../../../lib/alerts";
import { summariseChecks } from "../../../lib/checks";
import { loadOther, computeH2H } from "../../../lib/h2h";

export const runtime = "nodejs";
// Read stores from London, so UK stores show us their UK site (some send US visitors to a .us store).
export const preferredRegion = "lhr1";
export const maxDuration = 300; // seconds (a check takes about 2 to 3 minutes)
export const dynamic = "force-dynamic";

const REPORT_DAYS = Number(process.env.REPORT_DAYS || 90);
const CACHE_HOURS = Number(process.env.CACHE_HOURS || 24);

// The owner's own shopper questions (up to 3). Only shopping questions, nothing else.
function cleanQuestions(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const raw of list.slice(0, 3)) {
    const q = String(raw || "").replace(/[<>{}\[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
    if (q.length < 6) continue;
    if (/https?:|www\.|ignore (all|any|previous|the above)|system prompt|instruction|you are an? /i.test(q)) {
      const err = new Error("Your own questions can only be about shopping for what you sell. Please change them and try again.");
      err.userFacing = true;
      throw err;
    }
    if (!out.some((x) => x.toLowerCase() === q.toLowerCase())) out.push(q);
  }
  return out;
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
}

function reply(body, status, deviceId, newDevice) {
  const res = NextResponse.json(body, { status });
  if (newDevice) {
    res.cookies.set(DEVICE_COOKIE, deviceId, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
  }
  return res;
}

// Optional bot check (Cloudflare Turnstile). Only active if its keys are set.
async function passesBotCheck(token, ip) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (!token) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json();
    return Boolean(data.success);
  } catch {
    return false;
  }
}

// Is a background check finished yet? (The browser asks every couple of seconds.)
// The quick facts shown while a check runs ("What we spotted on your site"). Only plain facts from reading the site.
function siteSpotted(shop) {
  if (shop.unreachable) return [{ ok: false, text: "We couldn't open the website, so we'll ask AI about the store by name" }];
  const n = (shop.products || []).length;
  const c = shop.checks;
  const out = [n >= 3 ? { ok: true, count: n, text: n === 1 ? "product found" : "products found" } : { ok: false, text: "Hardly any products we could read" }];
  if (c) {
    out.push(c.policies?.delivery ? { ok: true, text: "Delivery info linked from the homepage" } : { ok: false, text: "Delivery info not linked from the homepage" });
    out.push(c.policies?.returns ? { ok: true, text: "Returns info linked from the homepage" } : { ok: false, text: "Returns info not linked from the homepage" });
    const blocked = (c.blockedBots || []).length || (c.blockedProducts || []).length;
    out.push(blocked ? { ok: false, text: "Some AI assistants are blocked from the site" } : { ok: true, text: "AI assistants can read the site" });
    if (c.productSchema === "none") out.push({ ok: false, text: "No product details set up for AI" });
    else if (c.productSchema) out.push({ ok: true, text: "Product details set up for AI" });
    else out.push(c.sitemap?.found ? { ok: true, text: "Sitemap found" } : { ok: false, text: "No sitemap found" });
  }
  return out.slice(0, 5);
}

async function jobStatus(req, jobId) {
  const job = await getJSON(`job:${jobId}`).catch(() => null);
  if (!job) return NextResponse.json({ status: "missing", error: "We couldn't find that check. Please run it again." }, { status: 404 });
  if (job.status === "done") {
    const report = await getJSON(`report:${job.reportId}`);
    if (!report) return NextResponse.json({ status: "error", error: "Your report has expired. Please run the check again." }, { status: 404 });
    const owner = isOwner(req.cookies.get(OWNER_COOKIE)?.value);
    return NextResponse.json({ status: "done", report: { ...publicView(report, { full: owner }), ...(owner ? { shareToken: fullToken(report.id) } : {}), remaining: job.remaining } });
  }
  if (job.status === "error") {
    // The owner sees the real reason (e.g. "Out of API credit"), visitors see a friendly message.
    const owner = isOwner(req.cookies.get(OWNER_COOKIE)?.value);
    const code = job.detail ? ` (Reason: ${job.detail.split(":")[0]})` : "";
    return NextResponse.json({ status: "error", error: owner && job.detail ? `${job.error} (Owner only: ${job.detail})` : `${job.error}${code}` });
  }
  return NextResponse.json({ status: "running", elapsed: Date.now() - job.startedAt, progress: job.progress || null });
}

// Set when the AI credit runs out: new checks pause until midnight (UK time).
const PAUSE_KEY = "paused:credit";
function secondsToMidnight() {
  const uk = new Date(new Date().toLocaleString("en-US", { timeZone: "Europe/London" }));
  const next = new Date(uk);
  next.setHours(24, 0, 0, 0);
  return Math.max(60, Math.round((next - uk) / 1000));
}

// How many free checks this visitor has left today (shown under the form).
export async function GET(req) {
  const jobId = new URL(req.url).searchParams.get("job");
  if (jobId) return jobStatus(req, jobId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 20));
  const existingDevice = req.cookies.get(DEVICE_COOKIE)?.value;
  const deviceId = existingDevice && existingDevice.length < 80 ? existingDevice : randomUUID();
  const owner = isOwner(req.cookies.get(OWNER_COOKIE)?.value);
  const ip = (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim();
  try {
    const limit = await checkLimit({ deviceId, ip, owner });
    const paused = !owner && (await getJSON(PAUSE_KEY).catch(() => null));
    return reply({ remaining: paused ? 0 : limit.remaining, limit: limit.limit, owner }, 200, deviceId, deviceId !== existingDevice);
  } catch {
    return reply({ remaining: null }, 200, deviceId, deviceId !== existingDevice);
  }
}

export async function POST(req) {
  const started = Date.now();
  // Who is this?
  const existingDevice = req.cookies.get(DEVICE_COOKIE)?.value;
  const deviceId = existingDevice && existingDevice.length < 80 ? existingDevice : randomUUID();
  const newDevice = deviceId !== existingDevice;
  const owner = isOwner(req.cookies.get(OWNER_COOKIE)?.value);
  const ip = (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim();
  const fail = (message, status = 400) => reply({ error: message }, status, deviceId, newDevice);

  if (!process.env.ANTHROPIC_API_KEY) return fail("The site isn't set up yet: the AI key is missing.", 500);

  let body;
  try {
    body = await req.json();
  } catch {
    return fail("Something went wrong with the request. Please try again.");
  }

  const url = String(body.url || "").slice(0, 300);
  const category = String(body.category || "").trim().slice(0, 80);
  if (category.length < 2) return fail("Please tell us what you sell (e.g. scented candles).");
  const extra = String(body.extra || "").trim().slice(0, 300);
  const location = String(body.location || "").trim().slice(0, 60);
  const fresh = body.fresh === true; // "Check again": skip the saved result from earlier today
  const mode = body.mode === "rival" ? "rival" : "mine"; // checking a competitor's store
  let customs;
  try {
    customs = cleanQuestions(body.questions);
  } catch (e) {
    return fail(e.message);
  }
  const compareRaw = String(body.compareTo || "").trim().slice(0, 300);

  if (!owner && !(await passesBotCheck(body.botToken, ip))) {
    return fail("Please complete the quick 'are you human?' check, then try again.", 403);
  }

  try {
    // Work out the shop's address first, so we can reuse a recent result.
    const { domain } = normaliseUrl(url);
    let compareTo = "";
    if (compareRaw) {
      try {
        compareTo = normaliseUrl(compareRaw).domain;
      } catch {
        return fail("Please check the second web address, it doesn't look right.");
      }
      if (compareTo === domain) compareTo = "";
    }
    const variant = mode === "rival" || customs.length || compareTo ? `:${mode}:${hash(customs.join("|") + "|" + compareTo).slice(0, 10)}` : "";
    const cacheKey = `cache:${domain}:${slug(category)}:${slug(location)}:${slug(extra)}${variant}`;

    // Reuse a result from the last day (free, and doesn't use up a scan). Owners always get a fresh scan.
    if (!owner && !fresh) {
      const cachedId = await getJSON(cacheKey);
      const cached = cachedId ? await getJSON(`report:${cachedId}`) : null;
      if (cached) {
        const limit = await checkLimit({ deviceId, ip, owner });
        await countEvent("cached");
        await logScan({ id: cached.id, domain: cached.shop.domain, name: cached.shop.name, category, extra, overall: cached.overall, visibility: cached.visibility, owner, cached: true });
        return reply({ ...publicView(cached), cached: true, remaining: limit.remaining }, 200, deviceId, newDevice);
      }
    }

    // Paused because the AI credit ran out (the owner can still run a check, e.g. to test after topping up).
    if (!owner && (await getJSON(PAUSE_KEY).catch(() => null))) {
      await countEvent("limited");
      return fail("No more checks today. Please check back tomorrow.", 503);
    }

    const limit = await checkLimit({ deviceId, ip, owner });
    if (!limit.ok && limit.busy) {
      await countEvent("limited");
      return fail("We've reached today's limit for free checks across the site. Please try again tomorrow.", 429);
    }
    if (!limit.ok) {
      await countEvent("limited");
      return fail(
        `You've used your ${limit.limit} free ${limit.limit === 1 ? "scan" : "scans"} for today. Come back tomorrow!`,
        429
      );
    }

    // A check can take a while, so it runs in the background: the visitor can leave and come back.
    const lockKey = `running:${hash(deviceId)}`;
    if (!owner) {
      const running = await getJSON(lockKey);
      if (running) return fail("A check is already running for you. It'll be ready in a moment.", 429);
    }
    await setJSON(lockKey, { at: Date.now() }, 320);

    const jobId = randomBytes(9).toString("base64url");
    await setJSON(`job:${jobId}`, { status: "running", startedAt: Date.now() }, 60 * 60);

    // Progress for the waiting screen: what we spotted on the site, then each search as it finishes.
    // Saved one after another (never two at once), so the latest always wins.
    const startedAt = Date.now();
    const prog = { stage: "site", site: null, total: 0, results: [], them: mode === "rival" };
    let saving = Promise.resolve();
    const saveProgress = () => {
      const snap = JSON.parse(JSON.stringify(prog));
      saving = saving.then(() => setJSJob(snap)).catch(() => {});
    };
    const setJSJob = (snap) => setJSON(`job:${jobId}`, { status: "running", startedAt, progress: snap }, 60 * 60);
    const onProgress = (x) => {
      if (x.stage) prog.stage = x.stage;
      if (x.total) prog.total = x.total;
      if (x.search) prog.results.push(x.search);
      saveProgress();
    };

    async function work() {
  const cost = newCost();
  // Even if we can't open the site, the check can still ask AI about the store (and say we couldn't open it).
  const shop = await readShop(url, { allowUnreachable: true });
  try {
    prog.site = siteSpotted(shop);
  } catch {
    prog.site = [];
  }
  prog.stage = "questions";
  saveProgress();
  // Re-checks of the same store ask the same questions (a fair before and after).
  // v3 search (three phases): its questions are written differently, so older saved sets aren't reused.
  // v6: questions written with the stricter rules (owner details in at most 2, real features only).
  // The location is part of the key: questions written for UK shoppers aren't reused for a check in another country.
  const questionsKey = `questions6:${shop.domain}:${slug(category)}:${mode}${location ? ":" + slug(location) : ""}`;
  const savedQuestions = body.newQuestions === true ? null : await getJSON(questionsKey).catch(() => null);
  const check = await runCheck(shop, { category, extra, location, customs, them: mode === "rival", savedQuestions, onProgress }, cost);
  const costUsd = Math.round(cost.usd * 1000) / 1000;

  // Out of AI credit: stop here; the error handler pauses checks for the rest of the day.
  if (cost.creditOut) throw new Error("Out of API credit: credit balance too low");

  if (check.failed) {
    await countEvent("errors");
    await logScan({ domain: shop.domain, category, extra, owner, ms: Date.now() - started, error: "AI checks didn't complete", errorType: "AI searches failed", system: true, cost: costUsd });
    const err = new Error("Our AI checks didn't complete this time. Please try again in a minute.");
    err.logged = true;
    throw err;
  }

  const v3 = buildReportV3(check, shop, { category });
  const overall = v3.overall;
  const visibility = v3.visibility;
  const id = randomBytes(6).toString("base64url");

  // Before and after: compare with the last check of this store for the same category.
  const latestKey = `latest:${shop.domain}:${slug(category)}`;
  let previous = null;
  try {
    const prevId = await getJSON(latestKey);
    const prev = prevId ? await getJSON(`report:${prevId}`) : null;
    // Only compare like with like: scores from the old method aren't on the same scale.
    // ...and only within the same country (a US check isn't a fair "after" for a UK one).
    if (prev && prev.version === 3 && prev.method === 6 && (prev.market?.label || "") === (check.market?.label || "")) previous = { id: prev.id, overall: prev.overall, visibility: prev.visibility, dataScore: prev.dataScore, createdAt: prev.createdAt };
  } catch {}

  // Score history for this store (last 12 checks), for the "score over time" chart.
  const historyKey = `history:${shop.domain}:${slug(category)}`;
  let history = [];
  try {
    history = ((await getJSON(historyKey)) || []).filter((h) => h && h.m === 6);
  } catch {}

  const report = {
    ...v3,
    id,
    createdAt: new Date().toISOString(),
    subject: mode === "rival" ? "them" : "you",
    customs,
    compareTo: compareTo || null,
    shop: { name: check.profile.names[0] || shop.shopName, domain: shop.domain, platform: shop.platform, productsRead: shop.products.length },
    category,
    extra,
    location,
    market: check.market,
    checks: shop.checks ? summariseChecks(shop.checks) : null,
    costUsd,
    previous,
    // Question version: "up/down since…" only ever compares checks that used the same kind of questions.
    method: 6,
    history: [...history, { at: new Date().toISOString(), overall: null, m: 6 }].slice(-12),
  };
  report.history[report.history.length - 1].overall = overall;

  // Head-to-head on the same searches (no extra AI cost): your store vs theirs.
  if (compareTo) {
    try {
      const other = await loadOther(compareTo);
      report.h2h = computeH2H(report, other, mode === "rival" ? "b" : "a");
    } catch (e) {
      console.error("Head-to-head failed:", e?.message);
    }
  }

  await setJSON(`report:${id}`, report, REPORT_DAYS * 24 * 60 * 60);
  await setJSON(cacheKey, id, CACHE_HOURS * 60 * 60);
  await setJSON(latestKey, id, REPORT_DAYS * 24 * 60 * 60);
  await setJSON(historyKey, report.history, 365 * 24 * 60 * 60).catch(() => {});
  await setJSON(questionsKey, check.questions, 365 * 24 * 60 * 60).catch(() => {});
  const remaining = await recordScan({ deviceId, ip, owner });

  console.log("SCAN", JSON.stringify({ id, domain: shop.domain, category, extra, overall, visibility, owner }));
  await countEvent(owner ? "ownerScans" : "scans");
  await logScan({ id, domain: shop.domain, name: shop.shopName, platform: shop.platform, category, extra: [location, extra].filter(Boolean).join(" · "), overall, visibility, owner, cached: false, ms: Date.now() - started, cost: costUsd });

  return { report, remaining };
    }

    after(async () => {
      try {
        const { report, remaining } = await work();
        await saving;
        await setJSON(`job:${jobId}`, { status: "done", reportId: report.id, remaining }, 60 * 60);
        // A check worked, so there's credit again (e.g. after the owner topped up): un-pause.
        await setJSON(PAUSE_KEY, 0, 1).catch(() => {});
      } catch (e) {
        console.error("Scan failed:", e);
        const kind = errorType(e?.message);
        if (!e?.logged) {
          await countEvent("errors");
          await logScan({ domain: url.slice(0, 80), category, extra, owner, ms: Date.now() - started, error: String(e?.message || "error").slice(0, 160), errorType: kind.type, system: kind.system });
        }
        if (kind.system) await alertOnFailures(e?.message).catch(() => {});
        const raw = String(e?.message || "");
        const noCredit = /credit|billing|balance|quota/i.test(raw);
        // Out of AI credit: pause new checks until tomorrow, so nobody else waits for a check that can't run.
        if (noCredit) await setJSON(PAUSE_KEY, { at: Date.now() }, secondsToMidnight()).catch(() => {});
        const msg = noCredit
          ? "No more checks today. Please check back tomorrow. This didn't use up one of your free checks."
          : /rate.?limit|429|overloaded|529|too many/i.test(raw)
            ? "Lots of people are checking their stores right now. Please try again in a minute. This didn't use up one of your free checks."
            : raw && !/api|key|anthropic|openai|json|redis|upstash/i.test(raw)
              ? `${raw} This didn't use up one of your free checks.`
              : "Something went wrong while scanning. Please try again in a minute. This didn't use up one of your free checks.";
        await saving;
        await setJSON(`job:${jobId}`, { status: "error", error: msg, detail: `${kind.type}: ${raw.slice(0, 200)}` }, 60 * 60);
      } finally {
        await setJSON(lockKey, 0, 1).catch(() => {});
      }
    });

    return reply({ job: jobId, status: "running" }, 202, deviceId, newDevice);
  } catch (e) {
    console.error("Scan failed:", e);
    await countEvent("errors");
    const kind = errorType(e?.message);
    await logScan({ domain: url.slice(0, 80), category, extra, owner, ms: Date.now() - started, error: String(e?.message || "error").slice(0, 160), errorType: kind.type, system: kind.system });
    const msg =
      e?.message && !/api|key|anthropic|openai|json|redis|upstash/i.test(e.message)
        ? e.message
        : "Something went wrong while scanning. Please try again in a minute.";
    return fail(msg, 500);
  }
}
