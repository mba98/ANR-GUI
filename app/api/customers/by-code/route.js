// app/api/customers/by-code/route.js
import { slLogin } from "@/lib/b1sl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HKU_ENTITY = process.env.B1_HKU_ENTITY || "U_HKU";

// ---------- micro-cache (10 min) ----------
const TTL_MS = 10 * 60 * 1000;
const cache = { group: new Map(), hku: new Map() };
function fromCache(map, key) {
  const k = String(key);
  const entry = map.get(k);
  if (!entry) return null;
  if (entry.exp <= Date.now()) { map.delete(k); return null; }
  return entry.val;
}
function toCache(map, key, val) {
  map.set(String(key), { val, exp: Date.now() + TTL_MS });
}

// يحوّل GroupCode إلى نص رقمي موحّد (مثلاً 2 -> "2", "02" -> "2", "2.0" -> "2")
function normalizeGC(v) {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : String(v).trim();
}

// ---------------- helpers (اختياري للـnon-light) ----------------
async function resolveHKUName(client, code) {
  if (!code) return null;
  const cached = fromCache(cache.hku, code);
  if (cached !== null) return cached;

  try {
    const res = await client.get(`/${HKU_ENTITY}('${encodeURIComponent(code)}')?$select=Name`);
    const name = (res.status === 200 && res.data) ? (res.data.Name ?? null) : null;
    if (name !== null) toCache(cache.hku, code, name);
    return name;
  } catch { return null; }
}

async function resolveGroupName(client, groupCode) {
  if (!groupCode) return null;
  const key = normalizeGC(groupCode);

  const cached = fromCache(cache.group, key);
  if (cached !== null) return cached;

  // fast path: direct numeric key
  if (Number.isFinite(Number(key))) {
    try {
      const res = await client.get(`/BusinessPartnerGroups(${Number(key)})?$select=GroupName,Name`);
      if (res.status === 200 && (res.data?.GroupName || res.data?.Name)) {
        const out = res.data.GroupName ?? res.data.Name ?? null;
        if (out !== null) toCache(cache.group, key, out);
        return out;
      }
    } catch {}
  }

  // fallbacks
  const fallbacks = [
    `/BusinessPartnerGroups?$filter=GroupCode eq ${key}&$select=GroupName,Name`,
    `/BusinessPartnerGroups?$filter=Code eq ${key}&$select=Name,GroupName`
  ];
  for (const url of fallbacks) {
    try {
      const res = await client.get(url);
      if (res.status === 200) {
        if (Array.isArray(res.data?.value) && res.data.value.length) {
          const r = res.data.value[0];
          const out = r.GroupName ?? r.Name ?? null;
          if (out !== null) toCache(cache.group, key, out);
          return out;
        }
        if (res.data?.GroupName || res.data?.Name) {
          const out = res.data.GroupName ?? res.data.Name ?? null;
          if (out !== null) toCache(cache.group, key, out);
          return out;
        }
      }
    } catch {}
  }
  return null;
}

// --- جلب BP مع Fallback ($filter) لمنع 500 ---
async function fetchBPByCode(client, code, select) {
  // 1) Primary (key lookup)
  try {
    const r = await client.get(`/BusinessPartners('${encodeURIComponent(code)}')?$select=${select}`);
    if (r.status === 200 && r.data?.CardCode) return { ok: true, data: r.data };
    if (r.status === 404) return { ok: false, status: 404 };
  } catch (e) {
    // نكمل للفولبك بدون فشل
  }
  // 2) Exact filter
  const esc = String(code).replace(/'/g, "''");
  try {
    const r2 = await client.get(`/BusinessPartners?$select=${select}&$filter=CardCode eq '${esc}'&$top=1`);
    if (r2.status === 200 && Array.isArray(r2.data?.value) && r2.data.value.length) {
      return { ok: true, data: r2.data.value[0] };
    }
  } catch {}
  // 3) Case-insensitive
  try {
    const r3 = await client.get(`/BusinessPartners?$select=${select}&$filter=tolower(CardCode) eq '${String(code).toLowerCase()}'&$top=1`);
    if (r3.status === 200 && Array.isArray(r3.data?.value) && r3.data.value.length) {
      return { ok: true, data: r3.data.value[0] };
    }
  } catch {}
  return { ok: false, status: 404 };
}

// ---------------- main ----------------
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const code = (searchParams.get("code") || "").trim();
    const debug = searchParams.get("debug") === "1";
    const light = searchParams.get("light") === "1";

    if (!code) {
      return new Response(JSON.stringify({ ok: false, error: "code is required" }), {
        status: 400, headers: { "Content-Type": "application/json" }
      });
    }

    const { client } = await slLogin();

    // نقرأ الحقول القياسية فقط (بدون أي UDF)
    const baseSelect = `CardCode,CardName,GroupCode,Phone1,PayTermsGrpCode,U_LV1,U_LV2,U_HKU,U_HKUN`;
    const got = await fetchBPByCode(client, code, baseSelect);

    if (got.ok && got.data?.CardCode) {
      const bp = got.data;

      if (light) {
        // ردّ خفيف (للواجهة)
        return new Response(JSON.stringify({
          ok: true,
          bp: {
            CardCode:  bp.CardCode,
            CardName:  bp.CardName,
            GroupCode: normalizeGC(bp.GroupCode),
            Phone1:    bp.Phone1 ?? null,
            PayTermsGrpCode:      bp.PayTermsGrpCode ?? null,
            U_LV1:     bp.U_LV1 ?? null,
            U_LV2:     bp.U_LV2 ?? null,
            U_HKU:     bp.U_HKU ?? null,
            U_HKUN:    bp.U_HKUN ?? null,
          }
        }), { status: 200, headers: { "Content-Type":"application/json" } });
      }

      // وضع كامل: نحل أسماء إضافية
      const [groupName, hkuName] = await Promise.all([
        resolveGroupName(client, bp.GroupCode),
        resolveHKUName(client, bp.U_HKU),
      ]);

      return new Response(JSON.stringify({
        ok: true,
        bp: {
          CardCode:  bp.CardCode,
          CardName:  bp.CardName,
          GroupCode: normalizeGC(bp.GroupCode),
          GroupName: groupName ?? null,
          Phone1:    bp.Phone1 ?? null,
          PayTermsGrpCode: bp.PayTermsGrpCode ?? null,
          U_LV1:     bp.U_LV1 ?? null,
          U_LV2:     bp.U_LV2 ?? null,
          U_HKU:     bp.U_HKU ?? null,
          HKU_Name:  hkuName ?? null,
          U_HKUN:    bp.U_HKUN ?? null,
        }
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    if (!got.ok && got.status === 404) {
      return new Response(JSON.stringify({ ok: true, bp: null }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }

    const body = { ok: false, status: got.status || 500, data: got.data || null };
    if (debug) body.debug = { company: process.env.B1SL_COMPANY_DB };
    return new Response(JSON.stringify(body), {
      status: 500, headers: { "Content-Type": "application/json" }
    });

  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err?.message || String(err) }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}
