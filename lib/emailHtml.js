// The colourful version of outreach emails, and the email signature.
// Built from the plain-text email, so any edits you make in the tool are kept.
// Email apps only understand simple HTML, so this uses tables and inline styles.

export const SITE = "https://www.doesaiseemystore.com";
const LOGO = `${SITE}/email-logo.png`;
const INSTAGRAM = "https://www.instagram.com/doesaiseemystore";
const LINKEDIN = "https://www.linkedin.com/company/doesaiseemystore";
const REPLY_TO = "hello@doesaiseemystore.com";
const FONT = "-apple-system,'Helvetica Neue',Helvetica,Arial,sans-serif";

const LABELS = {
  good: { text: "Good news", bar: "#2fbf7f", ink: "#138a55", bg: "#e3f6ec" },
  missed: { text: "Missed chance", bar: "#f2a93b", ink: "#a6610a", bg: "#fdf0dc" },
  fix: { text: "Quick fix", bar: "#4f5de8", ink: "#3a46c4", bg: "#e6e8fd" },
};

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Escape, then turn web addresses into links.
function rich(s) {
  return esc(s).replace(/\b((?:https?:\/\/|www\.)[^\s<]+[^\s<.,;:!?)])/g, (m) => `<a href="${m.startsWith("http") ? m : `https://${m}`}" style="color:#4f5de8;text-decoration:none;font-weight:600">${m}</a>`);
}

const para = (html, bottom = 14) => `<p style="margin:0 0 ${bottom}px;font-size:15px;line-height:1.6;color:#2a2f45">${html}</p>`;

function finding(text, label) {
  const l = LABELS[label] || { bar: "#4f5de8" };
  const chip = l.text
    ? `<span style="display:inline-block;font-size:11px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;color:${l.ink};background:${l.bg};border-radius:20px;padding:2px 9px;margin-bottom:5px">${l.text}</span><br>`
    : "";
  return `<tr><td style="padding:8px 20px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="width:5px;background:${l.bar};border-radius:3px;font-size:0;line-height:0">&nbsp;</td>
<td style="padding:2px 0 2px 14px;font-family:${FONT};font-size:14.5px;line-height:1.55;color:#2a2f45">${chip}${rich(text)}</td>
</tr></table></td></tr>`;
}

function findingsBox(title, items, labels) {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6ff;border:1px solid #e2e5fb;border-radius:12px;margin:4px 0 18px">
<tr><td style="padding:18px 20px 4px;font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;color:#4f5de8">${esc(title)}</td></tr>
${items.map((t, i) => finding(t, labels[i])).join("\n")}
<tr><td style="height:10px;font-size:0;line-height:0">&nbsp;</td></tr>
</table>`;
}

function offerBox(text) {
  const body = text.replace(/^If you'd like your full report,\s*/i, "It has ").replace(/^It has with /i, "It has ").replace(/,\s*just reply/i, ". Just reply");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#3f4fe0;background-image:linear-gradient(135deg,#2f4fd8,#5b3bd0);border-radius:12px;margin:4px 0 20px">
<tr><td style="padding:18px 22px;font-family:${FONT};font-size:15px;line-height:1.55;color:#ffffff"><b style="font-size:16px;color:#ffffff">Want your full report?</b><br>${rich(body)}</td></tr>
</table>`;
}

