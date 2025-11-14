// app/customers/new/NewCustomerPage.jsx
"use client";

import { useEffect, useState, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";

// ======= Toasts =======
function Toast({ t, onClose }) {
  const palette = { success: "bg-emerald-600", error: "bg-rose-600", warning: "bg-amber-500", info: "bg-slate-800" };
  const icon = { success: "✓", error: "✖", warning: "⚠", info: "ℹ" }[t.type || "info"];
  return (
    <motion.div
      initial={{ opacity: 0, y: -14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -14, scale: 0.98 }}
      transition={{ type: "spring", stiffness: 300, damping: 24 }}
      className={`text-white ${palette[t.type] || palette.info} bg-opacity-95 backdrop-blur shadow-xl border border-white/20 rounded-xl px-4 py-3 flex items-start gap-3 min-w-[260px] max-w-[90vw]`}
      dir="rtl"
    >
      <div className="text-xl leading-none pt-0.5">{icon}</div>
      <div className="text-sm">
        <div className="font-semibold">{t.title}</div>
        {t.message ? <div className="opacity-90 mt-0.5 whitespace-pre-wrap">{t.message}</div> : null}
      </div>
      <button onClick={() => onClose(t.id)} className="ms-auto ps-3 -mt-1 text-white/80 hover:text-white text-lg">×</button>
    </motion.div>
  );
}

function ensureUnique(arr) {
  const seen = new Set();
  const out = [];
  for (const v of (arr || [])) {
    const s = String(v || "");
    if (!s) continue;
    if (!seen.has(s)) { seen.add(s); out.push(s); }
  }
  return out;
}

function ToastStack({ toasts, onClose }) {
  return (
    <div className="fixed top-4 left-4 z-[2000] flex flex-col gap-2 pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto">
            <Toast t={t} onClose={onClose} />
          </div>
        ))}
      </AnimatePresence>
    </div>
  );
}

const cls = (...a) => a.filter(Boolean).join(" ");

export default function NewCustomerPage({ mode, codeFromQS, source, returnTo }) {
  // ---------- وضع الصفحة من props ----------
  const isEdit = mode === "edit" && !!codeFromQS;

  // ---------- Toasts ----------
  const [toasts, setToasts] = useState([]);
  const closeToast = (id) => setToasts((p) => p.filter((x) => x.id !== id));
  const notify = (type, title, message = "") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((p) => [...p, { id, type, title, message }]);
    setTimeout(() => closeToast(id), 5500);
  };

  // ---------- فورم ----------
  const [form, setForm] = useState({
    CardName: "", GroupCode: "", Phone1: "", GroupNum: "",
    U_LV1: "", U_LV2: "", U_HKU: "", U_HKU_CODE: "", U_HKUN: "",
    AttachmentEntry: "",
  });
  const setF = (k) => (e) => setForm((p) => ({ ...p, [k]: e.target.value }));

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
const [fieldErrors, setFieldErrors] = useState({
  CardName: false,
  Phone1: false,
  GroupCode: false,
  U_LV1: false,        // الدائرة
  U_LV2: false,        // المديرية
  U_HKU_CODE: false,   // الجهة
  U_HKUN: false,       // اسم موظف العلاقات
});

  // ---------- رفع مرفقات ----------
  const [attBusy, setAttBusy] = useState(false);
  const fileInputRef = useRef(null);
  const openAttachDialog = () => fileInputRef.current?.click();


