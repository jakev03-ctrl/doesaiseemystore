// Outreach helper (owner only): read a store's website, then write a friendly first email from its check.
// The email's wording lives here, so it's easy to change in one place.
import Anthropic from "@anthropic-ai/sdk";
import { readShop, getText, stripHtml } from "./shop";
import { textOf, parseJson, newCost, addCost } from "./analyse";
import { getJSON, setJSON } from "./store";
import { fullToken } from "./limits";

const client = new Anthropic({ maxRetries: 2 });
const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
// Reading a store's details is simple, so it uses the cheaper model.
const READ_MODEL = process.env.CLAUDE_SEARCH_MODEL || "claude-haiku-5-5";
export const SITE = process.env.SITE_URL || "https://www.doesaiseemystore.com";
// Where happy stores can leave a review (change it in Vercel settings if Trustpilot gives you a different link).
const REVIEW_LINK = process.env.OUTREACH_REVIEW_LINK || "https://uk.trustpilot.com/review/doesaiseemystore.com";

// ---- Your signature (temporary: swap in the new one here, or set OUTREACH_SIGNATURE in Vercel) ----
export const SIGNATURE = (process.env.OUTREACH_SIGNATURE || "Kind regards,\n\nJake\nFounder, DoesAISeeMyStore\nwww.doesaiseemystore.com\nInstagram: @doesaiseemystore · LinkedIn: DoesAISeeMyStore").replace(/\\n/g, "\n");
// The free offer's end date (change it in Vercel with OUTREACH_FREE_UNTIL, e.g. "1 March").
export const FREE_UNTIL = process.env.OUTREACH_FREE_UNTIL || "1 February";

