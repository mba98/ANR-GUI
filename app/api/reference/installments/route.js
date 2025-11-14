// app/api/attachments/create/route.js
import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import os from "os";
import crypto from "crypto";
import { Agent as UndiciAgent } from "undici";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BASE = process.env.B1_SL_BASE_URL;
const DB   = process.env.B1_SL_COMPANY;
const USER = process.env.B1_SL_USER;
const PASS = process.env.B1_SL_PASS;
const ALLOW_INSECURE_SL = process.env.ALLOW_INSECURE_SL === "1";

const INBOX_LOCAL = process.env.ATTACH_INBOX_LOCAL;        // مثال: C:\inbox
const ATTACH_OUT  = process.env.ATTACH_OUT_LOCAL || "";    // مثال: C:\att
const ATTACH_MAX  = Number(process.env.ATTACH_MAX_BYTES || 10 * 1024 * 1024);

const dispatcher = BASE?.startsWith("https://")
  ? new UndiciAgent({ connect: { rejectUnauthorized: !ALLOW_INSECURE_SL } })
  : undefined;

const u = (p = "") => `${BASE?.replace(/\/+$/, "")}/${p.replace(/^\/+/, "")}`;

// أحرف ويندوز الممنوعة + تنظيف
const SAFE_WIN_CHARS = /[<>:"/\\|?*\x00-\x1F]/g;
function sanitizeForWin(s) {
  return String(s || "")
    .trim()
    .replace(SAFE_WIN_CHARS, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

// اسم فريد داخل مجلد
function makeUniqueName(dir, base, ext, takenSet) {
  const dotExt = ext ? `.${ext}` : "";
  let name = `${base}${dotExt}`;
  let i = 1;
  while (fs.existsSync(path.join(dir, name)) || takenSet.has(name)) {
    name = `${base}-${i}${dotExt}`;
    i++;
  }
  takenSet.add(name);
  return name;
}

// اسم عشوائي fallback
function randomSafeName(origName) {
  const ext = (origName?.includes(".") ? origName.split(".").pop() : "").toLowerCase();
  const base = crypto.randomUUID().replace(/-/g, "");
  return { fileBase: base, fileExt: ext || "", full: ext ? `${base}.${ext}` : base };
}

// ✅ يبني الاسم من "اسم الزبون فقط" + امتداد الملف
function buildNameFromCustomerName(customerName, origName, inboxDir, takenSet) {
  const ext = (origName?.split(".").pop() || "").toLowerCase();
  const namePart = sanitizeForWin(customerName).slice(0, 80); // حد معقول قبل الامتداد
  const base = (namePart || "ATT").slice(0, 80);
  const full = makeUniqueName(inboxDir, base, ext, takenSet);
  const fileBase = ext ? full.slice(0, -(`.${ext}`.length)) : full;
  return { fileBase, fileExt: ext, full };
}

// Login SL
async function slLogin() {
  let r;
  try {
    r = await fetch(u("Login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ CompanyDB: DB, UserName: USER, Password: PASS }),
      dispatcher,
    });
  } catch (e) {
    throw new Error(`SL Login fetch failed: ${e?.cause?.code || e?.code || e?.message}`);
  }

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

// يجلب CardName من SL إذا متوفر CardCode (نستخدمه فقط إذا الاسم ما وصل من الواجهة)
async function fetchBpName(auth, cardCode) {
  if (!cardCode) return "";
  let cookieStr = "";
  if (auth.cookie) cookieStr = auth.cookie;
  if (auth.header) cookieStr = cookieStr ? `${cookieStr}; ${auth.header}` : auth.header;

  const headers = { Accept: "application/json" };
  if (cookieStr) headers.Cookie = cookieStr;

  const code = encodeURIComponent(String(cardCode));
  let url = u(`BusinessPartners('${decodeURIComponent(code)}')?$select=CardName`);
  let r = await fetch(url, { headers, dispatcher });
  if (r.status === 404 && /\/b1s\/v2\b/.test(BASE || "")) {
    url = url.replace("/b1s/v2", "/b1s/v1");
    r = await fetch(url, { headers, dispatcher });
  }
  if (!r.ok) return "";
  const txt = await r.text().catch(() => "");
  try {
    const j = JSON.parse(txt);
    return String(j?.CardName || "");
  } catch {
    return "";
  }
}

export async function POST(req) {
  try {
    if (!BASE || !DB || !USER || !PASS) {
      return NextResponse.json({ ok:false, message:"Missing B1_SL_* env" }, { status:500 });
    }
    if (!INBOX_LOCAL) {
      return NextResponse.json({ ok:false, message:"Missing ATTACH_INBOX_LOCAL" }, { status:500 });
    }

    fs.mkdirSync(INBOX_LOCAL, { recursive: true });
    if (ATTACH_OUT) fs.mkdirSync(ATTACH_OUT, { recursive: true });

    const form = await req.formData();
    const files = form.getAll("files");
    if (!files || !files.length) {
      return NextResponse.json({ ok:false, message:"No files uploaded" }, { status:400 });
    }

    const cardCode =
      form.get("cardCode") ||
      form.get("CardCode") ||
      "";

    // اسم الزبون من الواجهة (هو اللي راح نستخدمه للتسمية)
    let cardName =
      form.get("cardName") ||
      form.get("CardName") ||
      form.get("customerName") ||
      form.get("name") ||
      "";

    // لو ما وصل اسم وياه كود، نجيبه من SL (للتسمية فقط)
    const auth = await slLogin();
    if (!cardName && cardCode) {
      cardName = await fetchBpName(auth, String(cardCode));
    }

    const accepted = ["image/jpeg", "image/png", "application/pdf"];
    const uploaded = [];
    const takenNow = new Set();

    for (const f of files) {
      const file = /** @type {File} */(f);
      const name = file.name || "file";
      const type = file.type || "application/octet-stream";
      const size = file.size || 0;

      if (!accepted.includes(type)) {
        return NextResponse.json({ ok:false, message:`نوع ملف غير مسموح: ${type}` }, { status:415 });
      }
      if (size > ATTACH_MAX) {
        return NextResponse.json({ ok:false, message:`حجم الملف أكبر من الحد (${ATTACH_MAX} bytes)` }, { status:413 });
      }

      const ab = await file.arrayBuffer();
      const buf = Buffer.from(ab);

      // ✅ التسمية بالاسم فقط (وإذا ماكو اسم، نطي اسم عشوائي)
      const naming = (cardName)
        ? buildNameFromCustomerName(String(cardName || ""), name, INBOX_LOCAL, takenNow)
        : randomSafeName(name);

      const tmp = path.join(os.tmpdir(), `up-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`);
      fs.writeFileSync(tmp, buf);

      const finalPath = path.join(INBOX_LOCAL, naming.full);
      fs.copyFileSync(tmp, finalPath, fs.constants.COPYFILE_EXCL);
      try { fs.unlinkSync(tmp); } catch {}

      uploaded.push({
        sourcePath: INBOX_LOCAL,
        fileName:   naming.fileBase, // بدون امتداد
        fileExt:    naming.fileExt,  // pdf/jpg/png
        fullName:   naming.full,     // مثال: علي-حسين-محمد-أحمد.pdf
        displayName: naming.full,
      });
    }

    // إنشاء Attachment في SAP
    let cookieStr = "";
    if (auth.cookie) cookieStr = auth.cookie;
    if (auth.header) cookieStr = cookieStr ? `${cookieStr}; ${auth.header}` : auth.header;

    const h = { "Content-Type": "application/json", Accept: "application/json" };
    if (cookieStr) h.Cookie = cookieStr;

    const lines = uploaded.map(u => ({
      SourcePath: u.sourcePath,
      FileName: u.fileName,       // بدون امتداد
      FileExtension: u.fileExt,   // pdf/jpg/png
    }));

    let r = await fetch(u("Attachments2"), {
      method: "POST",
      headers: h,
      body: JSON.stringify({ Attachments2_Lines: lines }),
      dispatcher,
    });

    // v2 -> v1 fallback
    if (r.status === 404 && /\/b1s\/v2\b/.test(BASE || "")) {
      const urlV1 = u("Attachments2").replace("/b1s/v2", "/b1s/v1");
      r = await fetch(urlV1, {
        method: "POST",
        headers: h,
        body: JSON.stringify({ Attachments2_Lines: lines }),
        dispatcher,
      });
    }

    const txt = await r.text();
    if (!r.ok) {
      let msg = `SL error (HTTP ${r.status})`;
      try { const j = JSON.parse(txt); msg = j?.error?.message?.value || msg; } catch {}
      return NextResponse.json({ ok:false, message: msg, raw: txt }, { status:r.status });
    }

    const j = JSON.parse(txt); // AbsoluteEntry

    // نسخ إلى مجلد خارجي اختياري
    let outDir = "";
    if (ATTACH_OUT) {
      try {
        outDir = path.join(ATTACH_OUT, String(j.AbsoluteEntry || "ATT"));
        fs.mkdirSync(outDir, { recursive: true });
        for (const f of uploaded) {
          const src = path.join(INBOX_LOCAL, f.fullName);
          const dst = path.join(outDir, f.fullName);
          try { fs.copyFileSync(src, dst); f.outPath = dst; } catch {}
        }
      } catch {}
    }

    return NextResponse.json({
      ok: true,
      absoluteEntry: j.AbsoluteEntry,
      outDir,
      files: uploaded,
      cardCode: cardCode || null,
      cardName: cardName || null,
    });

  } catch (e) {
    return NextResponse.json({ ok:false, message: e?.message || "failed" }, { status:500 });
  }
}
