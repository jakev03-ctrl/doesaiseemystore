"use client";

import { useState } from "react";

// Shown on the admin pages until you've typed your key on this device.
export default function AdminLogin() {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Something went wrong. Please try again.");
      window.location.reload();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <main className="wrap admin-login">
      <a href="/" className="logo">
        DoesAI<b>See</b>MyStore
      </a>
      <form className="card" onSubmit={submit}>
        <h2>Owner sign in</h2>
        <p className="muted">Enter your password to continue.</p>
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Password" autoComplete="current-password" autoFocus />
        <button type="submit" disabled={!key || busy}>
          {busy ? "Checking…" : "Sign in"}
        </button>
        {error && <p className="owarn">{error}</p>}
      </form>
    </main>
  );
}
