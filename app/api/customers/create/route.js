// app/api/customers/create/route.js
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { Agent as UndiciAgent } from "undici";

const BASE = process.env.B1_SL_BASE_URL;
const DB   = process.env.B1_SL_COMPANY;
const USER = process.env.B1_SL_USER;
const PASS = process.env.B1_SL_PASS;

// دعم إجباري قديم + دعم متغير عام للسلسلة
const FORCE_SERIES_71 = process.env.B1_FORCE_SERIES71 === "1";
const BP_SERIES = Number(process.env.B1_BP_SERIES || (FORCE_SERIES_71 ? 71 : "")) || undefined;
const ALLOW_INSECURE_SL = process.env.ALLOW_INSECURE_SL === "1";

const BP_CURRENCY = (process.env.B1_BP_CURRENCY || "IQD").trim(); // بعض البيئات تتطلب Currency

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
    { ok: false, message: "Use POST to create a Business Partner." },
    { status: 405 }
  );
}

export async function POST(req) {
  try {
    if (!BASE || !DB || !USER || !PASS) {
      throw new Error("Missing one of B1_SL_* env vars");
    }

    const body = await req.json().catch(() => ({}));
    const {
  CardName = "",
  GroupCode,
  Phone1 = "",
  GroupNum,
  U_LV1 = "",
  U_LV2 = "",
  U_HKU = "",
  U_HKUN = "",
  AttachmentEntry,              // ← جديد
} = body || {};

    // ---- Backend validation ----
    const nameWords   = (CardName || "").trim().split(/\s+/).filter(Boolean);
    const phoneDigits = (Phone1 || "").replace(/\D/g, "");
    if (nameWords.length < 4)
      return NextResponse.json({ ok: false, message: "اسم الزبون يجب أن يكون رباعي (٤ كلمات)." }, { status: 400 });
    if (phoneDigits.length !== 10)
      return NextResponse.json({ ok: false, message: "رقم الهاتف يجب أن يكون 10 أرقام." }, { status: 400 });
    if (!GroupCode)
      return NextResponse.json({ ok: false, message: "يرجى اختيار الوزارة (GroupCode/BP Group)." }, { status: 400 });

    const asNumOrUndef = (v) => {
      if (v === null || v === undefined || v === "") return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };
    const asStrOrUndef = (v) => (v !== undefined && v !== null && v !== "" ? String(v) : undefined);

    // ---- Payload ----
   const basePayload = {
  CardName: String(CardName).trim(),
  CardType: "cCustomer",
  GroupCode: asNumOrUndef(GroupCode),
  Phone1: phoneDigits,
  Currency: BP_CURRENCY,

  ...(asNumOrUndef(GroupNum) ? { PayTermsGrpCode: asNumOrUndef(GroupNum) } : {}),
  ...(asNumOrUndef(AttachmentEntry) ? { AttachmentEntry: asNumOrUndef(AttachmentEntry) } : {}), // ← جديد

  ...(asStrOrUndef(U_HKU) ? { U_HKU: String(U_HKU) } : {}),   // خزّن الاسم فقط

  ...(asStrOrUndef(U_LV1)  ? { U_LV1: String(U_LV1) }   : {}),
  ...(asStrOrUndef(U_LV2)  ? { U_LV2: String(U_LV2) }   : {}),
  ...(asStrOrUndef(U_HKUN) ? { U_HKUN: String(U_HKUN) } : {}),
};

    // أرسل Series من البداية إذا محدد بالبيئة
    const firstPayload = BP_SERIES ? { ...basePayload, Series: BP_SERIES } : basePayload;

    const auth = await slLogin();
    const headers = { "Content-Type": "application/json", Accept: "application/json" };
    // دمج الكوكي (B1SESSION + ROUTEID إن وجدا)
    let cookieStr = "";
    if (auth.cookie) cookieStr = auth.cookie;
    if (auth.header) cookieStr = cookieStr ? `${cookieStr}; ${auth.header}` : auth.header;
    if (cookieStr) headers.Cookie = cookieStr;

    const tryPost = async (payload) => {
      let url = u("BusinessPartners");
      let r = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload), dispatcher });
      if (r.status === 404 && /\/b1s\/v2\b/.test(BASE || "")) {
        url = url.replace("/b1s/v2", "/b1s/v1");
        r = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload), dispatcher });
      }
      const text = await r.text();
      return { ok: r.ok, status: r.status, text };
    };

    // ---- First try ----
    let res1 = await tryPost(firstPayload);

    // لو فشل وربما السبب عدم تحديد السلسلة، جرّب تلقائيًا
    if (!res1.ok && !BP_SERIES) {
      const rawLower = (res1.text || "").toLowerCase();
      const hintSeries =
        rawLower.includes("series") ||
        rawLower.includes("object not found") ||
        rawLower.includes("invalid entry") ||
        rawLower.includes("code undefined") ||
        rawLower.includes("[ocrd.cardcode]");
      if (hintSeries) {
        const fallbackSeries = 71; // افتراضي عند عدم تحديده بالبيئة
        const res2 = await tryPost({ ...basePayload, Series: fallbackSeries });
        if (res2.ok) {
          const data = res2.text ? JSON.parse(res2.text) : {};
          return NextResponse.json({ ok: true, CardCode: data?.CardCode || "", data });
        } else {
          let msg = `SL error (HTTP ${res2.status})`;
          try {
            const j = res2.text ? JSON.parse(res2.text) : null;
            const main = j?.error?.message?.value || j?.message || "";
            const details = j?.error?.innererror?.errordetails || [];
            const parts = [main, ...(Array.isArray(details) ? details.map(d => d?.message).filter(Boolean) : [])].filter(Boolean);
            if (parts.length) msg = parts.join(" | ");
          } catch {}
          return NextResponse.json(
            { ok: false, message: msg, sent: { ...basePayload, Series: fallbackSeries }, raw: res2.text || null },
            { status: res2.status }
          );
        }
      }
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
      return NextResponse.json({ ok: false, message: msg, sent: firstPayload, raw: res1.text || null }, { status: res1.status });
    }

    const data = res1.text ? JSON.parse(res1.text) : {};
    return NextResponse.json({ ok: true, CardCode: data?.CardCode || "", data });

  } catch (e) {
    console.error("BP create failed:", e?.message);
    return NextResponse.json({ ok: false, message: e?.message || "failed" }, { status: 500 });
  }
}