// "So, how much does this cost? Nothing." with the reply button underneath.
function costBox(text, replyLine) {
  const m = text.match(/^(So,? how much does this cost\?\s*Nothing\.?)\s*(.*)$/is);
  const head = m ? m[1] : text;
  const rest = m ? m[2] : "";
  const button = replyLine
    ? `<br><a href="mailto:${REPLY_TO}?subject=${encodeURIComponent("Yes please, send my report")}" style="display:inline-block;margin-top:12px;background:#ffffff;color:#3a46c4;font-weight:700;border-radius:20px;padding:7px 15px;font-size:14px;text-decoration:none">${esc(replyLine)}</a>`
    : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#3f4fe0;background-image:linear-gradient(135deg,#2f4fd8,#5b3bd0);border-radius:12px;margin:4px 0 20px">
<tr><td style="padding:18px 22px;font-family:${FONT};font-size:15px;line-height:1.55;color:#ffffff"><b style="font-size:17px;color:#ffffff">${esc(head)}</b>${rest ? `<br>${rich(rest)}` : ""}${button}</td></tr>
</table>`;
}

// The email signature: add it once in Zoho (Settings, then Signature) and it goes on every email.
export function signatureHtml() {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="font-family:${FONT};border-top:1px solid #e8eaf3;margin-top:6px"><tr>
<td style="vertical-align:middle;padding:14px 0 0"><img src="${LOGO}" width="44" height="44" alt="DoesAISeeMyStore" style="display:block;border:0;border-radius:10px"></td>
<td style="vertical-align:middle;padding:14px 0 0 12px;font-size:14px;line-height:1.45">
<b style="color:#1d2340;font-size:15px">Jake</b><br>
<span style="color:#6b7090">Founder, DoesAISeeMyStore</span><br>
<a href="${SITE}" style="color:#4f5de8;text-decoration:none;font-weight:600">www.doesaiseemystore.com</a><br>
<span style="font-size:13px"><a href="${INSTAGRAM}" style="color:#c13584;text-decoration:none;font-weight:600">Instagram</a><span style="color:#b8bcd0">&nbsp;&nbsp;·&nbsp;&nbsp;</span><a href="${LINKEDIN}" style="color:#0a66c2;text-decoration:none;font-weight:600">LinkedIn</a></span>
</td></tr></table>`;
}

// Plain-text email (as written by the tool, edits included) to the colourful version.
// withSignature: false when Zoho adds your signature itself.
export function emailHtml(plain, labels = [], { withSignature = false } = {}) {
  let text = String(plain || "").replace(/\r/g, "");
  // Stop at the sign-off: the signature comes from Zoho (or is added below).
  const signOff = text.search(/\n(Kind regards|Best wishes|Many thanks|Thanks),?\s*\n/i);
  let closing = "Kind regards,";
  if (signOff !== -1) {
    closing = text.slice(signOff).trim().split("\n")[0];
    text = text.slice(0, signOff);
  }
  const blocks = text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const out = [];
  let title = "";
  let skip = -1;
  blocks.forEach((b, i) => {
    if (i === skip) return;
    if (/^So,? how much does this cost/i.test(b)) {
      const next = blocks[i + 1] || "";
      const reply = /^Just reply/i.test(next) ? next : "";
      if (reply) skip = i + 1;
      out.push(costBox(b, reply));
      return;
    }
    const lines = b.split("\n").map((l) => l.trim());
    if (/^(so )?here'?s what (we|stood) (found|out):?$/i.test(b)) {
      title = b.replace(/^so\s+/i, "").replace(/:$/, "");
      return;
    }
    if (lines.every((l) => /^[-•*]\s+/.test(l))) {
      out.push(findingsBox(title || "Here's what we found", lines.map((l) => l.replace(/^[-•*]\s+/, "")), labels));
      title = "";
      return;
    }
    if (/^If you'd like your full report/i.test(b)) return out.push(offerBox(b));
    out.push(para(lines.map(rich).join("<br>"), i === 0 ? 14 : 14));
  });
  out.push(para(esc(closing), 4));

  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border:1px solid #e3e6f0;border-radius:14px;font-family:${FONT}">
<tr><td style="height:6px;background-color:#3f4fe0;background-image:linear-gradient(90deg,#2f6df6,#5b3bd0);border-radius:14px 14px 0 0;font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="padding:20px 32px 6px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="vertical-align:middle"><img src="${LOGO}" width="34" height="34" alt="" style="display:block;border:0;border-radius:8px"></td>
<td style="vertical-align:middle;padding-left:10px;font-family:${FONT};font-size:17px;font-weight:700;color:#1d2340">DoesAI<span style="color:#4f5de8">See</span>MyStore</td>
</tr></table></td></tr>
<tr><td style="padding:14px 32px ${withSignature ? 8 : 24}px">
${out.join("\n")}
${withSignature ? signatureHtml() : ""}
</td></tr>
</table>`;
}

// Copy as a formatted email: pastes with its colours into Zoho, and as plain text elsewhere.
export async function copyRich(html, plain) {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([plain], { type: "text/plain" }),
      }),
    ]);
    return;
  }
  await navigator.clipboard.writeText(plain);
}
