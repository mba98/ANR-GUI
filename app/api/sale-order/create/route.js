// app/api/sale-order/create/route.js
import { slLogin } from "@/lib/b1sl";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* =========================
   Helpers عامة
========================= */
function isDisabledFlag(v) {
  if (v == null) return false;
  const s = String(v).toUpperCase();
  return s === "TYES" || s === "Y" || s === "1" || s === "TRUE";
}

async function fetchBusinessPlaces(client) {
  const tries = [
    `/BusinessPlaces?$select=BPLId,BPLID,BPLName,BPLCode,Disabled&$top=200`,
    `/BusinessPlaces?$select=BPLId,BPLName,Disabled&$top=200`,
    `/BusinessPlaces?$top=200`,
  ];
  let last;
  for (const url of tries) {
    last = await client.get(url);
    if (last.status === 200 && Array.isArray(last.data?.value)) {
      const rows = last.data.value
        .map((r) => {
          const id = r.BPLId ?? r.BPLID ?? r.BPL_Id ?? null;
          const code = (r.BPLCode ?? r.Code ?? "").toString().trim();
          const name = (r.BPLName ?? r.Name ?? "").toString().trim();
          const disabled = isDisabledFlag(r.Disabled);
          return { id: id != null ? Number(id) : null, code, name, disabled, raw: r };
        })
        .filter((r) => !r.disabled);
      return { ok: true, rows };
    }
    if (last.status !== 400) break;
  }
  return { ok: false, status: last?.status, data: last?.data };
}

function parseBranchMap(str) {
  if (!str) return {};
  const map = {};
  str.split(",").forEach((pair) => {
    const [k, v] = pair.split(/[:=]/).map((s) => s?.trim());
    if (k && v && /^\d+$/.test(v)) map[k.toLowerCase()] = Number(v);
  });
  return map;
}

async function resolveBplId(client, bplInput) {
  if (bplInput == null) return null;
  if (/^\d+$/.test(String(bplInput))) return Number(bplInput);

  const map = parseBranchMap(process.env.B1_BRANCH_MAP || "");
  const fromMap = map[String(bplInput).toLowerCase()];
  if (fromMap != null && !Number.isNaN(fromMap)) return fromMap;

  const list = await fetchBusinessPlaces(client);
  if (!list.ok) throw new Error(`Failed to fetch BusinessPlaces (status ${list.status || "?"})`);

  const want = String(bplInput).trim().toLowerCase();
  const hit =
    list.rows.find((r) => (r.code && r.code.toLowerCase() === want) || (r.name && r.name.toLowerCase() === want)) ||
    list.rows.find((r) => (r.code && r.code.toLowerCase().includes(want)) || (r.name && r.name.toLowerCase().includes(want))) ||
    null;

  if (!hit || hit.id == null) {
    const available = list.rows.map((r) => [r.id ?? "?", r.code || r.name || "?"].join(":")).join(", ");
    throw new Error(`Invalid BPL "${bplInput}". Available => ${available || "none"}`);
  }
  return hit.id;
}

async function ensureCardCode(client, code) {
  const defaultBP = process.env.B1_DEFAULT_BP;
  const tryCode = (code || "").trim();

  if (!tryCode && defaultBP) return { cardCode: defaultBP, usedDefault: true };

  if (tryCode) {
    const res = await client.get(`/BusinessPartners('${encodeURIComponent(tryCode)}')?$select=CardCode`);
    if (res.status === 200 && res.data?.CardCode) return { cardCode: tryCode, usedDefault: false };
  }

  if (defaultBP) {
    const defRes = await client.get(`/BusinessPartners('${encodeURIComponent(defaultBP)}')?$select=CardCode`);
    if (defRes.status === 200 && defRes.data?.CardCode) return { cardCode: defaultBP, usedDefault: true };
  }

  throw new Error(`Invalid CardCode "${tryCode}" and no valid B1_DEFAULT_BP`);
}

/* =========================
   Helpers خاصة بالـ UDF (Valid Values)
========================= */
const udfCache = new Map(); // `${table}.${alias}` -> { mapByDesc, mapByVal }

async function getUdfValidValues(client, table, alias) {
  const key = `${table}.${alias}`;
  if (udfCache.has(key)) return udfCache.get(key);

  const url = `/UserFieldsMD?$select=TableName,Name,ValidValues&$filter=TableName eq '${table}' and Name eq '${alias}'`;
  const res = await client.get(encodeURI(url));
  const out = { mapByDesc: new Map(), mapByVal: new Map() };

  if (res.status === 200 && Array.isArray(res.data?.value) && res.data.value.length) {
    const uf = res.data.value[0];
    const list = uf.ValidValues || [];
    for (const vv of list) {
      const val  = (vv.Value ?? vv.ValueId ?? vv.value ?? "").toString().trim();
      const desc = (vv.Description ?? vv.description ?? "").toString().trim();
      if (val) {
        if (desc) out.mapByDesc.set(desc, val);
        out.mapByVal.set(val, val);
      }
    }
  }
  udfCache.set(key, out);
  return out;
}

