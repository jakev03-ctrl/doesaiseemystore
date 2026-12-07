"use client";

import { useEffect, useRef, useState } from "react";

// The screen people watch while a check runs. It shows real progress from the server
// (what we spotted on the site, then how each search went), but never the actual questions.
// It only displays: nothing here changes the check itself.

const FACTS = [
  "Most shoppers only look at the first 2 or 3 stores AI suggests.",
  "AI reads delivery times and returns policies when choosing who to recommend.",
  "Reviews AI can find are one of the biggest reasons it picks a store.",
  "AI assistants compare stores in seconds, not pages of search results.",
  "Clear product details make it much easier for AI to recommend you.",
  "AI often picks the same few big names, unless it finds a reason to pick you.",
  "AI answers change from day to day, so checking again after a fix shows real progress.",
  "Being mentioned on other websites helps AI trust a store.",
  "AI likes stores that say clearly who they are, what they sell and where they deliver.",
  "Gift questions are some of the most common things shoppers ask AI.",
  "A store AI can't read properly is a store it can't recommend.",
  "Small, specialist stores can beat big names when AI understands what makes them different.",
];

const LEVEL = { top: "y", rec: "y", men: "m", fnc: "n", nf: "n", none: "n", fail: "f" };
const ITEM_GAP = 800; // ms between site facts appearing
const BLOCK_GAP = 550; // ms between search blocks appearing

// "candles" works in a sentence; a long list of things doesn't.
function shortWhat(category) {
  const c = String(category || "").replace(/\s+/g, " ").trim().toLowerCase();
  return c.length >= 2 && c.length <= 32 && !/[,;]/.test(c) ? c : "";
}

function Count({ to, delay }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setN(to);
      return;
    }
    let frame;
    let start = null;
    const tick = (now) => {
      if (start === null) start = now + delay;
      const p = Math.max(0, Math.min(1, (now - start) / 1200));
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [to, delay]);
  return <b className="ws-num">{n}</b>;
}

