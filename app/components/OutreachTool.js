"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

async function api(body) {
  const res = await fetch("/api/admin/outreach", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

function when(iso) {
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// The full check (the same one as the homepage form, as "a competitor's" store). Returns the report id.
export async function runFullCheck({ url, category, location, extra }) {
  const res = await fetch("/api/scan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, category, location, extra, mode: "rival" }),
  });
  const start = await res.json().catch(() => ({}));
  if (!res.ok && !start.job) throw new Error(start.error || "The check didn't start. Please try again.");
  let id = start.id || "";
  while (!id) {
    await pause(3000);
    const s = await (await fetch(`/api/scan?job=${start.job}`)).json().catch(() => ({}));
    if (s.status === "done") id = s.report?.id;
    else if (s.status === "error" || s.status === "missing") throw new Error(s.error || "The check didn't finish. Please try again.");
  }
  return id;
}

// The quick outreach check (4 shopper questions). Returns its id.
async function runQuickCheck(input) {
  const { job } = await api({ action: "check", ...input });
  for (;;) {
    await pause(3000);
    const s = await api({ action: "job", job });
    if (s.status === "done") return s.quickId;
    if (s.status === "error") throw new Error(s.error || "The check didn't finish. Please try again.");
  }
}

export function mailto(to, subject, body) {
  return `mailto:${encodeURIComponent(to || "")}?subject=${encodeURIComponent(subject || "")}&body=${encodeURIComponent(String(body || "").replace(/\n/g, "\r\n"))}`;
}

export function CopyButton({ text, label }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="secondary"
      disabled={!text}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {}
      }}
    >
      {done ? "Copied" : label}
    </button>
  );
}

const FIELDS = [
  ["storeName", "Store name"],
  ["contactName", "Say hello to (first name)"],
  ["email", "Their email"],
  ["location", "Location"],
  ["category", "What they sell", true],
  ["extra", "Extra details for the check", true],
  ["liked", "Something we liked: \"We came across them and loved that…\"", true],
];

