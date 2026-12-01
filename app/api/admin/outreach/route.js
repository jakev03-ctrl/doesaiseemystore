import { cookies } from "next/headers";
import { OWNER_COOKIE, isOwner } from "../../../../lib/limits";
import { getJSON } from "../../../../lib/store";
import { readForOutreach, writeFindings, buildEmail, buildFollowUp, addRecord, updateRecord, removeRecord, getRecord, loadList, reportLink } from "../../../../lib/outreach";

export const runtime = "nodejs";
// Read stores from London, like the main check does.
export const preferredRegion = "lhr1";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

const fail = (error, status = 400) => Response.json({ error }, { status });
const clean = (v, max = 200) => String(v ?? "").trim().slice(0, max);

// Owner only: the "Create email" tool and the outreach list.
export async function POST(req) {
  const jar = await cookies();
  if (!isOwner(jar.get(OWNER_COOKIE)?.value)) return fail("Not allowed.", 403);
  let body;
  try {
    body = await req.json();
  } catch {
    return fail("Bad request.");
  }

  try {
    switch (body.action) {
      // 1. Read the store's website: name, contact, email, what they sell...
      case "read": {
        const url = clean(body.url, 300);
        if (!url) return fail("Paste the store's website first.");
        return Response.json(await readForOutreach(url));
      }

      // 2. After the check: write the three points and put the email together.
      case "write": {
        const reportId = clean(body.reportId, 20).replace(/[^A-Za-z0-9_-]/g, "");
        const report = reportId ? await getJSON(`report:${reportId}`) : null;
        if (!report) return fail("We couldn't find that report. Please run the check again.", 404);
        const store = clean(body.store, 80) || report.shop?.name || report.shop?.domain;
        const avoid = Array.isArray(body.avoid) ? body.avoid.map((p) => clean(p, 400)).slice(0, 6) : [];
        const { subject, points, costUsd } = await writeFindings(report, { avoid });
        const text = buildEmail({ store, contactName: clean(body.contactName, 40), liked: clean(body.liked, 160), points, reportId, withLink: body.withLink === true });
        return Response.json({ subject, points, body: text, link: reportLink(reportId), costUsd });
      }

      // 3. "Mark as emailed": add it to the outreach list.
      case "save":
        return Response.json({ record: await addRecord(body.record || {}) });

      case "update":
        return Response.json({ record: await updateRecord(clean(body.id, 20), body.changes || {}) });

      case "remove":
        await removeRecord(clean(body.id, 20));
        return Response.json({ ok: true });

      case "list":
        return Response.json({ list: await loadList() });

      // The reply for a store that said "yes please".
      case "followup": {
        const rec = await getRecord(clean(body.id, 20));
        if (!rec) return fail("We couldn't find that store in your list.", 404);
        if (!rec.reportId) return fail("There's no report saved for this store. Run a check for them first.");
        if (!(await getJSON(`report:${rec.reportId}`))) return fail("Their report has expired (reports last 90 days). Run a fresh check for them first.", 404);
        return Response.json(buildFollowUp(rec));
      }

      default:
        return fail("Unknown action.");
    }
  } catch (e) {
    console.error("Outreach failed:", e);
    const raw = String(e?.message || "");
    const msg = /credit|billing|balance|quota/i.test(raw)
      ? "Out of AI credit. Top up at console.anthropic.com, then try again."
      : e?.code === "ROBOTS_BLOCKED" || /couldn't open|robots|settings ask/i.test(raw)
        ? raw
        : /rate.?limit|429|overloaded|529/i.test(raw)
          ? "The AI is busy right now. Please try again in a minute."
          : raw && !/api|anthropic|json|redis|upstash/i.test(raw)
            ? raw
            : `Something went wrong. Please try again. (${raw.slice(0, 120)})`;
    return fail(msg, 500);
  }
}
