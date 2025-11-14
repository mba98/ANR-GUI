// app/api/customers/search/route.js
import { slLogin } from "@/lib/b1sl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const esc = (s) => String(s).replace(/'/g, "''");

// كاش خفيف 15 ثانية (prefix)
const mem = new Map();
const TTL_MS = 15_000;
const getCache = (k) => {
  const v = mem.get(k);
  return v && (Date.now() - v.at) < TTL_MS ? v.rows : null;
};
const setCache = (k, rows) => {
  mem.set(k, { at: Date.now(), rows });
  if (mem.size > 120) mem.delete(mem.keys().next().value);
};

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const qRaw = (searchParams.get("q") || "").trim();

    // أقل من 3 أحرف → لا بحث
    if (!qRaw || qRaw.length < 3) {
      return new Response(JSON.stringify({ ok: true, rows: [] }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }

    // كاش prefix (أول 3 أحرف)
    const prefixKey = qRaw.slice(0, 3).toLowerCase();
    const qLower = qRaw.toLowerCase();
    const tokens = qLower.split(/\s+/).filter(Boolean);

    const filterAndSort = (list) => {
      let rows = (list || []).filter((r) => {
        const name = (r.CardName || "").toLowerCase();
        const code = (r.CardCode || "").toLowerCase();
        // الكود يبدأ بالمدخل أو كل كلمات البحث موجودة بالاسم
        return code.startsWith(qLower) || tokens.every(t => name.includes(t));
      });

      // اللي يبدأ بالمدخل يطلع أولاً
      rows.sort((a, b) => {
        const an = (a.CardName || "").toLowerCase();
        const bn = (b.CardName || "").toLowerCase();
        const aStarts = an.startsWith(qLower);
        const bStarts = bn.startsWith(qLower);
        if (aStarts !== bStarts) return aStarts ? -1 : 1;
        return (a.CardName || "").localeCompare((b.CardName || ""), "ar");
      });

      return rows.slice(0, 8);
    };

    // لو عندنا كاش للـprefix، فلتره بالتوكنات وارجع
    const cachedPrefix = getCache(`p:${prefixKey}`);
    if (cachedPrefix) {
      const rows = filterAndSort(cachedPrefix);
      return new Response(JSON.stringify({ ok: true, rows }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }

    // ---- جلب من Service Layer ----
    const q = esc(qRaw);
    const { client } = await slLogin();

    // نرفع TOP شوي لأننا راح ندمج نتيجتين
    const TOP = 20;
    const SELECT = `CardCode,CardName`;

    // 1) يبدأ بالمدخل
    const f1 = `CardType eq 'cCustomer' and startswith(CardName,'${q}')`;
    const url1 = `/BusinessPartners?$top=${TOP}&$filter=${encodeURIComponent(f1)}&$select=${SELECT}`;

    // 2) يحتوي المدخل (حتى يظهر "أحمد محمد" عند البحث "محمد")
    const f2 = `CardType eq 'cCustomer' and substringof('${q}',CardName)`;
    const url2 = `/BusinessPartners?$top=${TOP}&$filter=${encodeURIComponent(f2)}&$select=${SELECT}`;

    let rows1 = [];
    let rows2 = [];
    try {
      const r1 = await client.get(url1, { timeout: 3000 });
      if (r1?.status === 200 && Array.isArray(r1.data?.value)) rows1 = r1.data.value;
    } catch {}

    try {
      const r2 = await client.get(url2, { timeout: 3500 });
      if (r2?.status === 200 && Array.isArray(r2.data?.value)) rows2 = r2.data.value;
    } catch {}

    // دمج + إزالة التكرار
    const seen = new Set();
    let union = [...rows1, ...rows2]
      .map((bp) => ({ CardCode: bp.CardCode, CardName: bp.CardName }))
      .filter((r) => r.CardCode && !seen.has(r.CardCode) && (seen.add(r.CardCode), true));

    // خزّن المرشحين في كاش الـprefix (غير مفلتر بالتوكنات)
    setCache(`p:${prefixKey}`, union);

    // فلترة بالتوكنات + ترتيب
    const rows = filterAndSort(union);

    return new Response(JSON.stringify({ ok: true, rows }), {
      status: 200, headers: { "Content-Type": "application/json" }
    });

  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err?.message || String(err) }), {
      status: 500, headers: { "Content-Type": "application/json" }
    });
  }
}
