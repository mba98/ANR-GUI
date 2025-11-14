// app/api/reference/hku/route.js
import { slLogin } from "@/lib/b1sl";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// تهريب آمن لـ OData
const esc = (s) => String(s).replace(/'/g, "''");

// بعض بيئات B1 SL ما تدعم contains؛ نستخدم substringof
function buildFilterWithSubstring(q) {
  if (!q) return ""; // بدون فلتر
  const v = esc(q);
  return `&$filter=substringof('${v}',Name) or substringof('${v}',Code)`;
}

// محاولة جلب من كيان مع paging
async function fetchAll(client, base, q, hardLimit) {
  const acc = [];
  let skip = 0;
  const top = 250;
  for (let i = 0; i < 40; i++) { // حد أقصى ~10K
    const url = `${base}?$select=Code,Name${buildFilterWithSubstring(q)}&$skip=${skip}&$top=${top}`;
    const r = await client.get(url);
    const arr = Array.isArray(r.data?.value) ? r.data.value : [];
    acc.push(...arr);
    if (arr.length < top || (hardLimit && acc.length >= hardLimit)) break;
    skip += top;
  }
  return acc;
}

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get("q") || "").trim();
    const all = searchParams.get("all"); // لو قيمة truthy نجيب الكل
    const wantAll = all === "1" || all === "true";

    const { client } = await slLogin();

    // نجرب أكثر من اسم للـ UDT
    const bases = ["/U_HKU", "/HKU", "/@HKU"];
    let rows = [];

    for (const base of bases) {
      const hardLimit = wantAll ? 5000 : 500; // لا نهائي؟ نحط سقف معقول
      const arr = await fetchAll(client, base, q, hardLimit);
      if (arr.length) {
        rows = arr.map(r => ({ Code: String(r.Code), Name: r.Name }));
        break;
      }
    }

    // فلترة محلية إضافية لو الـ SL رجّع بدون فلتر
    let out = rows;
    if (q) {
      const qq = q.toLowerCase();
      out = rows.filter(r =>
        r.Name?.toLowerCase().includes(qq) || r.Code?.toLowerCase().includes(qq)
      );
    }

    // إذا طلبت كل الجهات: لا تقص – وإلا قص 50 مثل السابق
    if (!wantAll) out = out.slice(0, 50);

    // ترتيب بسيط
    out.sort((a,b) => (a.Name || "").localeCompare(b.Name || "", "ar"));

    return new Response(JSON.stringify({ ok:true, rows: out }), {
      status: 200, headers: { "Content-Type":"application/json" }
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok:false, error: err?.message || String(err) }), {
      status: 500, headers: { "Content-Type":"application/json" }
    });
  }
}
