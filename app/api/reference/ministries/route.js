// app/api/reference/ministries/route.js
import { slLogin } from "@/lib/b1sl";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// كاش 10 دقائق
const mem = { at: 0, key: "", rows: [] };
const TTL = 10 * 60 * 1000;

function normalizeCode(v) {
  if (v == null || v === "") return "";
  const n = Number(v);
  return Number.isFinite(n) ? String(n) : String(v).trim();
}

function normRow(r) {
  // بعض الإصدارات: Code/Name — أخرى: GroupCode/GroupName
  const rawCode =
    r?.GroupCode ?? r?.Code ?? r?.GROUPCODE ?? r?.GROUP_CODE ?? r?.CodePrimary ?? null;

  const rawName =
    r?.GroupName ?? r?.Name ?? r?.GROUPNAME ?? r?.GROUP_NAME ?? null;

  // نوع المجموعة (إن توفر): C/S/L — نخليه حرف كبير
  const rawType = r?.Type ?? r?.GroupType ?? r?.GROUPTYPE ?? r?.Group_Type ?? null;
  const Type = rawType ? String(rawType).trim().toUpperCase() : null;

  const Code = normalizeCode(rawCode);
  const Name = rawName != null ? String(rawName).trim() : "";

  return Code && Name ? { Code, Name, Type } : null;
}

async function fetchPaged(client, base, withSelect, askTop = 1000, hardLimit = 30000) {
  const out = [];
  let skip = 0;
  for (let i = 0; i < Math.ceil(hardLimit / 1); i++) {
    const top = askTop; // ممكن السيرفر يتجاهله ويعيد 20 دائماً
    const qs = withSelect
      ? `$select=Code,Name,GroupCode,GroupName,Type,GroupType&$top=${top}&$skip=${skip}`
      : `$top=${top}&$skip=${skip}`;
    const url = `${base}?${qs}`;

    const res = await client.get(url).catch(() => null);
    const page =
      (res?.status === 200 && Array.isArray(res?.data?.value)) ? res.data.value
      : (res?.status === 200 && Array.isArray(res?.data))      ? res.data
      : [];

    if (!page.length) break;            // ✅ نوقف فقط لما الصفحة فاضية
    out.push(...page);

    // ✅ زِح بالقدر الذي رجع فعلاً (حتى لو السيرفر رجّع 20)
    skip += page.length;

    // ✅ سقف أمان
    if (out.length >= hardLimit) break;
  }
  return out;
}

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    // فلترة اختيارية حسب النوع: C/S/L (customers/suppliers/leads)
    const typeFilter = (searchParams.get("type") || "").trim().toUpperCase(); // "", "C", "S", "L"

    // مفتاح الكاش يعتمد على الفلتر
    const cacheKey = `t:${typeFilter || "ALL"}`;
    if (mem.key === cacheKey && Date.now() - mem.at < TTL && mem.rows.length) {
      return new Response(JSON.stringify({ ok: true, rows: mem.rows }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }

    const { client } = await slLogin();

    const bases = [
      "/BusinessPartnerGroups",
      "/businesspartnergroups", // احتياط لبعض البيئات
      "/OCRG"                   // وصول مباشر للجدول
    ];

    let raw = [];
    for (const base of bases) {
      // 1) جرّب بـ $select (أسرع عادة)
      let arr = await fetchPaged(client, base, true).catch(() => []);
      // 2) لو ما نفع/ناقص — جرّب بدون $select
      if (!arr.length) {
        arr = await fetchPaged(client, base, false).catch(() => []);
      }
      if (arr.length) {
        raw = arr;
        break;
      }
    }

    // تطبيع + فلترة
    let rows = (raw || []).map(normRow).filter(Boolean);

    // فلترة النوع إن طلبه المستخدم ووجدناه
    if (typeFilter && ["C", "S", "L"].includes(typeFilter)) {
      rows = rows.filter(r => (r.Type ? r.Type.startsWith(typeFilter) : true));
    }

    // إزالة التكرار حسب Code
    const seen = new Set();
    rows = rows.filter(r => {
      if (seen.has(r.Code)) return false;
      seen.add(r.Code);
      return true;
    });

    // ترتيب عربي بالاسم
    rows.sort((a, b) => (a.Name || "").localeCompare(b.Name || "", "ar"));

    // نحذف الحقل Type من الرد النهائي (اختياري)
    rows = rows.map(({ Code, Name }) => ({ Code, Name }));

    // كاش
    mem.rows = rows;
    mem.at = Date.now();
    mem.key = cacheKey;

    return new Response(JSON.stringify({ ok: true, rows }), {
      status: 200, headers: { "Content-Type": "application/json" }
    });

  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err?.message || String(err) }), {
      status: 500, headers: { "Content-Type": "application/json" }
    });
  }
}
