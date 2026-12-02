// A quick, cheaper check just for outreach emails (owner only).
// The normal check asks 10 shopper questions, searches the web for the store, runs follow-up tests and writes
// a full report. For a first email we only need a few real findings, so this asks 4 shopper questions and
// reads the site checklist (free). The full check only runs later, for stores that reply.
import Anthropic from "@anthropic-ai/sdk";
import { readShop } from "./shop";
import { textOf, parseJson, newCost, addCost } from "./analyse";
import { shopperSearch, nameKeys } from "./search3";
import { readiness } from "./playbook";

const client = new Anthropic({ maxRetries: 2 });
const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
const QUICK_QUESTIONS = Math.max(2, Math.min(6, Number(process.env.OUTREACH_QUESTIONS || 4)));

const clean = (v, max = 200) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const today = () => new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

async function writeQuestions({ storeName, category, location, extra, shop }, cost) {
  const prompt = `Today is ${today()}. Write ${QUICK_QUESTIONS} questions that a real shopper might type into an AI assistant, to test whether AI recommends this independent store. Never name the store.

STORE: ${storeName} (${shop.domain})
SELLS: ${category}
BASED / CUSTOMERS: ${location || "work it out from the site"}
DETAILS: ${extra || "none"}
COLLECTIONS: ${(shop.collections || []).slice(0, 20).join(", ") || "unknown"}
SOME PRODUCTS: ${(shop.products || []).slice(0, 20).map((p) => `${p.title}${p.price ? ` (${p.price})` : ""}`).join("; ") || "unknown"}

Mix:
- 2 "home turf" questions: the store's speciality, e.g. "best vegan candles UK" or "natural skincare shop in London".
- 1 gift or occasion question for something they really sell, with a realistic budget.
- 1 question for a specific type of product they sell.
Short, natural wording, like a real person typing. UK spelling and £ if UK.
Reply with JSON only: {"questions": [{"q": "...", "group": "speciality" or "everyday"}]}`;
  let found = null;
  for (let attempt = 0; attempt < 2 && !found; attempt++) {
    const res = await client.messages.create({ model: MODEL, max_tokens: 2000, messages: [{ role: "user", content: attempt ? `${prompt}\n\nIMPORTANT: reply with the JSON object only.` : prompt }] });
    addCost(cost, res, "audit");
    try {
      found = parseJson(textOf(res));
    } catch {}
  }
  if (!found) throw new Error("We couldn't write shopper questions for this store. Please try again.");
  const list = (found.questions || []).map((x) => ({ question: clean(x.q || x.question, 160), group: x.group === "speciality" ? "speciality" : "everyday" })).filter((x) => x.question.length > 8);
  return list.slice(0, QUICK_QUESTIONS).map((x) => ({ ...x, label: x.group === "speciality" ? "Home turf" : "Everyday", homeTurf: x.group === "speciality" }));
}

const LEVEL = { top: "AI's first pick", rec: "recommended", men: "mentioned in passing", fnc: "AI looked at their site but picked others", nf: "not found at all", none: "AI named no shops" };

export async function quickCheck({ url, storeName, category, location = "", extra = "" }) {
  const cost = newCost();
  const shop = await readShop(url, { allowUnreachable: true });
  const name = storeName || shop.shopName;
  const uk = /united kingdom|\buk\b|england|scotland|wales|britain|london|manchester|leeds|bristol|lancashire|\.uk$/i.test(`${location} ${shop.domain}`);
  const market = { label: location || (uk ? "United Kingdom" : ""), country: uk ? "GB" : null };
  const questions = await writeQuestions({ storeName: name, category, location, extra, shop }, cost);
  if (questions.length < 2) throw new Error("We couldn't write shopper questions for this store. Please try again.");
  const keys = nameKeys(shop, { names: [name] });
  const rows = await Promise.all(questions.map((q) => shopperSearch(q, shop, keys, market, "", cost)));
  if (cost.creditOut) throw new Error("Out of API credit: credit balance too low");
  const done = rows.filter((r) => r.ok);
  if (done.length < 2) throw new Error("Too many searches failed. Please try again in a minute.");
  const ready = readiness(shop, {});

  return {
    kind: "quick",
    createdAt: new Date().toISOString(),
    store: name,
    domain: shop.domain,
    url: shop.origin,
    category,
    location,
    extra,
    searches: done.map((r) => ({
      shopperAsked: r.question,
      result: `${LEVEL[r.level] || r.level}${r.position && ["top", "rec"].includes(r.level) ? ` (#${r.position})` : ""}`,
      aiPicked: (r.picks || []).slice(0, 5),
      lookedAtTheirSite: Boolean(r.sawSite),
      answer: String(r.text || "").slice(0, 900),
    })),
    siteChecksFailed: ready.filter((x) => x.ok === false).map((x) => `${x.title}: ${x.detail || ""}`),
    siteChecksPassed: ready.filter((x) => x.ok === true).map((x) => x.title),
    costUsd: Math.round(cost.usd * 1000) / 1000,
  };
}
