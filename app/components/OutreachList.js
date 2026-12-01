"use client";

import { useState } from "react";
import { CopyButton, mailto, runFullCheck } from "./OutreachTool";

async function api(body) {
  const res = await fetch("/api/admin/outreach", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function Row({ rec, onChange, onRemove }) {
  const [note, setNote] = useState(rec.note || "");
  const [follow, setFollow] = useState(null);
  const [err, setErr] = useState("");
  const [running, setRunning] = useState(0); // seconds, while the full check runs

  async function save(changes) {
    setErr("");
    onChange({ ...rec, ...changes }); // tick straight away, save in the background
    try {
      const { record } = await api({ action: "update", id: rec.id, changes });
      onChange(record);
    } catch (e) {
      onChange(rec);
      setErr(e.message);
    }
  }

  async function followUp() {
    setErr("");
    let t;
    try {
      // They replied: run the full check now (only for stores that want it), then write their reply.
      if (!rec.reportId) {
        const t0 = Date.now();
        setRunning(1);
        t = setInterval(() => setRunning(Math.max(1, Math.round((Date.now() - t0) / 1000))), 1000);
        const reportId = await runFullCheck({ url: rec.url || `https://${rec.domain}`, category: rec.category, location: rec.location, extra: rec.extra });
        const { record } = await api({ action: "update", id: rec.id, changes: { reportId } });
        onChange(record);
      }
      setFollow(await api({ action: "followup", id: rec.id }));
    } catch (e) {
      setErr(e.message);
    } finally {
      clearInterval(t);
      setRunning(0);
    }
  }

  return (
    <>
      <tr>
        <td>
          <b>{rec.store}</b>
          {rec.domain && (
            <span className="muted small orow-sub">
              <a href={`https://${rec.domain}`} target="_blank" rel="noreferrer">
                {rec.domain}
              </a>
            </span>
          )}
        </td>
        <td>{day(rec.emailedAt)}</td>
        <td className="small">{rec.to || <span className="muted">–</span>}</td>
        <td>
          {rec.reportId ? (
            <a href={`/report/${rec.reportId}`} target="_blank" rel="noreferrer">
              {rec.reportId}
            </a>
          ) : rec.quickId ? (
            <span className="muted small">Quick check</span>
          ) : (
            <span className="muted">–</span>
          )}
        </td>
        <td>
          <input type="checkbox" className="otick" checked={rec.replied} onChange={(e) => save({ replied: e.target.checked })} aria-label="Replied" />
        </td>
        <td>
          <input type="checkbox" className="otick" checked={rec.reviewed} onChange={(e) => save({ reviewed: e.target.checked })} aria-label="Review left" />
        </td>
        <td>
          <input className="onote" value={note} placeholder="Add a note" onChange={(e) => setNote(e.target.value)} onBlur={() => note !== (rec.note || "") && save({ note })} />
        </td>
        <td className="oend">
          {(rec.reportId || (rec.category && (rec.url || rec.domain))) && (
            <button
              type="button"
              className="secondary small-btn"
              disabled={running > 0}
              title={rec.reportId ? "Their reply, with the full report" : "Runs their full check (about 2 to 3 minutes), then writes their reply"}
              onClick={() => (follow ? setFollow(null) : followUp())}
            >
              {running ? `Checking… ${running}s` : follow ? "Close" : rec.reportId ? "Follow-up" : "Full check + follow-up"}
            </button>
          )}
          <button
            type="button"
            className="secondary small-btn"
            title="Remove from list"
            onClick={async () => {
              if (!window.confirm(`Remove ${rec.store} from your outreach list?`)) return;
              try {
                await api({ action: "remove", id: rec.id });
                onRemove(rec.id);
              } catch (e) {
                setErr(e.message);
              }
            }}
          >
            ✕
          </button>
        </td>
      </tr>
      {(follow || err) && (
        <tr className="ofollow">
          <td colSpan={8}>
            {err && <p className="owarn">{err}</p>}
            {follow && (
              <>
                <p className="small">
                  <b>Their reply email:</b> sends the full report and asks, gently, for a review.
                </p>
                <textarea rows={13} value={follow.body} onChange={(e) => setFollow({ ...follow, body: e.target.value })} />
                <div className="oacts">
                  <a className="button" href={mailto(follow.to, follow.subject, follow.body)}>
                    Open in email
                  </a>
                  <CopyButton text={follow.subject} label="Copy subject" />
                  <CopyButton text={follow.body} label="Copy message" />
                </div>
              </>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

// Every store you've contacted, with ticks for replies and reviews.
export default function OutreachList({ initial }) {
  const [list, setList] = useState(initial || []);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ store: "", domain: "", to: "", emailedAt: new Date().toISOString().slice(0, 10), reportId: "", note: "" });
  const [err, setErr] = useState("");

  // New stores from the tool above arrive with a page refresh.
  const ids = (initial || []).map((r) => r.id).join();
  const [seen, setSeen] = useState(ids);
  if (ids !== seen) {
    setSeen(ids);
    setList(initial || []);
  }

  async function add(e) {
    e.preventDefault();
    setErr("");
    try {
      const { record } = await api({ action: "save", record: { ...form, reportId: form.reportId.replace(/.*\/report\//, "").split("?")[0] } });
      setList([record, ...list]);
      setAdding(false);
      setForm({ ...form, store: "", domain: "", to: "", reportId: "", note: "" });
    } catch (e2) {
      setErr(e2.message);
    }
  }

  const replied = list.filter((r) => r.replied).length;
  const reviews = list.filter((r) => r.reviewed).length;

  return (
    <div className="card outreach">
      <div className="ocounts">
        <div>
          <b>{list.length}</b>Stores contacted
        </div>
        <div>
          <b>{replied}</b>Replied
        </div>
        <div>
          <b>{reviews}</b>Reviews left
        </div>
        <button type="button" className="secondary" onClick={() => setAdding(!adding)}>
          {adding ? "Cancel" : "+ Add a store you emailed before"}
        </button>
      </div>

      {adding && (
        <form className="oadd" onSubmit={add}>
          <input placeholder="Store name" value={form.store} onChange={(e) => setForm({ ...form, store: e.target.value })} />
          <input placeholder="Website" value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} />
          <input placeholder="Email sent to" value={form.to} onChange={(e) => setForm({ ...form, to: e.target.value })} />
          <input type="date" value={form.emailedAt} onChange={(e) => setForm({ ...form, emailedAt: e.target.value })} />
          <input placeholder="Report link (optional)" value={form.reportId} onChange={(e) => setForm({ ...form, reportId: e.target.value })} />
          <input placeholder="Note (optional)" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          <button type="submit">Add</button>
        </form>
      )}
      {err && <p className="owarn">{err}</p>}

      {list.length ? (
        <div className="otable">
          <table>
            <thead>
              <tr>
                <th>Store</th>
                <th>Emailed</th>
                <th>Sent to</th>
                <th>Report</th>
                <th>Replied</th>
                <th>Review</th>
                <th>Notes</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <Row key={r.id} rec={r} onChange={(rec) => setList(list.map((x) => (x.id === rec.id ? rec : x)))} onRemove={(id) => setList(list.filter((x) => x.id !== id))} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">No stores yet. Use Create email above, or add the stores you've already emailed.</p>
      )}
    </div>
  );
}