// The "Create email" tool: website in, ready-to-send email out.
export default function OutreachTool() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [stage, setStage] = useState("start"); // start, reading, found, checking, writing, email, saved
  const [d, setD] = useState(null);
  const [withLink, setWithLink] = useState(false);
  const [error, setError] = useState("");
  const [reportId, setReportId] = useState("");
  const [quickId, setQuickId] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [mail, setMail] = useState(null); // { to, subject, body, points }
  const timer = useRef(null);

  useEffect(() => () => clearInterval(timer.current), []);

  async function read() {
    setError("");
    setStage("reading");
    try {
      const data = await api({ action: "read", url });
      setD(data);
      setStage("found");
    } catch (e) {
      setError(e.message);
      setStage("start");
    }
  }

  async function runCheck() {
    if (!d.category || d.category.length < 2) return setError("Add what they sell first.");
    setError("");
    setStage("checking");
    setElapsed(0);
    const t0 = Date.now();
    clearInterval(timer.current);
    timer.current = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    try {
      const input = { url: d.url || url, store: d.storeName, category: d.category, location: d.location, extra: d.extra };
      // With the link in the email they need a real report, so that runs the full check. Otherwise the quick one.
      if (withLink) {
        const id = await runFullCheck(input);
        setReportId(id);
        await write({ reportId: id }, []);
      } else {
        const id = await runQuickCheck(input);
        setQuickId(id);
        await write({ quickId: id }, []);
      }
    } catch (e) {
      setError(e.message);
      setStage("found");
    } finally {
      clearInterval(timer.current);
    }
  }

  async function write(ids, avoid = []) {
    setError("");
    setStage("writing");
    try {
      const data = await api({ action: "write", ...ids, store: d.storeName, contactName: d.contactName, liked: d.liked, withLink, avoid });
      setMail({ to: d.email, subject: data.subject, body: data.body, points: data.points, seen: [...avoid, ...data.points] });
      setStage("email");
    } catch (e) {
      setError(e.message);
      setStage(mail ? "email" : "found");
    }
  }

  async function markEmailed() {
    setError("");
    try {
      await api({ action: "save", record: { store: d.storeName, domain: d.domain, to: mail.to, contactName: d.contactName, subject: mail.subject, reportId, quickId, url: d.url || url, category: d.category, location: d.location, extra: d.extra } });
      setStage("saved");
      router.refresh();
    } catch (e) {
      setError(e.message);
    }
  }

  function reset() {
    setUrl("");
    setD(null);
    setMail(null);
    setReportId("");
    setQuickId("");
    setError("");
    setStage("start");
  }

  const set = (k) => (e) => setD({ ...d, [k]: e.target.value });
  const busy = ["reading", "checking", "writing"].includes(stage);

  return (
    <div className="card outreach">
      <div className="ostep">
        <span className={`onum${d ? " done" : ""}`}>1</span>
        <b>Store website</b>
      </div>
      <form
        className="orow"
        onSubmit={(e) => {
          e.preventDefault();
          if (url.trim() && !busy) read();
        }}
      >
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="e.g. www.theirstore.co.uk" disabled={busy || stage === "saved"} />
        <button type="submit" className={d ? "secondary" : ""} disabled={!url.trim() || busy || stage === "saved"}>
          {stage === "reading" ? "Reading…" : d ? "Read again" : "Read store"}
        </button>
      </form>
      {stage === "reading" && <p className="muted small">Reading their homepage, About and Contact pages. This takes about 20 to 40 seconds.</p>}

      {d && (
        <>
          <div className="ostep">
            <span className={`onum${reportId || quickId ? " done" : ""}`}>2</span>
            <b>Check what we found</b>
            <em>Change anything that's wrong before running the check</em>
          </div>
          {d.already && (
            <p className="owarn">
              You already emailed <b>{d.already.store}</b> on {when(d.already.emailedAt)}. You can still carry on if you want to.
            </p>
          )}
          <div className="ogrid">
            {FIELDS.map(([k, label, wide]) => (
              <label key={k} className={wide ? "wide" : ""}>
                <span>
                  {label}
                  {k === "email" && d.emailWhere && <small className="ofound"> found on {d.emailWhere}</small>}
                  {k === "email" && !d.email && <small className="owarn-t"> not found: check their Contact page, or use their contact form</small>}
                  {k === "liked" && <small className="owarn-t"> written by AI, check it</small>}
                  {k === "contactName" && !d.contactName && <small className="muted"> not found: we'll write "Dear the {d.storeName} team"</small>}
                </span>
                {k === "extra" || k === "liked" ? <textarea rows={2} value={d[k] || ""} onChange={set(k)} disabled={busy} /> : <input value={d[k] || ""} onChange={set(k)} disabled={busy} />}
              </label>
            ))}
          </div>
          {d.otherEmails?.length > 0 && <p className="muted small">Other addresses on their site: {d.otherEmails.join(", ")}</p>}
          <label className="ocheck">
            <input type="checkbox" checked={withLink} onChange={(e) => setWithLink(e.target.checked)} disabled={busy} /> Put the report link in the email (runs the full check, so it costs more. Normally off: we ask if they'd like it instead)
          </label>

          <div className="ostep">
            <span className={`onum${reportId || quickId ? " done" : ""}`}>3</span>
            <b>Run the check</b>
            <em>{withLink ? "Full check: about 2 to 3 minutes" : "Quick check: about 1 minute"}</em>
          </div>
          {stage === "found" && !reportId && !quickId && <button onClick={runCheck}>Run check and write email</button>}
          {stage === "checking" && (
            <>
              <div className="oprog">
                <i style={{ width: `${Math.min(95, (elapsed / (withLink ? 170 : 70)) * 100)}%` }} />
              </div>
              <p className="muted small">Checking {d.storeName}… {elapsed}s. You can leave this tab open and come back.</p>
            </>
          )}
          {quickId && !reportId && <p className="muted small">Done. Quick check (4 shopper searches). If they reply, the full check runs from your outreach list.</p>}
          {reportId && (
            <p className="muted small">
              Done. Report:{" "}
              <a href={`/report/${reportId}`} target="_blank" rel="noreferrer">
                doesaiseemystore.com/report/{reportId}
              </a>
            </p>
          )}
          {stage === "writing" && <p className="muted small">Writing the email…</p>}
        </>
      )}

      {mail && (
        <>
          <div className="ostep">
            <span className={`onum${stage === "saved" ? " done" : ""}`}>4</span>
            <b>Your email</b>
            <em>Edit anything, then send it from hello@</em>
          </div>
          <div className="omail">
            <label>
              <span>To</span>
              <input value={mail.to} onChange={(e) => setMail({ ...mail, to: e.target.value })} placeholder="Their email address" />
            </label>
            <label>
              <span>Subject</span>
              <input value={mail.subject} onChange={(e) => setMail({ ...mail, subject: e.target.value })} />
            </label>
            <textarea rows={22} value={mail.body} onChange={(e) => setMail({ ...mail, body: e.target.value })} />
          </div>
          <div className="oacts">
            <a className="button" href={mailto(mail.to, mail.subject, mail.body)}>
              Open in email
            </a>
            <CopyButton text={mail.to} label="Copy address" />
            <CopyButton text={mail.subject} label="Copy subject" />
            <CopyButton text={mail.body} label="Copy message" />
            <button type="button" className="secondary" disabled={busy || stage === "saved"} onClick={() => write(reportId ? { reportId } : { quickId }, mail.seen)}>
              {stage === "writing" ? "Writing…" : "Write different points"}
            </button>
            {stage === "saved" ? (
              <button type="button" onClick={reset}>
                Start another store
              </button>
            ) : (
              <button type="button" className="ogo" disabled={busy} onClick={markEmailed}>
                ✓ Mark as emailed
              </button>
            )}
          </div>
          {stage === "saved" && <p className="ofound">Added to your outreach list below.</p>}
        </>
      )}

      {error && <p className="owarn">{error}</p>}
    </div>
  );
}