export default function WaitScreen({ progress, startAt, category, them = false, finished = false }) {
  const [now, setNow] = useState(() => Date.now());
  const [shown, setShown] = useState(0);
  const siteAt = useRef(null);
  const tallyAt = useRef(null);
  const writingAt = useRef(null);
  const pct = useRef(2);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);

  const p = progress || {};
  const site = Array.isArray(p.site) ? p.site : null;
  const results = Array.isArray(p.results) ? p.results : [];
  const total = Math.max(p.total || 10, results.length);
  const start = startAt || now;

  if (site && siteAt.current === null) siteAt.current = now;
  const siteDone = site && now - siteAt.current >= site.length * ITEM_GAP + 1400;
  const searching = ["asking", "writing"].includes(p.stage);
  if (tallyAt.current === null && ((siteDone && searching) || finished)) tallyAt.current = now;
  const tally = tallyAt.current !== null;

  // Blocks appear one at a time, catching up with the searches that have finished.
  useEffect(() => {
    if (!tally) return;
    const target = results.length;
    if (shown >= target) return;
    const t = setTimeout(() => setShown((s) => Math.min(target, s + 1)), finished ? 120 : shown === 0 ? 700 : BLOCK_GAP);
    return () => clearTimeout(t);
  }, [tally, shown, results.length, finished]);

  const writing = tally && p.stage === "writing" && shown >= results.length;
  if (writing && writingAt.current === null) writingAt.current = now;

  const phase = finished ? "done" : !tally ? "site" : writing ? "writing" : "asking";
  const you = them ? "them" : "you";
  const your = them ? "their" : "your";
  const what = shortWhat(category);

  // Status line: general, never the real questions.
  const rotate = (list, since, every) => list[Math.min(list.length - 1, Math.floor((now - since) / every))];
  const cycle = (list, since, every) => list[Math.floor((now - since) / every) % list.length];
  let status;
  if (phase === "site") {
    status = !site
      ? rotate([`Reading ${your} website like AI does…`, `Checking ${your} products, delivery and returns pages…`], start, 6000)
      : rotate([`Seeing what AI can and can't read…`, "Thinking like a shopper…", "Getting the shopper questions ready…"], siteAt.current, 5000);
  } else if (phase === "asking") {
    status = cycle(
      [
        what ? `Asking AI to recommend ${what}…` : `Asking AI to recommend stores like ${them ? "theirs" : "yours"}…`,
        "Asking AI for gift ideas…",
        what ? `Asking AI where to buy ${what}…` : "Asking AI where shoppers should buy…",
        `Asking AI what it thinks of ${them ? "the" : "your"} store…`,
        "Seeing which stores AI picks…",
      ],
      tallyAt.current,
      4500
    );
  } else if (phase === "writing") {
    status = rotate(["Seeing who AI recommends instead…", them ? "Writing how to beat them…" : "Writing your fixes…", `Building ${your} report…`], writingAt.current, 6000);
  } else status = `${them ? "Their" : "Your"} report is ready`;

  // Progress: real stages, and it never goes backwards or sits still at the end.
  let target;
  if (phase === "done") target = 100;
  else if (phase === "site") target = site ? 28 : 4 + 22 * (1 - Math.exp(-(now - start) / 25000));
  else if (phase === "asking") target = 28 + 52 * (shown / total);
  else target = 80 + 17 * (1 - Math.exp(-(now - writingAt.current) / 35000));
  pct.current = Math.max(pct.current, target);
  const value = Math.round(pct.current);

  const right = phase === "site" ? `Step 1 of 3: ${your} website` : phase === "asking" ? `Searches done: ${shown} of ${total}` : phase === "writing" ? `Step 3 of 3: ${your} report` : "All done";
  const levels = results.slice(0, shown).map((l) => LEVEL[l] || "n");
  const rec = levels.filter((l) => l === "y").length;
  const good = site ? site.filter((x) => x.ok).length : 0;
  const fixes = site ? site.length - good : 0;
  const leaving = tally && now - tallyAt.current < 600;
  const fact = Math.floor(Math.max(0, now - start) / 6500) % FACTS.length;

  return (
    <div className={`ws ws-${phase}`} aria-live="polite">
      <div className="ws-top">
        <span className="ws-status" key={status}>
          {phase === "done" ? "✓ " : ""}
          {status}
        </span>
        <span className="ws-pct">{value}%</span>
      </div>
      <div className="ws-track">
        <div className="ws-fill" style={{ width: `${pct.current}%` }} />
      </div>
      <div className="ws-sub">
        <span>Usually about 2 minutes</span>
        <span>{right}</span>
      </div>

      <div className="ws-stage">
        {(!tally || leaving) && (
          <div className={`ws-panel ws-site${leaving ? " out" : ""}`}>
            <h4>What we spotted on {them ? "their" : "your"} site</h4>
            {!site && (
              <div className="ws-skel">
                <i />
                <i />
                <i />
              </div>
            )}
            {site &&
              site.map((x, i) => (
                <div className="ws-item" key={i} style={{ animationDelay: `${i * ITEM_GAP}ms` }}>
                  <span className={`ws-ic ${x.ok ? "ok" : "no"}`} style={{ animationDelay: `${i * ITEM_GAP + 120}ms` }}>
                    {x.ok ? "✓" : "✗"}
                  </span>
                  <span>
                    {x.count ? (
                      <>
                        <Count to={x.count} delay={i * ITEM_GAP} /> {x.text}
                      </>
                    ) : (
                      x.text
                    )}
                  </span>
                </div>
              ))}
          </div>
        )}

        {tally && (
          <div className="ws-panel ws-tally">
            {site && (
              <div className="ws-chips">
                {good > 0 && <span className="ws-chip">✓ Site checked: {good} good</span>}
                {fixes > 0 && <span className="ws-chip warn">{fixes === 1 ? "1 thing to fix" : `${fixes} things to fix`}</span>}
              </div>
            )}
            <h4>{phase === "done" ? "Result" : "So far"}</h4>
            <div className="ws-bigrow">
              <span className="ws-big" key={rec}>
                {rec}
              </span>
              {shown > 0 && <span className="ws-of">of {shown}</span>}
            </div>
            <p className="ws-tl">{shown > 0 ? `searches where AI recommended ${you}` : "Waiting for the first search to finish…"}</p>
            <div className="ws-blocks" style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 46px))` }}>
              {Array.from({ length: total }, (_, i) => (
                <span key={i} className={`ws-b${i < shown ? ` on ${levels[i]}` : i === shown && phase === "asking" ? " next" : ""}`} />
              ))}
            </div>
            {phase === "writing" ? (
              <p className="ws-legend ws-note">All {total} searches done. Now writing {your} report{them ? "" : " and fixes"}…</p>
            ) : (
              <p className="ws-legend">
                <span><em className="y" />Recommended</span>
                <span><em className="m" />Mentioned</span>
                <span><em className="n" />Not picked</span>
              </p>
            )}
          </div>
        )}
      </div>

      {phase !== "done" ? (
        <p className="ws-fact" key={fact}>
          <b>Did you know?</b> {FACTS[fact]}
        </p>
      ) : (
        <p className="ws-ready">Opening {your} report…</p>
      )}
      <p className="ws-leave">You can leave this page. {them ? "The" : "Your"} report will be waiting when you come back.</p>
    </div>
  );
}