async function onAttachSelected(e) {
  const files = Array.from(e.target.files || []);
  try {
    if (!files.length) return;

    const accepted = ["image/jpeg", "image/png", "application/pdf"];
    if (files.some(f => !accepted.includes(f.type))) {
      notify("warning", "نوع ملف غير مسموح", "يسمح فقط JPG/PNG/PDF.");
      return;
    }

    setAttBusy(true);

    const fd = new FormData();
    for (const f of files) fd.append("files", f);

    // ✅ اسم الزبون بالحالتين (التسمية راح تكون بالاسم فقط)
    const cn = (form.CardName || "").trim();
    if (cn) fd.append("cardName", cn);

    // اختياري: إذا انت بالتعديل ترسل الكود، السيرفر ممكن يستخدمه فقط لجلب الاسم إذا ما وصل
    if (isEdit && codeFromQS) fd.append("cardCode", codeFromQS);

const r = await fetch("/api/attachments/create", { method: "POST", body: fd });
const j = await r.json();

if (!r.ok || !j?.ok) {
  notify("error", "فشل رفع المرفقات", j?.message || `HTTP ${r.status}`);
  return;
}

// احتفظ برقم المرفق حتى يتربط بالزبون لاحقًا
setForm(p => ({ ...p, AttachmentEntry: j.absoluteEntry }));

notify("success", "تم رفع المرفقات", `تم إنشاء المرفق رقم: ${j.absoluteEntry}`);

    setForm(p => ({ ...p, AttachmentEntry: j.absoluteEntry }));
    notify("success", "تم إنشاء المرفق في SAP", `AttachmentEntry: ${j.absoluteEntry}`);
  } catch (err) {
    notify("error", "فشل رفع المرفقات", err?.message || "خطأ غير معروف");
  } finally {
    setAttBusy(false);
    try { e.target.value = ""; } catch {}
  }
}


  // ---------- مراجع ----------
  const [ministries, setMinistries] = useState([]);
  const [isMinLoading, setIsMinLoading] = useState(false);
  const [departments, setDepartments] = useState([]);
  const [isDeptLoading, setIsDeptLoading] = useState(false);
  const [hkuList, setHkuList] = useState([]);
  const [isHKULoading, setIsHKULoading] = useState(false);
  const [terms, setTerms] = useState([]);
  const [isTermsLoading, setIsTermsLoading] = useState(false);

  // 🔎 بحث الوزارة/الدائرة (واجهات)
  const [ministryQuery, setMinistryQuery] = useState("");
  const [ministryOpts, setMinistryOpts] = useState([]);
  const [showMinistryOpts, setShowMinistryOpts] = useState(false);
  const [deptQuery, setDeptQuery] = useState("");
  const [deptOpts, setDeptOpts] = useState([]);
  const [showDeptOpts, setShowDeptOpts] = useState(false);

  // حركات
  const container = { hidden: { opacity: 0 }, show: { opacity: 1, transition: { staggerChildren: 0.08 } } };
  const itemAnim = { hidden: { opacity: 0, y: 15 }, show: { opacity: 1, y: 0 } };

  // تحميل بيانات الزبون للتعديل
  useEffect(() => {
    if (!isEdit || !codeFromQS) return;
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`/api/customers/by-code?light=1&code=${encodeURIComponent(codeFromQS)}`);
        const j = await r.json();
        if (cancelled) return;
        if (!(j?.ok && j.bp)) { notify("error", "لم يتم العثور على الزبون", codeFromQS); return; }
        const bp = j.bp;
        setForm((p) => ({
          ...p,
          CardName: bp.CardName || "",
          GroupCode: bp.GroupCode != null ? String(bp.GroupCode) : "",
          Phone1: (bp.Phone1 || "").replace(/\D/g, "").slice(0, 10),
          GroupNum: bp.PayTermsGrpCode != null ? String(bp.PayTermsGrpCode) : "",
          U_LV1: bp.U_LV1 || "",
          U_LV2: bp.U_LV2 || "",
          U_HKU: bp.HKU_Name || bp.U_HKU || "",
          U_HKU_CODE: bp.U_HKU != null ? String(bp.U_HKU) : "",
          U_HKUN: bp.U_HKUN || "",
          AttachmentEntry: bp.AttachmentEntry != null ? String(bp.AttachmentEntry) : "",
        }));
        try {
          if (bp.GroupCode != null && Array.isArray(ministries) && ministries.length) {
            const m = ministries.find(x => String(x.Code) === String(bp.GroupCode));
            setMinistryQuery(m?.Name || bp.GroupName || "");
          } else {
            setMinistryQuery(bp.GroupName || "");
          }
        } catch {}
        setDeptQuery(bp.U_LV1 || "");
      } catch (e) {
        notify("error", "فشل تحميل بيانات الزبون", e?.message || "غير معروف");
      }
    })();
    return () => { cancelled = true; };
  }, [isEdit, codeFromQS, ministries]); // OK

  // تحميل شروط الدفع
