// app/api/customers/group-name/route.js
import { slLogin } from "@/lib/b1sl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ---------- micro-cache (10 min) ----------
const TTL_MS = 10 * 60 * 1000;
const cache = new Map(); // key -> { val, exp }
function fromCache(key) {
  const k = String(key);
  const entry = cache.get(k);
  if (!entry) return null;
  if (entry.exp <= Date.now()) { cache.delete(k); return null; }
  return entry.val;
}
function toCache(key, val) {
  cache.set(String(key), { val, exp: Date.now() + TTL_MS });
}

// يحوّل القيمة إلى شكل رقمي موحّد إن أمكن (مثلاً "02" -> "2")
function normalizeGC(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? String(n) : s;
}

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const debug = searchParams.get("debug") === "1";

    const raw = (searchParams.get("code") || "").trim();
    if (!raw) {
      return new Response(JSON.stringify({ ok: false, error: "Missing code" }), {
        status: 400, headers: { "Content-Type": "application/json" },
      });
    }

    const key = normalizeGC(raw);         // "02" -> "2"
    const isNumeric = Number.isFinite(Number(key));
    const t0 = (process.hrtime?.bigint?.()) || null;

    // كاش
    const cached = fromCache(key);
    if (cached !== null) {
      const t1 = (t0 && process.hrtime?.bigint?.()) || null;
      const durationMs = (t0 && t1) ? Number(t1 - t0) / 1e6 : null;
      return new Response(JSON.stringify({
        ok: true,
        row: cached,                       // { Code, Name } أو null
        ...(debug ? { meta: { cached: true, durationMs } } : {})
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    const { client } = await slLogin();

    // نبني المحاولات: مسار سريع إذا رقمي، ثم فلاتر احتياطية
    const tries = [];

    if (isNumeric) {
      // Fast path: direct key lookup
      tries.push(`/BusinessPartnerGroups(${Number(key)})?$select=GroupName,Name,GroupCode,Code`);
      // Fallbacks numeric
      tries.push(`/BusinessPartnerGroups?$filter=GroupCode eq ${Number(key)}&$select=GroupCode,GroupName`);
      // بعض الأنظمة تستخدم Code بدل GroupCode
      tries.push(`/BusinessPartnerGroups?$filter=Code eq ${Number(key)}&$select=Code,Name`);
    } else {
      // إذا ليس رقميًا، نجرّب Code كنصي
      const q = key.replace(/'/g, "''");
      tries.push(`/BusinessPartnerGroups?$filter=Code eq '${q}'&$select=Code,Name`);
      // وأحيانًا تكون GroupCode نص (نادر)
      tries.push(`/BusinessPartnerGroups?$filter=GroupCode eq '${q}'&$select=GroupCode,GroupName`);
    }

    let found = null;
    let lastRes = null;

    for (const url of tries) {
      try {
        const res = await client.get(url);
        lastRes = res;

        if (res.status === 200) {
          // شكل Object مباشر
          if (res.data && (res.data.GroupName || res.data.Name)) {
            found = {
              Code: res.data.Code ?? res.data.GroupCode ?? (isNumeric ? Number(key) : key),
              Name: res.data.GroupName ?? res.data.Name ?? "",
            };
            break;
          }
          // شكل Array داخل value[]
          if (Array.isArray(res.data?.value) && res.data.value.length) {
            const r = res.data.value[0];
            found = {
              Code: r.Code ?? r.GroupCode ?? (isNumeric ? Number(key) : key),
              Name: r.GroupName ?? r.Name ?? "",
            };
            break;
          }
        }
      } catch {
        // نكمل للمحاولة التالية
      }
    }

    // حفظ بالكاش (حتى null يُحفظ لفترة قصيرة لتقليل الضربات على SL عند الأكواد الخاطئة)
    toCache(key, found);

    const t1 = (t0 && process.hrtime?.bigint?.()) || null;
    const durationMs = (t0 && t1) ? Number(t1 - t0) / 1e6 : null;

    // توحيد الإخراج: 200 دائمًا، ونرجع row=null إن ماكو نتيجة
    return new Response(JSON.stringify({
      ok: true,
      row: found, // {Code, Name} أو null
      ...(debug ? { meta: { durationMs, tried: tries, lastStatus: lastRes?.status ?? null } } : {})
    }), { status: 200, headers: { "Content-Type": "application/json" } });

  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err?.message || String(err) }), {
      status: 500, headers: { "Content-Type": "application/json" },
    });
  }
}
 