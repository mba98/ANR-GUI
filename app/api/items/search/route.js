// app/api/items/search/route.js
import { slLogin } from "@/lib/b1sl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const qRaw = (searchParams.get("q") || "").trim();

    if (!qRaw || qRaw.length < 2) {
      return new Response(JSON.stringify({ ok: true, rows: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const q = qRaw.replace(/'/g, "''");
    const { client } = await slLogin();

    // فلتر للبحث (يدعم العربي + الإنجليزي)
    const filter = `(startswith(ItemCode,'${q}') or substringof('${q}',ItemName))`;

    const url = `/Items?$top=20&$filter=${encodeURIComponent(
      filter
    )}&$select=ItemCode,ItemName,U_LV1`;

    const res = await client.get(url);

    if (!(res && res.status === 200 && Array.isArray(res.data?.value))) {
      return new Response(
        JSON.stringify({ ok: false, status: res?.status || 500, data: res?.data || null }),
        { status: 500, headers: { "Content-Type": "application/json" } }
      );
    }

    const rows = res.data.value.map(it => ({
      ItemCode: it.ItemCode,
      ItemName: it.ItemName,
      U_LV1: it.U_LV1 || "",
      OnHand: 0 // 👈 ما نجيب ستوك هنا
    }));

    return new Response(JSON.stringify({ ok: true, rows }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err?.message || String(err) }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