useEffect(() => {
  let cancelled = false;
  (async () => {
    setIsTermsLoading(true);
    try {
const r = await fetch("/api/reference/payment-terms", { cache: "no-store" });
      const j = await r.json();
      const rows = Array.isArray(j?.rows) ? j.rows : [];

      if (!cancelled) {
        setTerms(rows);

        // لا نضبط افتراضي إذا عندي قيمة (مثلاً بوضع التعديل)
        if (!form.GroupNum && rows.length) {
          // 1) جرّب حسب InstalNo = 16
          let def = rows.find(t => Number(t.InstalNo) === 16);

          // 2) وإلا جرّب وجود "16" أو "١٦" داخل الاسم
          if (!def) {
            const has16 = (t) => {
              const s = `${t.PymntGroup || ""}`.toLowerCase();
              return /\b16\b/.test(s) || s.includes("١٦");
            };
            def = rows.find(has16);
          }

          if (def && def.GroupNum != null) {
            setForm(p => ({ ...p, GroupNum: String(def.GroupNum) }));
          }
        }
      }
    } catch {
      if (!cancelled) setTerms([]);
    } finally {
      if (!cancelled) setIsTermsLoading(false);
    }
  })();
  return () => { cancelled = true; };
  // لا تضف form في الاعتمادات لتجنب حلقة
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, []);


  // الوزارات
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsMinLoading(true);
      try {
        const tryFetch = async (url) => {
          const r = await fetch(url);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const j = await r.json();
          return j?.ok && Array.isArray(j.rows) ? j.rows : [];
        };
        let rows = await tryFetch("/api/reference/ministries?type=C");
        if (!rows.length) rows = await tryFetch("/api/reference/ministries");
        if (!cancelled) {
          setMinistries(rows || []);
          if (form.GroupCode) {
            const m = (rows || []).find(x => String(x.Code) === String(form.GroupCode));
            setMinistryQuery(m?.Name || "");
          }
        }
      } catch {
        if (!cancelled) setMinistries([]);
      } finally {
        if (!cancelled) setIsMinLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []); // eslint-disable-line

  // الدوائر حسب الوزارة
  useEffect(() => {
    let cancelled = false;
   async function loadDepartments(groupCode) {
  if (!groupCode) { setDepartments([]); setDeptQuery(""); return; }
  setIsDeptLoading(true);
  try {
    const r = await fetch(`/api/reference/departments?groupCode=${encodeURIComponent(groupCode)}`);
    const j = await r.json();
    let rows = Array.isArray(j?.rows) ? j.rows.filter(Boolean) : [];

    // ✅ لو عندك قيمة محفوظة بالدائرة، ضمّنها ضمن الخيارات حتى لو الـ API فاضي
    if (form.U_LV1 && !rows.includes(form.U_LV1)) {
      rows = [form.U_LV1, ...rows];
    }
    rows = ensureUnique(rows);

    if (!cancelled) {
      setDepartments(rows);
      setDeptQuery(form.U_LV1 || ""); // لو كان عنده قيمة محفوظة خليّها بالمربع
      // ملاحظة ودية إذا ماكو بيانات فعلًا
      if (rows.length === 0) {
        // اختياري: Toast بسيط
        // notify("info", "لا توجد دوائر", "لم يتم العثور على دوائر لهذه الوزارة في المرجع. يمكنك إدخال الدائرة يدويًا.");
        console.info("No departments found for GroupCode:", groupCode);
      }
    }
  } catch (e) {
    if (!cancelled) {
      setDepartments(form.U_LV1 ? [form.U_LV1] : []);
      setDeptQuery(form.U_LV1 || "");
    }
  } finally {
    if (!cancelled) setIsDeptLoading(false);
  }
}
    if (form.GroupCode && ministries.length) {
      const m = ministries.find(x => String(x.Code) === String(form.GroupCode));
      setMinistryQuery(m?.Name || "");
    }
    loadDepartments(form.GroupCode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.GroupCode, ministries]);

  // HKU
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsHKULoading(true);
      try {
        const r = await fetch("/api/reference/hku?all=1");
        const j = await r.json();
        if (!cancelled) setHkuList(Array.isArray(j?.rows) ? j.rows : []);
      } catch {
        if (!cancelled) setHkuList([]);
      } finally {
        if (!cancelled) setIsHKULoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // استلام قيم ابتدائية من التبويب السابق (بعد التحميل فقط)
  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);
      const name = (sp.get("name") || "").trim();
      const phone = (sp.get("phone") || "").trim();
      if (name || phone) setForm((p) => ({ ...p, CardName: name, Phone1: phone }));
    } catch {}
  }, []);

  
  // فاليديشن
  const phoneDigits = (form.Phone1 || "").replace(/\D/g, "");
  const isPhoneValid = phoneDigits.length === 10;
 const nameWords = (form.CardName || "").trim().split(/\s+/).filter(Boolean);
