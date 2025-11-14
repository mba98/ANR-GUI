// app/api/items/byCode/route.js
import { slLogin } from "@/lib/b1sl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getStockVal(row) {
  return Number(row?.InStock ?? row?.OnHand ?? row?.Stock ?? 0);
}

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const code = (searchParams.get("code") || "").trim();
    const whs = (searchParams.get("whs") || "").trim();

    if (!code) {
      return new Response(JSON.stringify({ ok: true, rows: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const { client } = await slLogin();
    const res = await client.get(
      `/Items('${encodeURIComponent(code)}')?$select=ItemCode,ItemName,U_LV1,ItemWarehouseInfoCollection`
    );

    if (res.status !== 200) {
      return new Response(JSON.stringify({ ok: false, status: res.status }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    const item = res.data;
    const coll = Array.isArray(item.ItemWarehouseInfoCollection)
      ? item.ItemWarehouseInfoCollection
      : [];

    let stock = 0;
    if (whs) {
      const ent = coll.find(w => w.WarehouseCode?.trim() === whs.trim());
      stock = getStockVal(ent);
    } else {
      stock = coll.reduce((s, w) => s + getStockVal(w), 0);
    }

    const rows = [
      {
        ItemCode: item.ItemCode,
        ItemName: item.ItemName,
        U_LV1: item.U_LV1 || "",
        OnHand: stock,
      }
    ];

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
