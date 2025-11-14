import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { Agent as UndiciAgent } from "undici";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// ===== إعدادات من .env =====
const BASE = process.env.B1_SL_BASE_URL;
const DB   = process.env.B1_SL_COMPANY;
const USER = process.env.B1_SL_USER;
const PASS = process.env.B1_SL_PASS;
const ALLOW_INSECURE_SL = process.env.ALLOW_INSECURE_SL === "1";
const INBOX_LOCAL = process.env.ATTACH_INBOX_LOCAL || path.join(process.cwd(), "public", "orders");
const ATTACH_MAX  = Number(process.env.ATTACH_MAX_BYTES || 10 * 1024 * 1024);

const dispatcher = BASE?.startsWith("https://")
  ? new UndiciAgent({ connect: { rejectUnauthorized: !ALLOW_INSECURE_SL } })
  : undefined;

const u = (p = "") => `${BASE?.replace(/\/+$/, "")}/${p.replace(/^\/+/, "")}`;

// ===== تسجيل الدخول إلى Service Layer =====
async function slLogin() {
  const r = await fetch(u("Login"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ CompanyDB: DB, UserName: USER, Password: PASS }),
    dispatcher,
  });
  const txt = await r.text();
  if (!r.ok) {
    let msg = "SL Login failed";
    try { const j = JSON.parse(txt); msg = j?.error?.message?.value || msg; } catch {}
    throw new Error(`${msg} (HTTP ${r.status})`);
  }
  const cookie = r.headers.get("set-cookie") || "";
  if (cookie) return { cookie };
  try { const j = JSON.parse(txt); if (j?.SessionId) return { header: `B1SESSION=${j.SessionId}` }; } catch {}
  throw new Error("No session returned from SL");
}

// ===== المسار =====
export async function POST(req) {
  try {
const { docEntry, imageBase64, invoiceNo } = await req.json();
    if (!docEntry || !imageBase64)
      return NextResponse.json({ ok: false, message: "Missing docEntry or image" }, { status: 400 });

    // إنشاء مجلد الحفظ إن لم يكن موجود
    fs.mkdirSync(INBOX_LOCAL, { recursive: true });

    // حفظ الصورة كـ <docEntry>-bj.jpg
const safeName = (invoiceNo && invoiceNo.trim()) ? invoiceNo.trim() : docEntry;
const fileName = `${safeName}-bj.jpg`;
    const filePath = path.join(INBOX_LOCAL, fileName);

    const base64Data = imageBase64.replace(/^data:image\/jpeg;base64,/, "");
    fs.writeFileSync(filePath, base64Data, "base64");
    console.log("✅ Saved locally:", filePath);

    // ===== رفع الملف إلى SAP =====
    const auth = await slLogin();

    let cookieStr = "";
    if (auth.cookie) cookieStr = auth.cookie;
    if (auth.header) cookieStr = cookieStr ? `${cookieStr}; ${auth.header}` : auth.header;

    const h = { "Content-Type": "application/json", Accept: "application/json" };
    if (cookieStr) h.Cookie = cookieStr;

    const lines = [
      {
        SourcePath: INBOX_LOCAL,
FileName: `${safeName}-bj`,
        FileExtension: "jpg",
      },
    ];

    let r = await fetch(u("Attachments2"), {
      method: "POST",
      headers: h,
      body: JSON.stringify({ Attachments2_Lines: lines }),
      dispatcher,
    });

    // لو SL v2 ما يقبل نجرّب v1
    if (r.status === 404 && /\/b1s\/v2\b/.test(BASE || "")) {
      const urlV1 = u("Attachments2").replace("/b1s/v2", "/b1s/v1");
      r = await fetch(urlV1, { method: "POST", headers: h, body: JSON.stringify({ Attachments2_Lines: lines }), dispatcher });
    }

    const txt = await r.text();
    if (!r.ok) {
      let msg = `SL error (HTTP ${r.status})`;
      try { const j = JSON.parse(txt); msg = j?.error?.message?.value || msg; } catch {}
      return NextResponse.json({ ok: false, message: msg, raw: txt }, { status: r.status });
    }

    const j = JSON.parse(txt);
    const attachNum = j.AbsoluteEntry;
   console.log("📎 Attachment created in SAP:", attachNum);

// ✅ بعد إنشاء المرفق، نربطه مع أمر البيع
// ✅ بعد إنشاء المرفق، نربطه مع أمر البيع
try {
  const updateBody = { AttachmentEntry: Number(attachNum) }; // ← تأكد أنه رقم
  const patchUrl = u(`Orders(${Number(docEntry)})`);          // ← تأكد أيضًا أنه رقم

  const r2 = await fetch(patchUrl, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Cookie: cookieStr,
    },
    body: JSON.stringify(updateBody),
    dispatcher,
  });

  const txt2 = await r2.text();
  if (!r2.ok) {
    console.warn("⚠️ Failed to link attachment to order:", txt2);
  } else {
    console.log(`✅ Linked Attachment ${attachNum} to Order ${docEntry}`);
  }
} catch (err) {
  console.error("❌ Error linking attachment:", err);
}

// ===== الرد النهائي =====
return NextResponse.json({
  ok: true,
  docEntry,
  attachNum,
  file: `/orders/${fileName}`,
});
  } catch (e) {
    console.error("❌ save-image error:", e);
    return NextResponse.json({ ok: false, message: e?.message || "failed" }, { status: 500 });
  }
}