const isNameValid = nameWords.length >= 4; // أربع كلمات فأكثر


  function validate() {
  const fe = {
    CardName: false,
    Phone1: false,
    GroupCode: false,
    U_LV1: false,
    U_LV2: false,
    U_HKU_CODE: false,
    U_HKUN: false,
  };
  const errs = [];

  // الاسم الرباعي
  const nameWords = (form.CardName || "").trim().split(/\s+/).filter(Boolean);
  const isNameValid = nameWords.length >= 4;
  if (!isNameValid) { fe.CardName = true; errs.push("اسم الزبون يجب أن يحتوي على ٤ كلمات على الأقل."); }

  // الهاتف
  const phoneDigits = (form.Phone1 || "").replace(/\D/g, "");
  const isPhoneValid = phoneDigits.length === 10;
  if (!isPhoneValid) { fe.Phone1 = true; errs.push("رقم الهاتف يجب أن يكون 10 أرقام بالضبط."); }

  // الوزارة
  if (!form.GroupCode) { fe.GroupCode = true; errs.push("يرجى اختيار الوزارة."); }

  // الدائرة
  if (!String(form.U_LV1 || "").trim()) { fe.U_LV1 = true; errs.push("يرجى إدخال الدائرة."); }

  // المديرية
  if (!String(form.U_LV2 || "").trim()) { fe.U_LV2 = true; errs.push("يرجى إدخال المديرية."); }

// الجهة (HKU) لازم تكون من القائمة وغير فارغة
const validHKU = hkuList.some(h => String(h.Code) === String(form.U_HKU_CODE));
if (!form.U_HKU_CODE || !validHKU) {
  fe.U_HKU_CODE = true;
  errs.push("يرجى اختيار الجهة.");
}
  // اسم موظف العلاقات
  if (!String(form.U_HKUN || "").trim()) { fe.U_HKUN = true; errs.push("يرجى إدخال اسم موظف العلاقات."); }

  setFieldErrors(fe);
  if (errs.length) {
    notify("error", "تحقق من الحقول", errs.map((e) => `• ${e}`).join("\n"));
    return false;
  }
  return true;
}


  const onPhoneChange = (e) => {
    let v = e.target.value.replace(/[^\d]/g, "").slice(0, 10);
    setForm((p) => ({ ...p, Phone1: v }));
    setFieldErrors((p) => ({ ...p, Phone1: false }));
  };

  // إرسال
 async function submit() {
  setMsg("");

  // ✅ نتحقق من الفاليديشن في كل الحالات (إنشاء أو تعديل)
  if (!validate()) return;

  setBusy(true);
  try {
    const codeStr = String(form.U_HKU_CODE || "").trim();
const codePadded = codeStr ? codeStr.padStart(2, "0") : ""; // لو أكوادك محفوظة 1/2/3 سوّيها 01/02/03
    const basePayload = {
      ...form,
      GroupCode: Number(form.GroupCode) || undefined,
      GroupNum: form.GroupNum !== "" ? Number(form.GroupNum) : undefined,

      U_HKU_CODE: form.U_HKU_CODE !== "" ? Number(form.U_HKU_CODE) : undefined,
  U_HKU: codePadded || undefined,
      AttachmentEntry: form.AttachmentEntry ? Number(form.AttachmentEntry) : undefined,
    };
    // لا نرسل الحقل الوسيط
delete basePayload.U_HKU_CODE;

    const endpoint = isEdit ? "/api/customers/update" : "/api/customers/create";
    const payload = isEdit ? { ...basePayload, CardCode: codeFromQS } : basePayload;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const text = await res.text();
      let data = null;
      try { data = JSON.parse(text); } catch {}

      if (!res.ok || !data?.ok) {
        const msg = data?.message || text || `HTTP ${res.status}`;
        setMsg(msg);
        notify("error", isEdit ? "فشل حفظ التعديلات" : "فشل الإنشاء", msg);
        if (data?.raw) console.error("SL raw:", data.raw);
        if (data?.sent) console.log("Sent payload:", data.sent);
        return;
      }

      if (isEdit) {
        const updated = { CardCode: codeFromQS, CardName: form.CardName };
        try { localStorage.setItem("bp-updated", JSON.stringify({ ...updated, ts: Date.now() })); } catch {}
        try { window.opener?.postMessage({ type: "bp-updated", bp: updated }, window.location.origin); } catch {}
        notify("success", "تم تعديل الزبون", `CardCode: ${codeFromQS}`);
        setMsg(`تم التعديل: ${codeFromQS}`);
        if (source === "sale-order") {
          try { window.close(); } catch {}
          setTimeout(() => { window.location.href = returnTo || "/sale-order"; }, 50);
        }
        return;
      }

      const createdCardCode = data.CardCode || data?.data?.CardCode || "";
      try { window.opener?.postMessage({ type: "bp-created", bp: { CardCode: createdCardCode, CardName: form.CardName } }, "*"); } catch {}
      try { localStorage.setItem("bp-created", JSON.stringify({ CardCode: createdCardCode, CardName: form.CardName, ts: Date.now() })); } catch {}
      setMsg(`تم الإنشاء: ${createdCardCode}`);
      notify("success", "تم إنشاء الزبون", `CardCode: ${createdCardCode}`);
      try { window.opener?.focus(); } catch {}
      setTimeout(() => { try { window.close(); } catch {} }, 250);
    } catch (e) {
      const m = e?.message || "خطأ غير معروف";
      setMsg(m);
      notify("error", isEdit ? "فشل حفظ التعديلات" : "فشل الإنشاء", m);
    } finally { setBusy(false); }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-indigo-100 via-white to-blue-200" dir="rtl">
      <motion.div
        initial={{ opacity: 0, y: 40 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, type: "spring", stiffness: 100 }}
        className="bg-white/50 backdrop-blur-2xl border border-white/40 rounded-3xl shadow-xl p-8 sm:p-10 w-full max-w-3xl"
      >
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-gray-800">
            {isEdit ? "تعديل بيانات الزبون" : "إضافة زبون جديد"}
          </h2>
        </div>

        {/* === Form grid === */}
        <motion.div variants={container} initial="hidden" animate="show" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* اسم الزبون */}
          <motion.div variants={itemAnim} className="sm:col-span-2">
            <label className="block text-xs text-gray-600 mb-1">اسم الزبون (رباعي)</label>
            <input
              className={cls(
                "w-full rounded-md px-3 py-2 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105",
                fieldErrors.CardName ? "border-rose-500 ring-rose-300 ring-2" : "border border-gray-300"
              )}
              value={form.CardName}
              onChange={(e) => { setF("CardName")(e); setFieldErrors((p)=>({...p, CardName:false})); }}
              placeholder="مثال: علي حسين محمد أحمد"
            />
           {((form.CardName || "").trim() !== "" && !isNameValid) && (
  <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">
    يجب أن يحتوي الاسم على ٤ كلمات على الأقل
  </div>
)}
          </motion.div>

          {/* الوزارة — بحث + اقتراح */}
          <motion.div variants={itemAnim} className="relative">
            <label className="block text-xs text-gray-600 mb-1">الوزارة</label>
            <input
              className={cls(
                "w-full rounded-md px-3 py-2 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105",
                fieldErrors.GroupCode ? "border-rose-500 ring-rose-300 ring-2" : "border border-gray-300"
              )}
              placeholder={isMinLoading ? "جارٍ التحميل…" : "اكتب اسم الوزارة للبحث…"}
              value={ministryQuery}
              onChange={(e) => {
                const v = e.target.value;
                setMinistryQuery(v);
                setShowMinistryOpts(!!v && v.length >= 1);
                const q = v.trim().toLowerCase();
                const list = (ministries || []).filter(m => (m.Name || "").toLowerCase().includes(q));
                setMinistryOpts(list);
                setFieldErrors(p => ({ ...p, GroupCode: false }));
                if (!v) setForm(p => ({ ...p, GroupCode: "", U_LV1: "" })), setDeptQuery("");
              }}
              onFocus={() => { if ((ministryQuery?.length || 0) >= 1) setShowMinistryOpts(true); }}
              onBlur={() => setTimeout(() => setShowMinistryOpts(false), 150)}
            />
            {showMinistryOpts && (
              <div className="absolute top-full left-0 right-0 z-50 mt-1 bg-white border border-indigo-200 rounded-md shadow-xl max-h-64 overflow-auto">
                {(ministryOpts || []).length === 0 && (
                  <div className="px-3 py-2 text-sm text-gray-500">لا توجد نتائج</div>
                )}
                {(ministryOpts || []).map(m => (
                  <div
                    key={String(m.Code)}
                    onMouseDown={() => {
                      setForm(p => ({ ...p, GroupCode: String(m.Code), U_LV1: "" }));
                      setMinistryQuery(m.Name || "");
                      setDeptQuery("");
                      setShowMinistryOpts(false);
                    }}
                    className="px-3 py-2 hover:bg-indigo-50 cursor-pointer text-sm"
                  >
                    {m.Name}
                  </div>
                ))}
              </div>
            )}
            {form.GroupCode ? (
              <div className="text-[11px] text-gray-500 mt-1">الوزارة: {ministryQuery}</div>
            ) : null}
          </motion.div>

          {/* الدائرة — بحث + اقتراح */}
          <motion.div variants={itemAnim} className="relative">
  <label className="block text-xs text-gray-600 mb-1">الدائرة</label>
  <input
    className={cls(
      "w-full rounded-md px-3 py-2 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105 disabled:bg-gray-100 disabled:cursor-not-allowed",
      fieldErrors.U_LV1 ? "border-rose-500 ring-rose-300 ring-2" : "border border-gray-300"
    )}
    placeholder={isDeptLoading ? "جارٍ التحميل…" : (form.GroupCode ? "اكتب اسم الدائرة للبحث…" : "اختر وزارة أولاً")}
    value={deptQuery}
    onChange={(e) => {
      const v = e.target.value;
      setDeptQuery(v);
      setShowDeptOpts(true);
      const q = v.trim().toLowerCase();
      const list = (departments || []).filter(d => String(d).toLowerCase().includes(q));
      setDeptOpts(list);
      setFieldErrors(p => ({ ...p, U_LV1: false })); // شيل خطأ الدائرة
    }}
    onFocus={() => { if (form.GroupCode) setShowDeptOpts(true); }}
    onBlur={() => {
      setTimeout(() => setShowDeptOpts(false), 150);
      // لو كتب يدويًا وما اختار من القائمة، خزّنه
      setForm(p => ({ ...p, U_LV1: (deptQuery || "").trim() }));
    }}
    disabled={!form.GroupCode}
  />
  {showDeptOpts && form.GroupCode && (
    <div className="absolute top-full left-0 right-0 z-50 mt-1 bg-white border border-indigo-200 rounded-md shadow-xl max-h-64 overflow-auto">
      {(deptOpts || []).length === 0 && (
        <div className="px-3 py-2 text-sm text-gray-500">لا توجد نتائج</div>
      )}
      {(deptOpts || []).map((d) => (
        <div
          key={d}
          onMouseDown={() => {
            setForm(p => ({ ...p, U_LV1: d }));
            setDeptQuery(d);
            setShowDeptOpts(false);
          }}
          className="px-3 py-2 hover:bg-indigo-50 cursor-pointer text-sm"
        >
          {d}
        </div>
      ))}
    </div>
  )}