const clean = (v, max = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// ---- Finding the store's email address (from its own pages, never guessed by AI) ----
const JUNK = /\.(png|jpe?g|gif|webp|svg|css|js)$|example\.|sentry|wixpress|domain\.com|email\.com|yourname|yourdomain|godaddy|\.ingest\.|cloudflare|shopify\.com$|klaviyo|mailchimp|placeholder|test@|noreply|no-reply|donotreply/i;

function decodeCf(hex) {
  try {
    const key = parseInt(hex.slice(0, 2), 16);
    let out = "";
    for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
    return out;
  } catch {
    return "";
  }
}

export function findEmails(htmls, domain = "") {
  const found = new Map(); // email -> where we saw it
  const add = (raw, where) => {
    const e = String(raw || "").trim().replace(/^mailto:/i, "").split("?")[0].replace(/[.,;:)]+$/, "").toLowerCase();
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e) || e.length > 80 || JUNK.test(e)) return;
    if (/^[a-f0-9]{16,}@/.test(e)) return; // tracking ids, not people
    if (!found.has(e)) found.set(e, where);
  };
  for (const { html, where } of htmls) {
    const h = String(html || "");
    for (const m of h.matchAll(/data-cfemail="([0-9a-f]+)"/gi)) add(decodeCf(m[1]), where);
    for (const m of h.matchAll(/email-protection#([0-9a-f]+)/gi)) add(decodeCf(m[1]), where);
    for (const m of h.matchAll(/mailto:([^"'\s<>]+)/gi)) {
      try {
        add(decodeURIComponent(m[1]), where);
      } catch {
        add(m[1], where);
      }
    }
    const text = h.replace(/&#64;|&#x40;|\[at\]|\(at\)/gi, "@").replace(/<[^>]+>/g, " ");
    for (const m of text.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) add(m[0], where);
  }
  const root = String(domain).replace(/^www\./, "").split(".")[0];
  const score = (e) => (root && e.split("@")[1].includes(root) ? 0 : 10) + (/^(hello|hi|info|contact|shop|sales|enquiries|enquiry|team|studio)@/.test(e) ? 0 : 3) + (/^(support|help|orders|customer)/.test(e) ? 2 : 0);
  return [...found.entries()].sort((a, b) => score(a[0]) - score(b[0])).map(([email, where]) => ({ email, where }));
}

async function ask(prompt, maxTokens, cost, model = MODEL) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    // If the cheaper model doesn't give a usable answer twice, the last try uses the main model.
    const use = attempt === 2 ? MODEL : model;
    try {
      const res = await client.messages.create({
        model: use,
        // Plenty of room: newer models can think before answering, and a cut-off answer has no JSON.
        max_tokens: Math.max(maxTokens, 2000),
        messages: [{ role: "user", content: attempt === 0 ? prompt : `${prompt}\n\nIMPORTANT: reply with the JSON object only, nothing else.` }],
      });
      addCost(cost, res, use === MODEL ? "audit" : "search");
      const text = textOf(res);
      try {
        return parseJson(text);
      } catch {
        last = new Error(`The AI's answer couldn't be read (${res.stop_reason || "no reason"}: "${text.replace(/\s+/g, " ").slice(0, 80) || "empty"}")`);
      }
    } catch (e) {
      last = e;
      if (/credit|billing|balance|quota|authentication|api key|401/i.test(String(e?.message))) break;
    }
  }
  throw last;
}

// ---- Step 1: read the store ----
export async function readForOutreach(url) {
  const shop = await readShop(url);
  const pages = shop.pages || {};
  // Raw pages (not just their text) so we can find email links too.
  const [homeHtml, contactHtml, aboutHtml] = await Promise.all([
    getText(shop.origin, 9000),
    pages.contact?.url ? getText(pages.contact.url, 8000) : Promise.resolve(""),
    pages.about?.url ? getText(pages.about.url, 8000) : Promise.resolve(""),
  ]);
  const emails = findEmails(
    [
      { html: contactHtml, where: "Contact page" },
      { html: homeHtml, where: "Homepage" },
      { html: aboutHtml, where: "About page" },
    ],
    shop.domain
  );

  const siteText = [
    `Website: ${shop.domain}`,
    `HOMEPAGE: ${clean(shop.pageText || stripHtml(homeHtml), 5000)}`,
    pages.about?.text ? `ABOUT PAGE: ${clean(pages.about.text, 3000)}` : "",
    pages.contact?.text ? `CONTACT PAGE: ${clean(pages.contact.text, 1500)}` : "",
    pages.stores?.text ? `SHOPS PAGE: ${clean(pages.stores.text, 1200)}` : "",
    shop.collections?.length ? `COLLECTIONS: ${shop.collections.slice(0, 25).join(", ")}` : "",
    shop.products?.length ? `SOME PRODUCTS: ${shop.products.slice(0, 25).map((p) => `${p.title}${p.price ? ` (${p.price})` : ""}`).join("; ")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  const cost = newCost();
  const d = await ask(
    `You're helping a small UK business write a friendly first email to an independent online store. Read the store's own website below and reply with JSON only:
{
 "storeName": "the store's name as they write it",
 "contactName": "first name of the founder or owner if the site clearly names them (e.g. 'I'm Karen, founder of...'), otherwise empty",
 "location": "where they're based, e.g. 'Angel, Islington, London, UK', or empty if the site doesn't say",
 "category": "what they sell, the way a shopper would describe it, at most 12 words",
 "extra": "1 or 2 short sentences: who runs it, what makes them different, values, and whether they also have a shop. Facts from the site only. At most 280 characters",
 "liked": "one genuine, specific thing about the store that finishes the sentence 'I came across [store] and loved ...', written to the owner, e.g. 'your hand-packed Yorkshire teas' or 'how every brand you stock is tested by your team'. At most 12 words, from facts on the site, no exaggeration",
 "sells": "online only" | "own shop + online" | "online + stockists" | "unknown"
}
Never invent anything. If you're unsure of a field, leave it empty.

${siteText}`,
    700,
    cost,
    READ_MODEL
  );

  const existing = await findExisting(shop.domain);
  return {
    url: shop.origin,
    domain: shop.domain,
    storeName: clean(d.storeName, 80) || shop.shopName,
    contactName: clean(d.contactName, 40).split(" ")[0],
    email: emails[0]?.email || "",
    emailWhere: emails[0]?.where || "",
    otherEmails: emails.slice(1, 4).map((e) => e.email),
    location: clean(d.location, 60),
    category: clean(d.category, 80),
    extra: clean(d.extra, 300),
    liked: clean(d.liked, 160).replace(/^that\s+/i, "").replace(/[.]$/, ""),
    sells: clean(d.sells, 30),
    already: existing ? { store: existing.store, emailedAt: existing.emailedAt } : null,
    costUsd: Math.round(cost.usd * 1000) / 1000,
  };
}

// ---- Step 2: the three findings, from the real check ----
const LEVEL = { top: "AI's first pick", rec: "recommended", men: "mentioned in passing", fnc: "AI looked at their site but picked others", nf: "not found at all" };

function digest(report) {
  const name = report.shop?.name || report.shop?.domain || "the store";
  const q = (report.questions || []).map((x) => ({
    shopperAsked: x.question,
    ownQuestion: x.mine || undefined,
    result: x.level ? `${LEVEL[x.level] || x.level}${x.position && ["top", "rec"].includes(x.level) ? ` (#${x.position})` : ""}` : x.ok === false ? "search failed" : "",
    aiPicked: (x.picks || []).slice(0, 4).map((p) => (p === "@self" ? name : p)),
    why: x.verdict || undefined,
  }));
  const d = {
    store: name,
    website: report.shop?.domain,
    sells: report.category,
    based: report.location || report.market?.label || "",
    searches: q,
    storesAIPickedInstead: (report.instead || []).slice(0, 5).map((x) => ({ name: x.name, why: x.why || "" })),
    summary: (report.glance || []).map((g) => `${g.lead} ${g.para}`),
    whatAISaysAboutThem: (report.accuracy || []).map((a) => ({ topic: a.topic, ai: a.ai, theirSite: a.store, verdict: a.verdict })),
    knownByName: report.web?.known ?? null,
    webSummary: report.web?.summary || "",
    siteChecksFailed: (report.ready || []).filter((x) => x.ok === false).map((x) => `${x.title}: ${x.detail || ""}`),
    fixes: (report.steps || []).slice(0, 5).map((s) => `${s.title}: ${s.evidence || ""}`),
    closerLook: report.replay
      ? { question: report.replay.question, why: (report.replay.why || []).map((w) => `${w.title}: ${w.detail}`), theirMatchingProduct: report.replay.match || null }
      : null,
  };
  return JSON.stringify(d).slice(0, 16000);
}

// The results the email is written from: a full report, or the quick outreach check.
export function digestOf(found) {
  if (found?.kind === "quick") {
    const { store, domain, category, location, searches, siteChecksFailed, siteChecksPassed } = found;
    return { name: store, text: JSON.stringify({ store, website: domain, sells: category, based: location, searches, siteChecksFailed, siteChecksPassed }).slice(0, 14000) };
  }
  return { name: found.shop?.name || found.shop?.domain, text: digest(found) };
}

export async function writeFindings(found, { avoid = [] } = {}) {
  const { name, text } = digestOf(found);
  const cost = newCost();
  const out = await ask(
    `Write the 3 "Here's what stood out" points and the subject line for a short, friendly first email to the owner of ${name}, an independent online store. We checked whether AI recommends them when shoppers ask what to buy. Results are below.

Rules for the points:
- Each point is ONE short sentence (at most 20 words) in plain English, written to the owner ("you", "your").
- Use only facts from the results. Never invent, guess or exaggerate.
- Be specific: the real thing a shopper asked (in plain words), the real store AI picked instead, real products or prices if the results name them.
- A good set: 1) good news if there is any (AI recommended them, or knows them by name), 2) a missed chance (a shopper question where AI sent people to another named store, ideally for something they sell themselves), 3) one concrete thing on their website that AI can't see or gets wrong, which the owner could check in seconds.
- If there's no good news, give three useful findings and keep the tone encouraging and calm, never alarming.
- Never mention scores, ranks, percentages, how many searches or questions were run, "out of", or the names of any AI tools or models. Just say "AI".
- UK spelling. No exclamation marks, no emojis, no dashes as punctuation.
${avoid.length ? `- These points were already suggested and the owner wants different ones, so don't repeat them:\n${avoid.map((p) => `  * ${p}`).join("\n")}\n` : ""}
Subject line: under 80 characters, calm and specific, not clickbait. For example: "${name}: what AI recommends when shoppers ask for natural skincare".

Also give each point a label: "good" (good news), "missed" (a missed chance), or "fix" (something on their site to fix).

Reply with JSON only: {"subject": "...", "points": [{"label": "good", "text": "..."}, {"label": "missed", "text": "..."}, {"label": "fix", "text": "..."}]}

RESULTS:
${text}`,
    900,
    cost
  );
  const raw = (Array.isArray(out.points) ? out.points : []).map((p) => (typeof p === "string" ? { text: p } : p || {}));
  const kept = raw.map((p) => ({ text: clean(p.text, 400), label: ["good", "missed", "fix"].includes(p.label) ? p.label : "" })).filter((p) => p.text).slice(0, 3);
  if (kept.length < 3) throw new Error("The email writer didn't come back with three points. Please try again.");
  return {
    subject: clean(out.subject, 120) || `${name}: what AI recommends to your shoppers`,
    points: kept.map((p) => p.text),
    labels: kept.map((p) => p.label),
    costUsd: Math.round(cost.usd * 1000) / 1000,
  };
}

// ---- The email itself (your template, word for word, with the store's details filled in) ----
export function reportLink(id, full = false) {
  if (!id) return "";
  return full ? `${SITE}/report/${id}?access=${fullToken(id)}` : `${SITE}/report/${id}`;
}

export function buildEmail({ store, contactName, liked, points, reportId, withLink }) {
  const hello = `Good morning ${contactName || `${store} Team`},`;
  const like = String(liked || "").replace(/^loved\s+/i, "").trim();
  const intro = like ? `I came across ${store} and loved ${like}, so we checked how AI sees you.` : `I came across ${store}, so we checked how AI sees you.`;
  const link = withLink ? `You can see some of your results here: ${reportLink(reportId)}\n\n` : "";
  return `${hello}

I'm Jake, founder of DoesAISeeMyStore. More and more shoppers now ask AI what to buy, from ChatGPT and Claude to Google's AI Overviews, and it often recommends the same few big names. We help independent stores get seen too, so more of the right customers can find you.

${intro}

Here's what we found:

${points.map((p) => `- ${p}`).join("\n")}

${link}These are just three of our findings. Your full report shows every search we ran, which stores AI picks instead and why, and a simple step-by-step plan to get recommended more.

So, how much does this cost? Nothing. Full reports and support are free until ${FREE_UNTIL}.

Just reply to this email and we'll send your report over.

${SIGNATURE}`;
}

// The reply for when a store says "yes please": their full report and a gentle review ask.
export function buildFollowUp(rec) {
  const hello = `Good morning ${rec.contactName || `${rec.store} Team`},`;
  return {
    to: rec.to || "",
    subject: rec.subject ? `Re: ${rec.subject.replace(/^re:\s*/i, "")}` : `Your AI report for ${rec.store}`,
    body: `${hello}

Thanks for getting back to us. Here's the full report for ${rec.store}:

${reportLink(rec.reportId, true)}

It shows every shopper search we ran, which stores AI picked instead and why, and a step-by-step plan of fixes for your store, starting with the quickest.

If anything's unclear, just reply and we'll be happy to help. And if you find it useful, we'd really appreciate an honest review here: ${REVIEW_LINK}

${SIGNATURE}`,
  };
}

// ---- The outreach list (kept in the database) ----
const LIST_KEY = "outreach:list";
const KEEP = 5 * 365 * 24 * 60 * 60;

export async function loadList() {
  const list = await getJSON(LIST_KEY).catch(() => null);
  return Array.isArray(list) ? list : [];
}

async function saveList(list) {
  await setJSON(LIST_KEY, list.slice(0, 2000), KEEP);
}

const bare = (d) => String(d || "").toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];

export async function findExisting(domain) {
  const d = bare(domain);
  return d ? (await loadList()).find((r) => bare(r.domain) === d) || null : null;
}

export async function addRecord(r) {
  const list = await loadList();
  const rec = {
    id: Math.random().toString(36).slice(2, 10),
    store: clean(r.store, 80) || bare(r.domain),
    domain: bare(r.domain),
    to: clean(r.to, 80),
    contactName: clean(r.contactName, 40),
    subject: clean(r.subject, 140),
    reportId: clean(r.reportId, 20).replace(/[^A-Za-z0-9_-]/g, ""),
    // The quick check behind the first email, and what's needed to run the full check if they reply.
    quickId: clean(r.quickId, 20).replace(/[^A-Za-z0-9_-]/g, ""),
    url: clean(r.url, 200),
    category: clean(r.category, 80),
    location: clean(r.location, 60),
    extra: clean(r.extra, 300),
    emailedAt: /^\d{4}-\d{2}-\d{2}/.test(r.emailedAt || "") ? r.emailedAt : new Date().toISOString(),
    replied: false,
    reviewed: false,
    note: clean(r.note, 200),
  };
  if (!rec.domain && !rec.store) throw new Error("Please add the store's name or website.");
  list.unshift(rec);
  await saveList(list);
  return rec;
}

export async function updateRecord(id, changes) {
  const list = await loadList();
  const rec = list.find((r) => r.id === id);
  if (!rec) throw new Error("We couldn't find that store in your list.");
  if ("replied" in changes) rec.replied = Boolean(changes.replied);
  if ("reviewed" in changes) rec.reviewed = Boolean(changes.reviewed);
  if ("note" in changes) rec.note = clean(changes.note, 200);
  if ("to" in changes) rec.to = clean(changes.to, 80);
  if ("reportId" in changes) rec.reportId = clean(changes.reportId, 20).replace(/[^A-Za-z0-9_-]/g, "");
  await saveList(list);
  return rec;
}

export async function removeRecord(id) {
  const list = await loadList();
  await saveList(list.filter((r) => r.id !== id));
}

export async function getRecord(id) {
  return (await loadList()).find((r) => r.id === id) || null;
}
