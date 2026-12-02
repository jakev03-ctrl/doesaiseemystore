import { cookies } from "next/headers";
import AdminLogin from "../../components/AdminLogin";
import { OWNER_COOKIE, isOwner } from "../../../lib/limits";
import { loadList } from "../../../lib/outreach";
import OutreachTool, { SignatureCopy } from "../../components/OutreachTool";
import OutreachList from "../../components/OutreachList";

export const dynamic = "force-dynamic";
export const metadata = { title: "Outreach | DoesAISeeMyStore", robots: { index: false, follow: false } };

export default async function Outreach() {
  const jar = await cookies();
  if (!isOwner(jar.get(OWNER_COOKIE)?.value)) return <AdminLogin />;
  const list = await loadList().catch(() => []);

  return (
    <main className="wrap admin">
      <header className="top">
        <a href="/" className="logo">
          DoesAI<b>See</b>MyStore
        </a>
        <nav className="admin-nav">
          <a href="/admin">Stats</a>
          <a href="/admin/outreach" className="on">
            Outreach
          </a>
          <a href="/api/owner?logout=1">Sign out</a>
        </nav>
      </header>

      <div className="admin-head">
        <h2>Create email</h2>
      </div>
      <p className="muted">Paste a store's website. We read it, run the check and write the email. You read it and send it.</p>
      <OutreachTool />

      <div className="admin-head" id="list">
        <h2>Outreach list</h2>
      </div>
      <p className="muted">Every store you've contacted. Tick when they reply, and use Follow-up to send their full report.</p>
      <OutreachList initial={list} />

      <div className="admin-head">
        <h2>Email signature</h2>
      </div>
      <SignatureCopy />
    </main>
  );
}