</motion.div>

        <motion.div variants={itemAnim}>
  <label className="block text-xs text-gray-600 mb-1">المديرية</label>
  <input
    className={cls(
      "w-full rounded-md px-3 py-2 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105",
      fieldErrors.U_LV2 ? "border-rose-500 ring-rose-300 ring-2" : "border border-gray-300"
    )}
    value={form.U_LV2}
    onChange={(e) => { setF("U_LV2")(e); setFieldErrors(p => ({ ...p, U_LV2:false })); }}
    placeholder="المديرية"
  />
 
</motion.div>


          {/* الجهة */}
         <motion.div variants={itemAnim}>
  <label className="block text-xs text-gray-600 mb-1">الجهة</label>
  <select
    className={cls(
      "w-full rounded-md px-3 py-2 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105",
      fieldErrors.U_HKU_CODE ? "border-rose-500 ring-rose-300 ring-2" : "border border-gray-300"
    )}
    value={form.U_HKU_CODE}
    onChange={(e) => {
      const code = e.target.value;
      const item = hkuList.find(h => String(h.Code) === code);
      setForm(p => ({ ...p, U_HKU_CODE: code, U_HKU: item?.Name || "" }));
      setFieldErrors(p => ({ ...p, U_HKU_CODE: false }));
    }}
  >
    <option value="">{isHKULoading ? "جارٍ التحميل…" : "— اختر الجهة —"}</option>
{hkuList.map((h) => {
  const codeStr = String(h.Code ?? "").padStart(2, "0"); // 01/02/03...
  return (
    <option key={h.Code} value={String(h.Code)}>
     {h.Name}
    </option>
  );
})}

  </select>
  
