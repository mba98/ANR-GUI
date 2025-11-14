// app/api/customers/update/route.js
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { Agent as UndiciAgent } from "undici";

const BASE = process.env.B1_SL_BASE_URL;
const DB   = process.env.B1_SL_COMPANY;
const USER = process.env.B1_SL_USER;
const PASS = process.env.B1_SL_PASS;
const ALLOW_INSECURE_SL = process.env.ALLOW_INSECURE_SL === "1";

// نفس الديسباتشر حق HTTPS
const dispatcher = BASE?.startsWith("https://")
  ? new UndiciAgent({
      connect: { rejectUnauthorized: !ALLOW_INSECURE_SL } // ← إذا 1 يسمح
    })
  : undefined;

const u = (p = "") => `${BASE?.replace(/\/+$/, "")}/${p.replace(/^\/+/, "")}`;

async function slLogin() {
  let r, txt;
  try {
    r = await fetch(u("Login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ CompanyDB: DB, UserName: USER, Password: PASS }),
      dispatcher,
    });
  } catch (e) {
    // راح تطلع لك تفاصيل مثل: ECONNREFUSED / ENOTFOUND / UNABLE_TO_VERIFY_LEAF_SIGNATURE
    throw new Error(`SL Login fetch failed: ${e?.cause?.code || e?.code || e?.message}`);
  }
  txt = await r.text();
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


export async function GET() {
  return NextResponse.json(
    { ok: false, message: "Use POST to update a Business Partner." },
    { status: 405 }
  );
}

export async function POST(req) {
  try {
    if (!BASE || !DB || !USER || !PASS) throw new Error("Missing one of B1_SL_* env vars");

    const body = await req.json().catch(() => ({}));
    const {
      CardCode,           // REQUIRED for update
      CardName,
      GroupCode,
      Phone1,
      GroupNum,           // PayTermsGrpCode
      U_LV1,
      U_LV2,
      U_HKU,              // (اسم الجهة أو القيمة المناسبة لحقل U_HKU لديك)
      U_HKUN,
      AttachmentEntry,
    } = body || {};

    if (!CardCode || String(CardCode).trim() === "") {
      return NextResponse.json({ ok: false, message: "CardCode is required for update." }, { status: 400 });
    }

    // نفك رقم الهاتف إن أرسل
    const phoneDigits = (Phone1 || "").replace(/\D/g, "");

    const asNumOrUndef = (v) => {
      if (v === null || v === undefined || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const asStrOrUndef = (v) => (v !== undefined && v !== null && v !== "" ? String(v) : undefined);

    // لا نرسل إلا الحقول المتوفرة (حتى ما نفضي قيم ثانية بالغلط)
    const patchPayload = {};

    if (asStrOrUndef(CardName)) patchPayload.CardName = String(CardName).trim();
    if (asNumOrUndef(GroupCode) != null) patchPayload.GroupCode = asNumOrUndef(GroupCode);
    if (phoneDigits) patchPayload.Phone1 = phoneDigits;
    if (asNumOrUndef(GroupNum) != null) patchPayload.PayTermsGrpCode = asNumOrUndef(GroupNum);
    if (asNumOrUndef(AttachmentEntry) != null) patchPayload.AttachmentEntry = asNumOrUndef(AttachmentEntry);

    if (asStrOrUndef(U_LV1)) patchPayload.U_LV1 = String(U_LV1);
    if (asStrOrUndef(U_LV2)) patchPayload.U_LV2 = String(U_LV2);
    if (asStrOrUndef(U_HKU)) patchPayload.U_HKU = String(U_HKU);     // حسب ما مخزن عندك
    if (asStrOrUndef(U_HKUN)) patchPayload.U_HKUN = String(U_HKUN);

    if (Object.keys(patchPayload).length === 0) {
      return NextResponse.json({ ok: false, message: "No fields to update." }, { status: 400 });
    }

    const auth = await slLogin();
    const headers = { "Content-Type": "application/json", Accept: "application/json" };
    let cookieStr = "";
    if (auth.cookie) cookieStr = auth.cookie;
    if (auth.header) cookieStr = cookieStr ? `${cookieStr}; ${auth.header}` : auth.header;
    if (cookieStr) headers.Cookie = cookieStr;

    // SL PATCH: BusinessPartners('CODE')
    const quoted = encodeURIComponent(String(CardCode));
    const doPatch = async (path) => {
      const r = await fetch(path, { method: "PATCH", headers, body: JSON.stringify(patchPayload), dispatcher });
      const text = await r.text();
      return { ok: r.ok, status: r.status, text };
    };

    let url = u(`BusinessPartners('${decodeURIComponent(quoted)}')`);
    let res1 = await doPatch(url);

    // v2 -> v1 fallback
    if (!res1.ok && /\/b1s\/v2\b/.test(BASE || "")) {
      url = url.replace("/b1s/v2", "/b1s/v1");
      res1 = await doPatch(url);
    }

    if (!res1.ok) {
      let msg = `SL error (HTTP ${res1.status})`;
      try {
        const j = res1.text ? JSON.parse(res1.text) : null;
        const main = j?.error?.message?.value || j?.message || "";
        const details = j?.error?.innererror?.errordetails || [];
        const parts = [main, ...(Array.isArray(details) ? details.map(d => d?.message).filter(Boolean) : [])].filter(Boolean);
        if (parts.length) msg = parts.join(" | ");
      } catch {}
      return NextResponse.json({ ok: false, message: msg, sent: patchPayload, raw: res1.text || null }, { status: res1.status });
    }

    // نجاح: SL يعيد جسم فاضي بـ PATCH عادة؛ نخلي استجابة موحّدة
    return NextResponse.json({ ok: true, CardCode: String(CardCode) });

  } catch (e) {
    console.error("BP update failed:", e?.message);
    return NextResponse.json({ ok: false, message: e?.message || "failed" }, { status: 500 });
  }
}
