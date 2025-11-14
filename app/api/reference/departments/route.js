import { slLogin } from "@/lib/b1sl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function dedupe(list) {
  const seen = new Set();
  const out = [];
  for (const v of list || []) {
    const s = String(v || "").trim();
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const groupCodeRaw = searchParams.get("groupCode");   // رقم OCRG.GroupCode
  const groupNameRaw = searchParams.get("groupName");   // اسم OCRG.GroupName (اختياري)

  if (!groupCodeRaw && !groupNameRaw) {
    return new Response(JSON.stringify({ ok: true, rows: [], hint: "missing groupCode/groupName" }), {
      status: 200, headers: { "Content-Type": "application/json" }
    });
  }

  try {
    const { client } = await slLogin();

    // 1) جهّز قيم البحث
    let gcNum = Number(groupCodeRaw);
    if (!Number.isFinite(gcNum)) gcNum = null;

    let grpName = (groupNameRaw || "").trim();
    if (!grpName && gcNum != null) {
      // جيب اسم الوزارة من OCRG
      const g = await client.get(`/CustomerGroups(${gcNum})?$select=GroupCode,GroupName`).catch(() => null);
      grpName = g?.status === 200 ? String(g.data?.GroupName || "") : "";
    }
    const grpNameEsc = grpName.replace(/'/g, "''");

    // 2) جرّب قراءة من UDT كـ OData: الكيان يكون U_LV1 (بدون @)
    async function tryQuery(path) {
      const r = await client.get(encodeURI(path)).catch(() => null);
      const arr = Array.isArray(r?.data?.value) ? r.data.value : [];
      return arr.map(x => String(x?.U_LV1 || "").trim()).filter(Boolean);
    }

    const tries = [];
    if (gcNum != null) {
      // Name = GroupCode كنص
      tries.push(`/U_LV1?$select=U_LV1&$filter=Name eq '${String(gcNum)}'`);
      // Code = GroupCode
      tries.push(`/U_LV1?$select=U_LV1&$filter=Code eq '${String(gcNum)}'`);
    }
    if (grpNameEsc) {
      // Name = GroupName
      tries.push(`/U_LV1?$select=U_LV1&$filter=Name eq '${grpNameEsc}'`);
    }

    let rows = [];
    const attempted = [];
    for (const t of tries) {
      const part = await tryQuery(t);
      attempted.push({ path: t, count: part.length });
      if (part.length) { rows = part; break; }
    }

    // 3) Fallback من بطاقات الزبائن لو فاضي
    let source = rows.length ? "udt-odata" : "fallback-bp";
    if (!rows.length && gcNum != null) {
      const r2 = await client.get(
        `/BusinessPartners?$select=U_LV1&$filter=GroupCode eq ${gcNum} and U_LV1 ne null&$top=1000`
      ).catch(() => null);
      const val2 = Array.isArray(r2?.data?.value) ? r2.data.value : [];
      rows = val2.map(x => String(x?.U_LV1 || "").trim()).filter(Boolean);
      if (!rows.length) source = "empty";
    }

    return new Response(JSON.stringify({ ok: true, rows: dedupe(rows), source, attempted, groupName: grpName || null }), {
      status: 200, headers: { "Content-Type": "application/json" }
    });

  } catch (err) {
    const ax = err?.response?.data;
    const msg =
      ax?.error?.message?.value ||
      ax?.error?.message ||
      ax?.Message ||
      ax?.message ||
      err?.message || String(err);

    return new Response(JSON.stringify({ ok: false, error: msg, raw: ax }), {
      status: 500, headers: { "Content-Type": "application/json" }
    });
  }
}