</motion.div>


          {/* موظف العلاقات */}
        <motion.div variants={itemAnim}>
  <label className="block text-xs text-gray-600 mb-1">اسم موظف العلاقات</label>
  <input
    className={cls(
      "w-full rounded-md px-3 py-2 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105",
      fieldErrors.U_HKUN ? "border-rose-500 ring-rose-300 ring-2" : "border border-gray-300"
    )}
    value={form.U_HKUN}
    onChange={(e) => { setF("U_HKUN")(e); setFieldErrors(p => ({ ...p, U_HKUN:false })); }}
    placeholder="اسم الموظف"
  />
  
</motion.div>


          {/* الهاتف */}
          <motion.div variants={itemAnim}>
            <label className="block text-xs text-gray-600 mb-1">رقم الهاتف</label>
            <input
              inputMode="numeric"
              pattern="^\\d{10}$"
              maxLength={10}
              className={cls(
                "w-full rounded-md px-3 py-2 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105",
                fieldErrors.Phone1 ? "border-rose-500 ring-rose-300 ring-2" : "border border-gray-300"
              )}
              value={form.Phone1}
              onChange={onPhoneChange}
              onBlur={() => { if (!isPhoneValid) setFieldErrors((p)=>({...p, Phone1:true})); }}
              placeholder="مثال: 7712345678"
            />
            {!isPhoneValid && form.Phone1 !== "" && (
              <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">يجب أن يكون 10 أرقام بالضبط.</div>
            )}
          </motion.div>

          {/* شروط الدفع (OCTG) */}
          <motion.div variants={itemAnim}>
            <label className="block text-xs text-gray-600 mb-1">عدد الأقساط</label>
            <select
              className="w-full rounded-md px-3 py-2 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105 border border-gray-300"
              value={form.GroupNum}
              onChange={setF("GroupNum")}
            >
              <option value="">{isTermsLoading ? "جارٍ التحميل…" : "— اختر شرط الدفع —"}</option>
              {terms.map((t) => (
                <option key={String(t.GroupNum)} value={String(t.GroupNum)}>
                  {t.PymntGroup}{t.InstalNo ? ` — (${t.InstalNo} قسط)` : ""}
                </option>
              ))}
            </select>
            <div className="text-[11px] text-gray-500 mt-1">يُحفظ في حقل GroupNum الخاص بالزبون.</div>
          </motion.div>
        </motion.div>

        {/* المرفقات */}
        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={openAttachDialog}
            disabled={attBusy}
            className={cls(
              "px-4 py-2 rounded-lg font-semibold shadow text-white",
              attBusy ? "bg-indigo-400 opacity-80 cursor-not-allowed" : "bg-indigo-600 hover:bg-indigo-700"
            )}
          >
            {attBusy ? "جارٍ رفع المرفقات…" : "إضافة مرفقات (إلى SAP)"}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.pdf"
            multiple
            className="hidden"
            onChange={onAttachSelected}
          />
          {form.AttachmentEntry && (
            <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">
              سيتم ربط المرفق رقم: {form.AttachmentEntry}
            </div>
          )}
        </div>

        {/* الأزرار */}
        <div className="mt-6 flex items-center gap-3">
          <button
            disabled={busy}
            onClick={submit}
            className={cls(
              "px-6 py-3 rounded-lg font-semibold shadow text-white",
              busy ? "bg-emerald-500 opacity-80 cursor-not-allowed" : "bg-emerald-600 hover:bg-emerald-700"
            )}
          >
            {busy ? (isEdit ? "جارٍ الحفظ…" : "جارٍ الإنشاء…") : (isEdit ? "حفظ التعديلات" : "إنشاء الزبون")}
          </button>
          {msg && <div className="text-sm">{msg}</div>}
        </div>
      </motion.div>

      <ToastStack toasts={toasts} onClose={closeToast} />
    </div>
  );
}