async function normalizeUdfValue(client, table, alias, input) {
  if (input == null) return null;
  const s = String(input).trim();
  if (!s) return null;

  const { mapByDesc, mapByVal } = await getUdfValidValues(client, table, alias);
  if (mapByVal.has(s)) return s;              // القيمة أصلاً كود
  if (mapByDesc.has(s)) return mapByDesc.get(s); // الوصف -> الكود
  return s; // لا توجد Valid Values
}

/* =========================
   Route
========================= */
export async function POST(req) {
  try {
    const payload = await req.json();
    const { header = {}, lines = [] } = payload || {};

    if (!Array.isArray(lines) || lines.length === 0) {
      return new Response(JSON.stringify({ ok: false, error: "Missing lines[]" }), {
        status: 400, headers: { "Content-Type": "application/json" }
      });
    }

    const { client, sessionId } = await slLogin();

    const effInst = Number(
  header.CentralBankInd ||
  header.CentralBankIndicator ||
  header.PaymentGroupCode ||   // 👈 من الواجهة يجي رقم GroupNum
  header.PayTermsGrpCode ||    // بديل صالح
  header.Installments          // في حال سميته كذا
);

    // 1) الفرع
    const bplInput = header.BPLId ?? header.Branch ?? process.env.B1_DEFAULT_BPL ?? null;
    const bplId = bplInput != null ? await resolveBplId(client, bplInput) : null;

    // 2) Warehouse
    const defaultWhs = header.WhsCode || process.env.B1_DEFAULT_WHS || null;

    // 3) تأكيد CardCode
    const { cardCode, usedDefault } = await ensureCardCode(client, header.CardCode);

    // 4) تحديث بطاقة الزبون (OCRD) قبل إنشاء الأمر
    
    let bpUpdate = { success: false, status: null, attempted: null, error: null };
    try {
      const patch1 = {};
      

      if (header.U_LV1 != null && String(header.U_LV1).trim() !== "") patch1.U_LV1 = String(header.U_LV1).trim();
      if (header.U_LV2 != null && String(header.U_LV2).trim() !== "") patch1.U_LV2 = String(header.U_LV2).trim();
      // ... داخل try { ... } تبع تحديث بطاقة الزبون
if (Number.isFinite(effInst) && effInst > 0) {
  patch1.PayTermsGrpCode = effInst; 
}

      if (header.U_HKU != null && String(header.U_HKU).trim() !== "") {
        // لو عنده Valid Values استخدم الكود الصحيح
        patch1.U_HKU = await normalizeUdfValue(client, "OCRD", "U_HKU", header.U_HKU);
      }
      if (header.U_HKUN != null && String(header.U_HKUN).trim() !== "") patch1.U_HKUN = String(header.U_HKUN).trim();


      // لو عندك UDF لاسم الجهة
      if (header.HKU_Name != null && String(header.HKU_Name).trim() !== "") patch1.HKU_Name = String(header.HKU_Name).trim();
      if (header.U_HKU_Name != null && String(header.U_HKU_Name).trim() !== "") patch1.U_HKU_Name = String(header.U_HKU_Name).trim();

// NEW: حفظ الافتراضي على بطاقة الزبون لو وصل من الواجهة
const BP_INST_UDF = process.env.B1_BP_INSTALLMENTS_UDF || "U_CentralBankInd";
if (Number.isFinite(effInst) && effInst > 0) {
  patch1[BP_INST_UDF] = effInst;
}


      bpUpdate.attempted = patch1;

      if (Object.keys(patch1).length) {
        const r1 = await client.patch(`/BusinessPartners('${encodeURIComponent(cardCode)}')`, patch1);
        bpUpdate.status = r1.status;
        bpUpdate.success = r1.status === 204 || r1.status === 200;
      }
    } catch (e) {
      bpUpdate.error = e?.response?.data || e?.message || String(e);
    }

    // 5) تجهيز الأسطر + مراقبة المندوب
    // لا نفرض -1 نهائيًا
const headerSlp = Number(header.SalesPersonCode);
const headerSlpValid = Number.isFinite(headerSlp) && headerSlp > 0;

   const docLines = lines.map((l, idx) => {
  const whs = l.WhsCode || defaultWhs;
  if (!whs) throw new Error(`Missing WhsCode for line ${idx + 1} (Item ${l.ItemCode}). Provide header.WhsCode or lines[i].WhsCode or set B1_DEFAULT_WHS`);
  const line = {
    ItemCode: l.ItemCode,
    Quantity: Number(l.Quantity) || 0,
    UnitPrice: Number(l.UnitPrice) || 0,
    WarehouseCode: whs,
  };
  const lineSlp = Number(l.SalesPersonCode);
  if (Number.isFinite(lineSlp) && lineSlp > 0) {
    line.SalesPersonCode = lineSlp;
  } else if (headerSlpValid) {
    line.SalesPersonCode = headerSlp;
  }
  return line;
});

    // 6) خصم مبلغ → نسبة
    const linesSubtotal = docLines.reduce((s, d) => s + (Number(d.Quantity) || 0) * (Number(d.UnitPrice) || 0), 0);
    const discountAmt = Number(header.Discount) || 0;
    const discountPct = linesSubtotal > 0 ? Math.max(0, Math.min(100, (discountAmt / linesSubtotal) * 100)) : 0;

    // 7) إعداد Rounding
    const roundingAmt = Number(header.Rounding) || 0;
    const roundingFlag = roundingAmt !== 0 ? "tYES" : "tNO";

  // 8) بناء أمر البيع
// نظّف SalesPersonCode: لو مفقود بالسطر استخدم الموجود بالهيدر
const sanitizeSlp = (code) => (Number.isFinite(Number(code)) && Number(code) > 0) ? Number(code) : undefined;

const docLinesWithSlp = (docLines || []).map((ln) => {
  const finalSlp = sanitizeSlp(ln.SalesPersonCode) ?? (headerSlpValid ? headerSlp : undefined);
  const { SalesPersonCode, ...rest } = ln;
  return finalSlp ? { ...rest, SalesPersonCode: finalSlp } : rest; // لا نرسل قيم غير صالحة
});






const orderBody = {
  CardCode: cardCode,

  // الهيدر SalesPersonCode فقط إذا صالح (>0)
...(headerSlpValid ? { SalesPersonCode: headerSlp } : {}),

  DocDate: header.DocDate || new Date().toISOString().slice(0, 10),
  DocDueDate: header.DocDueDate || header.DocDate || new Date().toISOString().slice(0, 10),

  // لا ترسل أي شي إذا effInst غير صالح — لا توجد افتراضات خطرة
 ...(Number.isFinite(effInst) && effInst > 0
    ? { CentralBankIndicator: effInst, PaymentGroupCode: effInst }
    : {}),

  U_ManRef: (header.U_ManRef ?? "").toString().trim() || undefined,

  DocumentLines: docLinesWithSlp,

  DiscountPercent: Number(discountPct.toFixed(6)),
  Rounding: roundingFlag,
  RoundingDiffAmount: Math.abs(roundingAmt),

  NumAtCard: (header.NumAtCard ?? header.InvoiceNo ?? "").toString().slice(0, 99),
  Comments: (header.Comments ?? header.Remarks ?? "").toString().slice(0, 254),
};

    if (bplId != null) orderBody.BPL_IDAssignedToInvoice = bplId;

    // 9) UDFs على مستوى الوثيقة (مثلاً U_PayType)
    for (const [k, v] of Object.entries(header)) {
      if (k.startsWith("U_")) orderBody[k] = v ?? null;
    }
    if (header.U_PayType != null) {
      const norm = await normalizeUdfValue(client, "ORDR", "U_PayType", header.U_PayType);
      if (norm != null && norm !== "") orderBody.U_PayType = norm;
      else if (orderBody.U_PayType == null) orderBody.U_PayType = null;
    }

    // 10) إرسال الطلب
    const res = await client.post(`/Orders`, orderBody);

    if (res.status === 201 && res.data?.DocEntry != null) {
      return new Response(JSON.stringify({
        ok: true,
        message: "SO created",
        DocEntry: res.data.DocEntry,
      //  معلومات مفيدة للتشخيص
        usedDefaultBP: usedDefault,
        bpUpdate
      }), { status: 201, headers: { "Content-Type": "application/json" }});
    }

    return new Response(JSON.stringify({ ok: false, status: res.status, data: res.data, bpUpdate }), {
      status: 400, headers: { "Content-Type": "application/json" }
    });
  } catch (err) {
   const ax = err?.response?.data;
const msg =
  ax?.error?.message?.value ||
  ax?.error?.message ||
  ax?.Message ||
  ax?.message ||
  err?.message ||
  String(err);

return new Response(JSON.stringify({ ok: false, error: msg, raw: ax }), {
  status: 500, headers: { "Content-Type": "application/json" }
});
  }
}
