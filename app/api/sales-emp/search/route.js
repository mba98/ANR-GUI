import { slLogin } from "@/lib/b1sl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const q   = (searchParams.get("q")   || "").trim();
    const all = searchParams.get("all") === "1";

    const { client } = await slLogin();

    // لو all=1 → رجّع قائمة المندوبين المفعّلين بدون فلتر
    if (all) {
      const url =
        "/SalesPersons?$select=SalesEmployeeCode,SalesEmployeeName,Active" +
        "&$filter=Active eq 'tYES'&$orderby=SalesEmployeeName&$top=300";
      const res  = await client.get(url);
      const rows = Array.isArray(res.data?.value)
        ? res.data.value.map(r => ({ SlpCode: r.SalesEmployeeCode, SlpName: r.SalesEmployeeName }))
        : [];
      return new Response(JSON.stringify({ ok: true, rows }), { status: 200, headers: { "Content-Type": "application/json" }});
    }

    // أقل من حرفين؟ اعتبرها لا شيء (اتّساق مع الواجهة القديمة)
    if (!q || q.length < 2) {
      return new Response(JSON.stringify({ ok: true, rows: [] }), { status: 200, headers: { "Content-Type": "application/json" }});
    }

    // فلترة بالاسم (غير حساسة لحالة الأحرف) + دعم البحث بالكود إذا أدخل رقم
    const esc = q.replace(/'/g, "''");              // تهريب '
    const isNum = /^\d+$/.test(q);
    const filterByName = `substringof('${esc.toLowerCase()}',tolower(SalesEmployeeName)) eq true`;
    const filterByCode = isNum ? ` or SalesEmployeeCode eq ${Number(q)}` : "";
    const url =
      `/SalesPersons?$select=SalesEmployeeCode,SalesEmployeeName,Active&` +
      `$filter=(${filterByName}${filterByCode}) and Active eq 'tYES'&$orderby=SalesEmployeeName&$top=50`;

    const res  = await client.get(encodeURI(url));
    const rows = Array.isArray(res.data?.value)
      ? res.data.value.map(r => ({ SlpCode: r.SalesEmployeeCode, SlpName: r.SalesEmployeeName }))
      : [];

    return new Response(JSON.stringify({ ok: true, rows }), { status: 200, headers: { "Content-Type": "application/json" }});
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err?.message || String(err) }), {
      status: 500, headers: { "Content-Type": "application/json" },
    });
  }
}
