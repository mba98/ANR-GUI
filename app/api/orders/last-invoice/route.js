// app/api/orders/last-invoice/route.js
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { slLogin } from "@/lib/b1sl"; // 👈 هذا هو ملفك

export async function GET() {
  try {
    const { client } = await slLogin();

    // نجيب آخر أوامر فيها NumAtCard غير فارغ، تنازلياً
    const url =
      `/Orders?$select=NumAtCard,DocEntry` +
      `&$filter=NumAtCard ne null and NumAtCard ne ''` +
      `&$orderby=DocEntry desc&$top=150`;

    const res = await client.get(url, {
      headers: { Prefer: "odata.maxpagesize=150" },
    });

    if (res.status !== 200) {
      return NextResponse.json(
        { ok: false, error: res.data },
        { status: res.status || 500 }
      );
    }

    const rows = Array.isArray(res.data?.value) ? res.data.value : [];
    const last =
      rows.map((x) => String(x?.NumAtCard ?? "").trim()).find(Boolean) || "";

    const next = incrementNumAtCard(last);
    return NextResponse.json({ ok: true, last, next });
  } catch (e) {
    return NextResponse.json(
      { ok: false, message: String(e?.message || e) },
      { status: 500 }
    );
  }
}

function incrementNumAtCard(prev, fallbackPad = 6) {
  const s = String(prev || "");
  const m = s.match(/(\d+)(?!.*\d)/); // آخر بلوك أرقام
  if (!m) return "1".padStart(fallbackPad, "0"); // ماكو أرقام؟ نبدي 000001
  const num = BigInt(m[1]) + 1n;
  const padded = num.toString().padStart(m[1].length, "0");
  return s.slice(0, m.index) + padded + s.slice(m.index + m[1].length);
}
