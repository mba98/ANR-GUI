// app/sale-order/page.jsx
"use client";

import { motion, AnimatePresence } from "framer-motion";
import { useState, useRef, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import html2canvas from "html2canvas";


// --- Toasts (مودرن، RTL) ---
function Toast({ t, onClose }) {
  const palette = {
    success: "bg-emerald-600",
    error: "bg-rose-600",
    warning: "bg-amber-500",
    info: "bg-slate-800",
  };
  const icon = {
    success: "✓",
    error: "✖",
    warning: "⚠",
    info: "ℹ",
  }[t.type || "info"];

  return (
    <motion.div
      initial={{ opacity: 0, y: -14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -14, scale: 0.98 }}
      transition={{ type: "spring", stiffness: 300, damping: 24 }}
      className={`text-white ${palette[t.type] || palette.info} bg-opacity-95 backdrop-blur
                  shadow-xl border border-white/20 rounded-xl px-4 py-3 flex items-start gap-3 min-w-[260px] max-w-[90vw]`}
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

const todayLocalISO = () => {
  const now = new Date();
  const tzOffsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - tzOffsetMs).toISOString().slice(0, 10); // YYYY-MM-DD
};

// debounce عام
function debounce(fn, delay = 350) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
}
const parseMoney = (v) => Number(String(v).replace(/,/g, "")) || 0;

// يحوّل أي قيمة (حتى لو بيها فواصل أو أرقام عربية) إلى رقم مضمون
const toNum = (v) => {
  const map = { "٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9" };
  const s = String(v ?? "")
    .replace(/[٠-٩]/g, d => map[d])   // أرقام عربية → لاتينية
    .replace(/[^\d.-]/g, "");         // نشيل أي شي غير رقم/سالب/نقطة
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

// يرجّع عدد الأقساط الحقيقي من termsList حسب المجموعة المختارة
const getInstCount = (groupNum, list) => {
  const t = (list || []).find(x => String(x.GroupNum) === String(groupNum));
  if (!t) return 0;
  // أشهر الأسماء المحتملة للحقل
  const cand = [t.InstalNo, t.NumOfInstallments, t.NumInstallments, t.Installments];
  for (const v of cand) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) return n;
  }
  // fallback: لو الاسم مو واضح نستخرج أي رقم من النص
  const m = String(t.PymntGroup || t.Name || "").match(/\d+/);
  return m ? Number(m[0]) : 0;
};


const cls = (...a) => a.filter(Boolean).join(" ");

export default function SaleOrderPage() {
  const router = useRouter();

  
  // ---------- الزبون ----------
  const [cardCode, setCardCode] = useState("");
  const [cardName, setCardName] = useState("");
  const [groupName, setGroupName] = useState("");    // اسم الوزارة للعرض فقط
  const [phone1, setPhone1] = useState("");
  const [U_LV1, setU_LV1] = useState("");            // الدائرة
  const [U_LV2, setU_LV2] = useState("");            // المديرية
  const [U_HKU, setU_HKU] = useState("");            // كود الجهة
  const [U_HKUN, setU_HKUN] = useState("");          // اسم موظف العلاقات
  const [HKUName, setHKUName] = useState("");        // اسم الجهة للعرض

  const [lastCreatedDocEntry, setLastCreatedDocEntry] = useState(null);

  // حتى الاسم ليطلع مرتين
  const customerInputRef = useRef(null);
  const skipCustSearchRef = useRef(false);

  
  // بحث واقتراح
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerOpts, setCustomerOpts] = useState([]);
  const [showCustOpts, setShowCustOpts] = useState(false);
  const [isCustLoading, setIsCustLoading] = useState(false);
  const [custError, setCustError] = useState("");

  // اختيار معلّق + لقطة بعد القراءة
  const [pendingBP, setPendingBP] = useState(null);
  const [bpSAP, setBpSAP] = useState(null);
  const isSAPCustomer = !!bpSAP; // NEW: قفل بعض الحقول عند زبون من SAP

  // ---------- اوردر ----------
  const [docDate, setDocDate] = useState(todayLocalISO());
  const [installments, setInstallments] = useState("");
  const [payType, setPayType] = useState("");
  const [discountAmt, setDiscountAmt] = useState(0);
  const [platformAmt, setPlatformAmt] = useState(0);

  // رقم الفاتورة → سيُحفظ في NumAtCard (Customer Ref. No.)
  const [invoiceNo, setInvoiceNo] = useState("");

  // NEW: رقم الدفتر (PDF فقط)
  const [bookNo, setBookNo] = useState("");
  
  

  // NEW: مدخل البيانات (يُقرأ من /api/me)
  const [dataEntryName, setDataEntryName] = useState("");

  // NEW: معرّف المنصّة → U_ManRef (يروح للـSAP في الهيدر)
  const [platformRef, setPlatformRef] = useState("");

  // ملاحظات للـPDF فقط (لا تُرسل إلى SAP)
  const [remarks, setRemarks] = useState("");

  // ---------- مراجع ----------
  const [ministries, setMinistries] = useState([]);
  const [selectedMinistryCode, setSelectedMinistryCode] = useState("");

  const [warehouseCode, setWarehouseCode] = useState(process.env.NEXT_PUBLIC_DEFAULT_WHS || "010");

const [hasCreated, setHasCreated] = useState(false); // هل تم إنشاء الأوردر؟
const [canPrint, setCanPrint] = useState(false);
const [autoPrintOnce, setAutoPrintOnce] = useState(false);

// --- Pay Type mapping (code <-> label) ---
const PAYTYPE_CODE_TO_LABEL = { "01": "الكتروني", "02": "منصة", "03": "يدوي" };
const PAYTYPE_LABEL_TO_CODE = Object.fromEntries(
  Object.entries(PAYTYPE_CODE_TO_LABEL).map(([k, v]) => [v, k])
);

const [autoInvLoading, setAutoInvLoading] = useState(false);
function nextFrom(prev, fallbackPad = 6) {
  const s = String(prev || "");
  const m = s.match(/(\d+)(?!.*\d)/);
  if (!m) return "1".padStart(fallbackPad, "0");
  const n = BigInt(m[1]) + 1n;
  const padded = n.toString().padStart(m[1].length, "0");
  return s.slice(0, m.index) + padded + s.slice(m.index + m[1].length);
}

async function suggestNextInvoiceNoGlobal() {
  try {
    setAutoInvLoading(true);
    const res = await fetch(`/api/orders/last-invoice`, { cache: "no-store" });
    const j = await res.json();
    if (j?.ok) {
      // لا نكسر كتابة المستخدم إذا كان كاتب رقم
      setInvoiceNo(prev => (prev?.trim() ? prev : j.next || nextFrom("")));
    }
  } catch { /* silent */ }
  finally { setAutoInvLoading(false); }
}

  // NEW: وزارة قابلة للبحث
  const [ministryQuery, setMinistryQuery] = useState("");
  const [ministryOpts, setMinistryOpts] = useState([]);
  const [showMinistryOpts, setShowMinistryOpts] = useState(false);

  const [departments, setDepartments] = useState([]);
  const [isMinLoading, setIsMinLoading] = useState(false);
  const [minError, setMinError] = useState("");

  const [termsList, setTermsList] = useState([]);   // [{GroupNum, Name}]
  const [termsLoading, setTermsLoading] = useState(false);

  // ———— الجهة HKU
  const [hkuList, setHkuList] = useState([]);
  const [selectedHKU, setSelectedHKU] = useState("");

  // ---------- أصناف + مندوب ----------
  const [items, setItems] = useState([
    { id: Date.now(), itemCode: "", description: "", slpCode: null, slpName: "", quantity: 1, price: 0, onHand: 0, category: "" } // [NEW]
  ]);
  const [itemOpts, setItemOpts] = useState({});
  const [showItemOpts, setShowItemOpts] = useState({});

  // NEW: لستة المندوبين ثابتة (Dropdown فقط)
  const [salesList, setSalesList] = useState([]);
  const [salesLoading, setSalesLoading] = useState(false);
  const salesPrefetchedRef = useRef(false);

  // ---------- مساعدات ----------
  const nf = new Intl.NumberFormat("en-US");
  const container = { hidden: { opacity: 0 }, show: { opacity: 1, transition: { staggerChildren: 0.08 } } };
  const itemAnim = { hidden: { opacity: 0, y: 15 }, show: { opacity: 1, y: 0 } };
  const inputsRef = useRef([]);
  const FIELDS_PER_ROW = 5;

  // رقم الفاتورة — تحميل تلقائي من آخر ORDR.NumAtCard + 1
const [isLoadingInvoiceRef, setIsLoadingInvoiceRef] = useState(false);
const userEditedInvoiceRef = useRef(false);

  // عمل لود منفصل لكل صنف
  const [isItemLoading, setIsItemLoading] = useState({});     // { [rowId]: bool }
  const [itemSearchError, setItemSearchError] = useState({}); // { [rowId]: string }

  // كاش
  const byCodeCache = useRef(new Map());
  const customerAbortRef = useRef(null);
  const customerCache = useRef(new Map());
  const departmentsCache = useRef(new Map());
  const departmentsAbortRef = useRef(null);

  // ---------- طباعة داخل Modal ----------
  const [printOpen, setPrintOpen] = useState(false);
  const [printUrl, setPrintUrl] = useState("");
  const printIframeRef = useRef(null);

  // حالات تحميل للأزرار
  const [readingBP, setReadingBP] = useState(false);
  const [creatingSO, setCreatingSO] = useState(false);

  // ---------- Toasts ----------
  const [toasts, setToasts] = useState([]);
  const closeToast = (id) => setToasts((prev) => prev.filter((x) => x.id !== id));
  const notify = (type, title, message = "") => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, title, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((x) => x.id !== id));
    }, 5500);
  };

  // --- منع التكرار بنفس البيانات بعد الإنشاء ---
  const lastSubmittedSigRef = useRef(null);    // آخر بصمة تم الإرسال بها

  // --- أخطاء الفالديشن لتمييز الحقول ---
  const [fieldErrors, setFieldErrors] = useState({
    customer: false,
    ministry: false,
    phone1: false,
    invoiceNo: false,
    installments: false,
    
  });
  const [itemErrors, setItemErrors] = useState({}); // { [rowId]: { price:bool, slpName:bool } }
  const markItemError = (rowId, key, val) =>
    setItemErrors((p) => ({ ...p, [rowId]: { ...(p[rowId] || {}), [key]: val } }));

  function ensureOption(list, code, name) {
    const c = String(code ?? "");
    if (!c || !name) return list || [];
    return (list || []).some((x) => String(x.Code) === c) ? list : [{ Code: c, Name: String(name) }, ...(list || [])];
  }
async function createThenPreview() {
  await createSO(); // المودال يفتح داخل createSO بعد النجاح
}

  async function fetchSalesByKeys(keys) {
    const seen = new Set();
    const acc = [];
    const batch = async (arr, size = 4) => {
      for (let i = 0; i < arr.length; i += size) {
        const part = arr.slice(i, i + size);
        const results = await Promise.allSettled(
          part.map(k => fetch(`/api/sales-emp/search?q=${encodeURIComponent(k)}`))
        );
        for (const r of results) {
          if (r.status === "fulfilled" && r.value.ok) {
            try {
              const j = await r.value.json();
              const rows = Array.isArray(j?.rows) ? j.rows : [];
              for (const s of rows) {
                const code = String(s.SlpCode ?? "");
                if (!seen.has(code)) {
                  seen.add(code);
                  acc.push(s);
                }
              }
            } catch { }
          }
        }
      }
    };
    await batch(keys, 4);
    return acc;
  }

  async function loadDepartments(groupCode, prefillName = "") {
    if (prefillName) setDepartments([prefillName]);
    if (!groupCode) { setDepartments([]); return; }
    const cached = departmentsCache.current.get(String(groupCode));

    if (Array.isArray(cached) && cached.length > 0) {
      setDepartments(cached);
      return;
    }
    if (departmentsAbortRef.current) departmentsAbortRef.current.abort();
    const ctrl = new AbortController();
    departmentsAbortRef.current = ctrl;
    try {
      const r = await fetch(`/api/reference/departments?groupCode=${encodeURIComponent(groupCode)}`, { signal: ctrl.signal });
      const j = await r.json();
      if (ctrl.signal.aborted) return;
      const rows = Array.isArray(j?.rows) ? j.rows : [];
      if (rows.length > 0) {
        departmentsCache.current.set(String(groupCode), rows);
      } else {
        departmentsCache.current.delete(String(groupCode));
      }
      setDepartments(rows.length ? rows : (prefillName ? [prefillName] : []));

    } catch {
      if (!ctrl.signal.aborted) setDepartments(prefillName ? [prefillName] : []);
    }
  }
useEffect(() => {
  if (payType !== "02") setPlatformRef("");
}, [payType]);
  // لو الكود موجود والاسم فارغ ثم نزلت اللستة — نكمل الاسم تلقائياً
  useEffect(() => {
    if (!U_HKU) return;
    if (HKUName) return;
    const h = hkuList.find(x => String(x.Code) === String(U_HKU));
    if (h?.Name) setHKUName(h.Name);
  }, [U_HKU, HKUName, hkuList]);

  useEffect(() => {
  if (!invoiceNo?.trim()) suggestNextInvoiceNoGlobal();
}, []); // أول تحميل فقط

  // استمع لإشعار إنشاء زبون من لسان آخر
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === "bp-created" && e.newValue) consumeBPCreated();
      if (e.key === "bp-updated" && e.newValue) consumeBPEdited();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);



  
// هل توجد أي قائمة مفتوحة الآن؟
const anyPopupOpen =
  showCustOpts || showMinistryOpts || Object.values(showItemOpts).some(Boolean);

useEffect(() => {
  if (!anyPopupOpen) return; // شغّل المراقب فقط عند وجود قائمة مفتوحة
  const onOutside = (e) => {
    const t = e.target;
    // لو الضغط كان داخل أي قائمة من قوائمنا لا نغلق
    if (
      t.closest('[data-popover="item-suggest"]') ||
      t.closest('[data-popover="cust-suggest"]') ||
      t.closest('[data-popover="ministry-suggest"]')
    ) return;

    // إغلاق الكل إذا كان الضغط بالخارج
    setShowItemOpts({});
    setShowCustOpts(false);
    setShowMinistryOpts(false);
  };

  // استخدم pointerdown حتى يشتغل بسرعة قبل الـclick
  document.addEventListener("pointerdown", onOutside);
  return () => document.removeEventListener("pointerdown", onOutside);
}, [anyPopupOpen]);

useEffect(() => {
  const onKey = (e) => {
    if (e.key === "Escape") {
      setShowItemOpts({});
      setShowCustOpts(false);
      setShowMinistryOpts(false);
    }
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}, []);

  useEffect(() => {
    function onMsg(e) {
      const msg = e.data;
      if (msg?.type === "bp-created" && msg.bp?.CardCode) {
        try {
          localStorage.setItem("bp-created", JSON.stringify({
            CardCode: msg.bp.CardCode,
            CardName: msg.bp.CardName || "",
            ts: Date.now(),
          }));
        } catch { }
        consumeBPCreated();
        return;
      }

      if (msg?.type === "bp-updated" && msg.bp?.CardCode) {
        try {
          localStorage.setItem("bp-updated", JSON.stringify({
            CardCode: msg.bp.CardCode,
            CardName: msg.bp.CardName || "",
            ts: Date.now(),
          }));
        } catch { }
        consumeBPEdited();
        return;
      }
    }
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, []);

  useEffect(() => {
    const onFocus = () => { consumeBPCreated(); consumeBPEdited(); };
    const onVis = () => { if (!document.hidden) { consumeBPCreated(); consumeBPEdited(); } };

    // أول تحميل أيضًا
    consumeBPCreated();
    consumeBPEdited();

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);



  // ---------- تحميل الوزارة ----------
  useEffect(() => {
    let cancelled = false;
    async function loadMinistries() {
      setMinError("");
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
        if (cancelled) return;
        setMinistries((prev) => {
          const list = rows || [];
          if (selectedMinistryCode && (groupName || "").trim()) {
            return ensureOption(list, selectedMinistryCode, groupName);
          }
          return list;
        });
      } catch (e) {
        if (!cancelled) {
          setMinError(e?.message || "فشل تحميل الوزارات");
          setMinistries((prev) => prev || []);
        }
      } finally {
        if (!cancelled) setIsMinLoading(false);
      }
    }
    loadMinistries();
    return () => { cancelled = true; };
  }, []); // eslint-disable-line

  useEffect(() => {
    const m = ministries.find(x => String(x.Code) === String(selectedMinistryCode));
    setGroupName(m?.Name || "");
    if (!isSAPCustomer) setMinistryQuery(m?.Name || "");
    if (selectedMinistryCode) {
      loadDepartments(selectedMinistryCode, U_LV1 || "");
    } else {
      setDepartments([]);
    }
  }, [selectedMinistryCode, ministries]); // eslint-disable-line

  useEffect(() => {
    (async () => {
      setTermsLoading(true);
      try {
        const r = await fetch("/api/reference/payment-terms", { cache: "no-store" });
        const j = await r.json();
        if (j?.ok && Array.isArray(j.rows)) setTermsList(j.rows);
      } finally {
        setTermsLoading(false);
      }
    })();
  }, []);

  // 🔧 نحول Code و Name إلى string ونضمن عدم وجود null
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/api/reference/hku?all=1");
        const j = await r.json();
        if (j.ok) {
          const rows = (j.rows || []).map(h => ({
            Code: String(h.Code ?? ""),
            Name: String(h.Name ?? "")
          }));
          setHkuList(rows);
        }
      } catch { }
    })();
  }, []);

useEffect(() => {
  let cancelled = false;

  async function prefillInvoiceNo() {
    try {
      setIsLoadingInvoiceRef(true);
      const r = await fetch("/api/orders/last-invoice", { cache: "no-store" });
      const j = await r.json().catch(() => ({}));
      if (!cancelled && j?.ok) {
        // لا نكسر إدخال المستخدم لو كتب قبل رجوع الطلب
        if (!userEditedInvoiceRef.current && !invoiceNo) {
          setInvoiceNo(String(j.next || "").trim());
        }
      }
    } finally {
      if (!cancelled) setIsLoadingInvoiceRef(false);
    }
  }

  prefillInvoiceNo();
  return () => { cancelled = true; };
}, []); // مرة واحدة عند التحميل

// ⏳ يحدث رقم الفاتورة كل 1 ثانية من الـSAP
useEffect(() => {
  const timer = setInterval(async () => {
    try {
      if (userEditedInvoiceRef.current) return; // المستخدم كتب يدويًا → لا نغلط عليه
      const r = await fetch("/api/orders/last-invoice", { cache: "no-store" });
      const j = await r.json();
      if (j?.ok) {
setInvoiceNo(prev => {
  if (userEditedInvoiceRef.current) return prev; // لا تلمس لو المستخدم كتب يدويًا
  return String(j.next || "").trim();            // دايمًا نجيب الجديد من الساب
});      }
    } catch (e) {
      console.error("فشل تحديث رقم الفاتورة:", e);
    }
  }, 5000); // كل 5 ثواني

  return () => clearInterval(timer);
}, []);

  // NEW: حمّل لستة المندوبين (prefetch جزئي)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (salesPrefetchedRef.current) return;
      salesPrefetchedRef.current = true;
      setSalesLoading(true);
      try {
        const keys = [
          ..."اأإآبتثجحخدذرزسشصضطظعغفقكلمنهوي".split(""),
          ..."abcdefghijklmnopqrstuvwxyz".split(""),
          ..."0123456789".split("")
        ].slice(0, 24);
        const all = await fetchSalesByKeys(keys);
        if (!cancelled) setSalesList(all);
      } finally {
        if (!cancelled) setSalesLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // 👇 ضِفها فوق أو بدل القديمة
  async function loadAllSales() {
    setSalesLoading(true);
    try {
      const r = await fetch("/api/sales-emp/search?all=1", { cache: "no-store" });
      const j = await r.json();
      setSalesList(Array.isArray(j?.rows) ? j.rows : []); // rows: [{ SlpCode, SlpName }]
    } finally {
      setSalesLoading(false);
    }
  }

  useEffect(() => { loadAllSales(); }, []);


  async function ensureSalesLoadedOnFocus() {
    if (salesList.length || salesLoading) return;
    setSalesLoading(true);
    try {
      const r = await fetch("/api/sales-emp/search?all=1");
      const j = await r.json();
      if (j.ok) setSalesList(Array.isArray(j.rows) ? j.rows : []);
    } finally {
      setSalesLoading(false);
    }
  }

  // ---------- بحث الزبون ----------
  const doSearchCustomers = useMemo(() => debounce(async (q) => {
    setCustError("");
    if (!q || q.length < 3) {
      setCustomerOpts([]); setIsCustLoading(false); return;
    }
    const cached = customerCache.current.get(q);
    if (cached) {
      setCustomerOpts(cached); setIsCustLoading(false); setShowCustOpts(true); return;
    }
    if (customerAbortRef.current) customerAbortRef.current.abort();
    const ctrl = new AbortController();
    customerAbortRef.current = ctrl;
    try {
      setIsCustLoading(true);
      const res = await fetch(`/api/customers/search?q=${encodeURIComponent(q)}`, {
        signal: ctrl.signal, headers: { Accept: "application/json" }
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status} ${txt || ""}`);
      }
      const data = await res.json();
      if (ctrl.signal.aborted) return;
      if (data?.ok && Array.isArray(data.rows)) {
        customerCache.current.set(q, data.rows);
        setCustomerOpts(data.rows);
        setShowCustOpts(true);
      } else {
        setCustomerOpts([]); setShowCustOpts(true);
      }
    } catch (e) {
      if (e.name !== "AbortError") {
        setCustError(e.message || "فشل التحميل");
        setCustomerOpts([]); setShowCustOpts(true);
      }
    } finally {
      if (!ctrl.signal.aborted) setIsCustLoading(false);
    }
  }, 200), []);

  useEffect(() => {
    if (skipCustSearchRef.current) {
      skipCustSearchRef.current = false;
      return;
    }
    if (customerQuery && customerQuery.length >= 3) {
      doSearchCustomers(customerQuery);
    } else {
      setCustomerOpts([]);
    }
  }, [customerQuery, doSearchCustomers]);

  // ---------- قراءة معلومات الزبون ----------
  async function readCustomerFromSystem(arg) {
    if (readingBP) return;
    setReadingBP(true);
    try {
      const forced = (typeof arg === "string" ? arg : "").trim();
      const code = (forced || pendingBP?.CardCode || cardCode || "")
        .toString().trim();

      if (!code) {
        notify("warning", "الرجاء اختيار زبون",
          "اختر من الاقتراح أو اكتب كود الزبون ثم اضغط قراءة معلومات الزبون.");
        return;
      }

      let d = byCodeCache.current.get(code);
      if (!d) {
        const url = `/api/customers/by-code?light=1&code=${encodeURIComponent(code)}&t=${Date.now()}`;
        const res = await fetch(url, { cache: "no-store" }); const data = await res.json();
        if (data?.ok && data.bp) {
          d = data.bp;
          byCodeCache.current.set(code, d);
        } else {
          notify("error", "لم يتم العثور على الزبون في السستم");
          setInstallments(""); // don't force 16
          return;
        }
        try {
          if (code) {
            const r2 = await fetch(`/api/orders/last-manref?cardCode=${encodeURIComponent(code)}`);
            const j2 = await r2.json();
            if (j2?.ok && j2.last && typeof j2.last.U_ManRef === "string") {
              setPlatformRef(j2.last.U_ManRef);
            }
          }
        } catch { }
      }

      setBpSAP(d);
      setCardCode(d.CardCode || "");
      setCardName(d.CardName || "");
      setPhone1(d.Phone1 || "");
      setCustomerQuery(d.CardName || d.CardCode || "");
      // ⬇️ NEW: default installments from SAP (CentralBankInd) with fallback 16
      // Default installments from BP.PayTermsGrpCode → fallback 16
      // default installments from BP.PayTermsGrpCode → no risky fallback
      const defTerms = Number(d?.PayTermsGrpCode);
      setInstallments(Number.isFinite(defTerms) && defTerms > 0 ? String(defTerms) : "");

      if (d.GroupCode != null) {
        const gc = String(d.GroupCode);
        if (d.GroupName) setGroupName(d.GroupName);
        setSelectedMinistryCode(gc);
        setMinistries(prev => ensureOption(prev || [], gc, d.GroupName || ""));
        setMinistryQuery(d.GroupName || "");

        // امسح أي نتيجة قديمة (خصوصًا لو كانت فاضية) وأعد التحميل
        departmentsCache.current.delete(String(gc));
        loadDepartments(gc, d.U_LV1 || "");
      } else {
        setSelectedMinistryCode("");
        setGroupName("");
        setMinistryQuery("");
      }
      setU_LV1(d.U_LV1 || "");
      setU_LV2(d.U_LV2 || "");

      // 🔧 نوحّد الكود كنص
      const hkuCode = String(d.U_HKU ?? d.HKUCode ?? "");
      const hkuNameFromSAP = String(d.HKU_Name ?? "");
      setU_HKU(hkuCode);
      setSelectedHKU(hkuCode);

      // جرّب الاسم من اللستة إذا ما وصل من الساب
      const fromList = hkuList.find(x => String(x.Code) === hkuCode);
      setHKUName(hkuNameFromSAP || fromList?.Name || "");

      // ⭐️ مهم: نضمن وجود الخيار داخل القائمة حتى لو اللستة ما نازلة بعد
      setHkuList(prev => {
        const list = Array.isArray(prev) ? prev : [];
        const exists = list.some(x => String(x.Code) === hkuCode);
        if (!hkuCode || exists) return list;
        return [{ Code: hkuCode, Name: hkuNameFromSAP || fromList?.Name || hkuCode }, ...list];
      });

      // اسم موظف العلاقات
      setU_HKUN(String(d.U_HKUN ?? ""));

      // 🔧 نوحّد الكود كنص ونستخرج الاسم من اللستة عند الحاجة
      // (تمت المعالجة أعلاه، لا داعي لإعادة التعريف)

    } finally {
      setReadingBP(false);
    }
  }

  // Enter على حقل الزبون
  const handleCustomerKeyDown = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (readingBP) return;

    if (showCustOpts && (customerOpts?.length || 0) > 0) {
      const bp = customerOpts[0];
      skipCustSearchRef.current = true;
      setPendingBP(bp);
      setCustomerQuery(bp.CardName || "");
      setCardCode(bp.CardCode || "");
      setCustomerOpts([]);
      setShowCustOpts(false);
      readCustomerFromSystem(bp.CardCode);
      return;
    }
    readCustomerFromSystem(cardCode);
  };

  // ---------- ايتمات ----------
 const doSearchItems = useMemo(() => debounce(async (rowId, q) => {
  setItemSearchError(p => ({ ...p, [rowId]: "" }));
  if (!q || q.length < 3) {
    setItemOpts(p => ({ ...p, [rowId]: [] }));
    setIsItemLoading(p => ({ ...p, [rowId]: false }));
    return;
  }
  setIsItemLoading(p => ({ ...p, [rowId]: true }));
  try {
    // 1) نبحث بالاسم/الكود (بدون مخزون)
    const res = await fetch(`/api/items/search?q=${encodeURIComponent(q)}`);
    const data = await res.json();
    let rows = (data.ok && Array.isArray(data.rows)) ? data.rows : [];

    // 2) نجيب المخزون الحقيقي من byCode
    const whs = warehouseCode || "010";
    const withStock = await Promise.all(rows.map(async (r) => {
      try {
        const r2 = await fetch(`/api/items/byCode?code=${encodeURIComponent(r.ItemCode)}&whs=${whs}`);
        const j2 = await r2.json();
        if (j2.ok && Array.isArray(j2.rows) && j2.rows[0]) {
          return { ...r, OnHand: j2.rows[0].OnHand };
        }
      } catch {}
      return { ...r, OnHand: 0 };
    }));

    setItemOpts(p => ({ ...p, [rowId]: withStock }));
  } catch (e) {
    setItemSearchError(p => ({ ...p, [rowId]: "تعذر التحميل" }));
    setItemOpts(p => ({ ...p, [rowId]: [] }));
  } finally {
    setIsItemLoading(p => ({ ...p, [rowId]: false }));
  }
}, 300), [warehouseCode]);


  const onItemQueryChange = (rowIdx, value, field) => {
    const rowId = items[rowIdx].id;
    updateItem(rowIdx, field, value);
    setShowItemOpts((p) => ({ ...p, [rowId]: (value?.length || 0) >= 3 }));
    doSearchItems(rowId, value);
    if (field === "slpName") markItemError(rowId, "slpName", false);
    if (field === "price") markItemError(rowId, "price", false);
  };

const pickItem = async (rowIdx, it) => {
  const rowId = items[rowIdx].id;
  const newItems = [...items];

  newItems[rowIdx].itemCode = it.ItemCode;
  newItems[rowIdx].description = it.ItemName;
  newItems[rowIdx].category = it.U_LV1 || it.Category || "";
  newItems[rowIdx].onHand = 0; // مؤقت

  setItems(newItems);
  setShowItemOpts((p) => ({ ...p, [rowId]: false }));

  try {
    const res = await fetch(`/api/items/byCode?code=${encodeURIComponent(it.ItemCode)}&whs=${warehouseCode}`);
    const data = await res.json();
    if (data.ok && Array.isArray(data.rows) && data.rows.length > 0) {
      const stock = data.rows[0].OnHand || 0;
      setItems(prev => {
        const arr = [...prev];
        if (arr[rowIdx]?.itemCode === it.ItemCode) {
          arr[rowIdx].onHand = stock;
        }
        return arr;
      });
    }
  } catch (e) {
    console.error("فشل جلب المخزون:", e);
  }
};


  // خارطة تحويل اسم اليوزر → البائع على مستوى الهيدر (قابلة للتعديل لاحقًا)
  // ضعه قبل أي استخدام للماب/المقارنات
  const norm = s => String(s ?? "").trim().toLowerCase();
  const USER_TO_SLP = {
    "khatab.khalid": { code: 1, name: "خطاب خالد" },
    "mustafa.riyad": { code: 2, name: "مصطفى رياض" },
    "salah.ahmed": { code: 3, name: "صالح احمد" },
    "user4": { code: 4, name: "U4" },
    "user5": { code: 5, name: "U5" },
     "1234": { code: 6, name: "admin" },

  };
  const getUserMap = (u) => USER_TO_SLP[norm(u)] || null;

  // دالة مساعده تجيب SalesPersonCode من اسم اليوزر
  function resolveHeaderSalesByUser(username) {
    if (!username) return null;
    const m = USER_TO_SLP[String(username)] || null;
    return m && Number.isFinite(Number(m.code)) ? Number(m.code) : null;
  }

  function extractUserName(obj) {
    return (
      obj?.username ||
      obj?.user?.username ||
      obj?.name ||
      obj?.user?.name ||
      obj?.email ||
      obj?.user?.email ||
      obj?.login ||
      obj?.user?.login ||
      ""
    );
  }

  function tryParseCookie(name) {
    try {
      const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
      if (!m) return null;
      const raw = decodeURIComponent(m[1]);
      try { return JSON.parse(raw); } catch { return raw; }
    } catch { return null; }
  }



  useEffect(() => {
    (async () => {
      // 1) من الـ API
      try {
        const r = await fetch("/api/me", {
          method: "GET",
          headers: { Accept: "application/json", "Cache-Control": "no-store" },
          cache: "no-store",
          credentials: "include",
        });
        if (r.ok) {
          const me = await r.json().catch(() => ({}));
          const u1 = extractUserName(me);
          if (u1) { setDataEntryName(String(u1).trim()); return; }
          if (me?.ok && me?.user) {
            const u2 = extractUserName(me.user);
            if (u2) { setDataEntryName(String(u2).trim()); return; }
          }
        }
      } catch { }

      // 2) localStorage
      try {
        const keys = ["me", "user", "sessionUser", "portal_user"];
        for (const k of keys) {
          const raw = localStorage.getItem(k);
          if (!raw) continue;
          const obj = JSON.parse(raw);
          const u = extractUserName(obj);
          if (u) { setDataEntryName(String(u).trim()); return; }
        }
      } catch { }

      // 3) Cookies
      try {
        const cands = ["portal_user", "me", "user"];
        for (const c of cands) {
          const v = tryParseCookie(c);
          if (!v) continue;
          if (typeof v === "string" && v) { setDataEntryName(v.trim()); return; }
          const u = extractUserName(v);
          if (u) { setDataEntryName(String(u).trim()); return; }
        }
      } catch { }

      // 4) فشل
      setDataEntryName("");
    })();
  }, []);



  // ---------- تنقل الإدخال ----------
  const addItem = () => setItems((prev) => [...prev, { id: Date.now(), itemCode: "", description: "", slpCode: null, slpName: "", quantity: 1, price: 0, onHand: 0 }]);
  const updateItem = (index, field, value) => { const arr = [...items]; arr[index][field] = value; setItems(arr); };
  const removeItem = (id) => { setItems((prev) => prev.filter((x) => x.id !== id)); setItemErrors((p) => { const c = { ...p }; delete c[id]; return c; }); };
  const handleKeyDown = (e, i, j) => {
    const base = i * FIELDS_PER_ROW;
    if (e.key === "Enter" || e.key === "ArrowDown") { e.preventDefault(); const k = base + j + 1; inputsRef.current[k]?.focus(); }
    if (e.key === "ArrowUp") { e.preventDefault(); const k = base + j - 1; inputsRef.current[k]?.focus(); }
  };

  // احسب بس الأسطر الصحيحة وتطبّع القيم قبل الضرب/الجمع
const rowsForCalc   = items.filter(it => (it.itemCode || "").trim() && toNum(it.quantity) > 0);

const total         = rowsForCalc.reduce((s, it) => s + toNum(it.quantity) * toNum(it.price), 0);
const safeDiscount  = Math.min(toNum(discountAmt), total);
const afterDiscount = Math.max(total - safeDiscount, 0);
const taxAmount     = toNum(platformAmt);
const grandTotal    = afterDiscount + taxAmount;

  // صفحة إنشاء الزبون
  const NEW_BP_URL = "/customers/new";
  function openNewCustomerTab() {
    const params = new URLSearchParams({
      name: (customerQuery || cardName || "").trim(),
      phone: (phone1 || "").trim(),
    });
    window.open(`${NEW_BP_URL}?${params.toString()}`, "_blank");
  }

  function openEditCustomer() {
    const code = (pendingBP?.CardCode || cardCode || "").trim();
    if (!code) return;
    const params = new URLSearchParams({
      mode: "edit",
      code,
      source: "sale-order",
      returnTo: "/sale-order",
    });
    const w = window.open(`/customers/new?${params.toString()}`, "_blank", "noopener,noreferrer");
    if (!w) {
      notify("warning", "تعذّر فتح صفحة تعديل الزبون", "تحقق من السماح بالنوافذ المنبثقة (Popups).");
    }
  }

const logoUrl =
  typeof window !== "undefined"
    ? `${window.location.origin}/MHLogo.png`
    : "/MHLogo.png"; // fallback أثناء build
    
  function consumeBPCreated() {
    try {
      const raw = localStorage.getItem("bp-created");
      if (!raw) return false;
      const bp = JSON.parse(raw);
      if (!bp?.CardCode) return false;
      setCardCode(bp.CardCode || "");
      setCustomerQuery(bp.CardName || bp.CardCode || "");
      setPendingBP({ CardCode: bp.CardCode, CardName: bp.CardName || "" });
      localStorage.removeItem("bp-created");
      readCustomerFromSystem(bp.CardCode);
      notify("success", "تم استلام الزبون الجديد", `CardCode: ${bp.CardCode}`);
      lastSubmittedSigRef.current = null;
      return true;
    } catch {
      return false;
    }
  }

  function consumeBPEdited() {
    try {
      const raw = localStorage.getItem("bp-updated");
      if (!raw) return false;
      const bp = JSON.parse(raw);
      if (!bp?.CardCode) return false;

      // نظّف الكي حتى ما تعيد الاشتغال
      localStorage.removeItem("bp-updated");

      // اكسر كاش القراءة حتى تجيب أحدث نسخة
      byCodeCache.current.delete(String(bp.CardCode));

      // تحديث واجهة الأمر (اختياري)
      setCardCode(bp.CardCode || "");
      setCustomerQuery(bp.CardName || bp.CardCode || "");
      setPendingBP({ CardCode: bp.CardCode, CardName: bp.CardName || "" });

      // اقرأ من السستم بعد كسر الكاش
      readCustomerFromSystem(bp.CardCode);

      notify("success", "تم تعديل بيانات الزبون", `CardCode: ${bp.CardCode}`);
      lastSubmittedSigRef.current = null;
      return true;
    } catch {
      return false;
    }
  }



  // NEW: القسط حيّاً
  const instCount = getInstCount(installments, termsList);
const liveInstallment = instCount > 0 ? Math.round(grandTotal / instCount) : 0;



  // ---------- HTML Print (Portrait دائمًا) ----------
  function buildPrintHTML(snapshot) {
    const { doc = {}, customer = {}, lines = [] } = snapshot || {};
    // NEW: حقول إضافية للـPDF
    const bookNoLocal = doc?.BookNo || ""; // PDF فقط
    const dataEntryUser = doc?.DataEntryName || ""; // للعرض في PDF
    const manRefLocal = doc?.ManRef || ""; // نفس U_ManRef (نعرضه أيضًا)
    // فرض الطباعة عمودية دائمًا
    const pageSize = "A4";
    const screenW = "210mm";
    const screenH = "297mm";
    const fmt = (n) => (Number(n) || 0).toLocaleString("en-US");

    const now = new Date();
    let nowStr;
    try {
      nowStr = new Intl.DateTimeFormat("ar-IQ-u-nu-latn", {
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit"
      }).format(now);
    } catch {
      const pad = (x) => String(x).padStart(2, "0");
      nowStr = `${now.getFullYear()}/${pad(now.getMonth() + 1)}/${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
    }
    const subTotal = lines.reduce((s, l) => s + (Number(l.Quantity) || 0) * (Number(l.UnitPrice) || 0), 0);
    const discount = Math.min(Number(doc.Discount) || 0, subTotal);
    const afterDiscount = Math.max(subTotal - discount, 0);
const instCountNum = Number(doc?.InstallmentsCount ?? 0); // جاي من السناپشوت
const instCountDisplay = instCountNum || "—";
const rounding = Number(doc.PlatformAmt) || 0;
const grandTotalDoc = afterDiscount + rounding;
const installment = instCountNum > 0 ? Math.round(grandTotalDoc / instCountNum) : 0;

    const rowsHTML = (lines.length ? lines : []).map((l, i) => `
  <tr>
    <td class="c w36">${i + 1}</td>                                                             <!-- # -->
    <td class="w150">${(l.SalesPersonName || "").toString().replace(/</g, "&lt;")}</td>         <!-- المندوب -->
    <td class="code w130" dir="ltr">${(l.ItemCode || "")}</td>                                   <!-- رمز الصنف -->
    <td class="w280">
  <div class="desc">
    ${(l.Description || "").toString().replace(/</g, "&lt;")}
  </div>
</td>        <!-- اسم الصنف -->
    <td class="num w80">${fmt(l.Quantity)}</td>                                                  <!-- الكمية -->
    <td class="num w110">${fmt(l.UnitPrice)}</td>                                                <!-- سعر الوحدة -->
    <td class="num w120">${fmt((Number(l.Quantity) || 0) * (Number(l.UnitPrice) || 0))}</td>    <!-- الإجمالي -->
    <td class="w120">${(l.Category || "").toString().replace(/</g, "&lt;")}</td>                 <!-- الصنف (OITM.U_LV1) -->
  </tr>
`).join("");

    // لأوراق طويلة جدًا نقلل التكبير قليلًا
    const scale = lines.length > 10 ? 0.82 : lines.length > 7 ? 0.9 : 0.94;

    return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<style>
  @page { size: ${pageSize}; margin: 8mm 8mm 10mm 8mm; }
  *{box-sizing:border-box}
  body{font-family:Tahoma, Arial, sans-serif;color:#111}
  .sheet{}
  @media screen{
    body{background:#eee}
    .sheet{background:#fff;margin:12px auto;width:${screenW};min-height:${screenH};
      box-shadow:0 0 0 1px #ddd,0 8px 32px rgba(0,0,0,.08);padding:10mm}
  }
  @media print{
    .sheet{ zoom: ${scale}; transform-origin: top center; }
  }
  .muted{color:#666;font-size:11px}
.topbar{
  display:grid;
  grid-template-columns: 1fr auto 1fr;
  align-items:center;
  gap:8px;
  margin-bottom:10px;
}
.topbar .phones{justify-self:start;text-align:right;font-size:12px;line-height:1.3}
.topbar .phones .pair{display:grid;grid-template-columns:auto auto;column-gap:6px;align-items:center}
.topbar .phones .num{direction:ltr;text-align:left;font-weight:700}
.topbar .phones .lbl{white-space:nowrap}.topbar .centerLogo img{ height:44px; max-width:200px; object-fit:contain; display:block; }
.topbar .company{justify-self:end;text-align:right}
.topbar .company .name-ar{font-weight:800;font-size:20px}
.topbar .company .title{font-weight:800;font-size:16px;margin-top:6px}
  .topbar{
    display:grid;
    grid-template-columns: 1fr auto 1fr;
    grid-template-areas: "date logo title";
    align-items:center;
    gap:8px;
    margin-bottom:10px;
    direction:ltr;
  }
  .topbar .dt{ grid-area: date; justify-self: start !important; text-align: left; direction: ltr; color:#333; font-size:12px; }
  .topbar .centerLogo{ grid-area: logo; justify-self: center; }
  .topbar .centerLogo img{ height:44px; max-width:200px; object-fit:contain; display:block; }
  .topbar .titleR{ grid-area: title; justify-self: end; text-align: right; font-weight:800; font-size:22px; }

  .kv{border:1px solid #e7e7e7;border-radius:10px;padding:8px;margin-bottom:12px}
  .kv h3{margin:0 0 6px;font-size:12px;color:#333}
  .kv-grid{display:grid;grid-template-columns:repeat(4, 1fr);gap:8px}
  .kvp{border:1px solid #eee;border-radius:8px;padding:6px 8px}
  .kvp .k{font-size:11px;color:#666;margin-bottom:2px}
  .kvp .v{font-size:12px;color:#111}

  table{width:100%;border-collapse:collapse;font-size:12px}
  thead th{background:#111;color:#fff;border:1px solid #111;padding:8px;font-weight:700}
  tbody td{border:1px solid #ddd;padding:8px;vertical-align:top}
  tbody tr:nth-child(even) td{background:#fbfbfb}
  .num{ text-align:center; direction:ltr }
  .c{text-align:center}
.w36{width:36px}.w80{width:80px}.w110{width:110px}.w120{width:120px}.w130{width:130px}.w150{width:150px}.w280{width:280px}
  /* اسم الصنف: اعرضه كاملاً بعدّة أسطر */
.desc{
  white-space: normal;        /* يسمح بالتفاف السطور */
  overflow: visible;          /* لا تقص النص */
  display: block;             /* ألغِ line-clamp السابق */
  line-height: 1.25;
  word-break: break-word;     /* يكسر الكلمات/الأكواد الطويلة */
}
/* حتى يبدأ النص من أعلى الخلية ويظل الصف منتظم */
tbody td{ vertical-align: top; }
/* اختياري: يمنع كسر الصف بين صفحتين */
tr{ page-break-inside: avoid; }

  .summary{margin-top:12px;border:2px solid #111;border-radius:8px;overflow:hidden}
  .summary-grid{display:grid;grid-template-columns:repeat(5,1fr)}
  .summary-cell{display:flex;flex-direction:column;align-items:center;justify-content:center;
                padding:10px 8px;border-inline-start:1px solid #ddd}
  .summary-cell:first-child{border-inline-start:none}
  .summary-cell .label{font-size:12px;color:#333;margin-bottom:4px}
  .summary-cell .value{font-size:18px;font-weight:800;direction:ltr}

  /* يجعل نص الـ<select> يُقصّ بنقاط داخل حدود العمود */
.select-truncate {
  display: block;
  max-width: 100%;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
  .footer{margin-top:18px;display:flex;justify-content:space-between;gap:12px;color:#444;font-size:12px;align-items:flex-end}
  .sig{flex:1;border:1px dashed #bbb;border-radius:8px;padding:10px 12px;min-height:90px;display:flex;flex-direction:column;justify-content:flex-end}
  .sig .who{color:#111;font-weight:700;margin-bottom:6px}
  .sig .line{border-top:1px solid #999;padding-top:6px;text-align:center}

  @media print {
    html, body, .sheet, table, thead th, .logo {
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
      forced-color-adjust: none !important;
    }
  }
  thead th{
    background:#000 !important;
    color:#fff !important;
    border:1px solid #000 !important;
    padding:8px;
    font-weight:700;
    box-shadow: inset 0 0 0 1000px #000 !important;
  }
  .logo{
    background:#000 !important;
    color:#fff !important;
    box-shadow: inset 0 0 0 1000px #000 !important;
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="topbar">
<div class="phones">
  <div class="pair">
    <div class="num" dir="ltr">07755553586</div>
    <div class="lbl">:الإدارة</div>
  </div>
  <div class="pair">
    <div class="num" dir="ltr">07855553586</div>
    <div class="lbl"> :خدمة الزبائن</div>
  </div>
  <div class="muted" style="margin-top:6px">مـ ${nowStr}</div>
</div>
  <div class="centerLogo"><img src="${logoUrl}" alt="Logo" /></div>
  <div class="company">
    <div class="name-ar">شركة المنزل الحديث</div>
    <div class="title">فاتورة مبيعات</div>
  </div>
</div>

 <div class="kv">
  <h3>تفاصيل الزبون</h3>

  <div class="kv-grid">
    <div class="kvp"><div class="k">اسم الزبون</div><div class="v">${(customer?.CardName || "—").toString().replace(/</g, "&lt;")}</div></div>

    <div class="kvp"><div class="k">كود الزبون</div><div class="v" dir="ltr">${customer?.CardCode || "—"}</div></div>
    <div class="kvp"><div class="k">تاريخ المستند</div><div class="v">${doc?.DocDate || "—"}</div></div>
    <div class="kvp"><div class="k">رقم الهاتف</div><div class="v" dir="ltr">${customer?.Phone1 || "—"}</div></div>

    <div class="kvp"><div class="k">رقم الفاتورة</div><div class="v" dir="ltr">${doc?.InvoiceNo || "—"}</div></div>
    <div class="kvp"><div class="k">الوزارة</div><div class="v">${(customer?.GroupName || "—").toString().replace(/</g, "&lt;")}</div></div>
    <div class="kvp"><div class="k">الدائرة</div><div class="v">${(customer?.U_LV1 || "—").toString().replace(/</g, "&lt;")}</div></div>
    <div class="kvp"><div class="k">المديرية</div><div class="v">${(customer?.U_LV2 || "—").toString().replace(/</g, "&lt;")}</div></div>

    <div class="kvp"><div class="k">نوع الدفع</div><div class="v">${doc?.PayType || "—"}</div></div>
    <div class="kvp"><div class="k">معرّف المنصّة</div><div class="v">${(manRefLocal || "—").toString().replace(/</g, "&lt;")}</div></div>

    <div class="kvp"><div class="k">الجهة</div><div class="v">${(customer?.HKUName || "—").toString().replace(/</g, "&lt;")}</div></div>
    <div class="kvp"><div class="k">اسم موظف العلاقات</div><div class="v">${(customer?.U_HKUN || "—").toString().replace(/</g, "&lt;")}</div></div>
    <div class="kvp"><div class="k">رقم الدفتر</div><div class="v" dir="ltr">${bookNoLocal || "—"}</div></div>
    <div class="kvp"><div class="k">مدخل البيانات</div><div class="v">${(dataEntryUser || "—").toString().replace(/</g, "&lt;")}</div></div>
<div class="kvp"><div class="k">عدد الأقساط</div><div class="v">${instCountDisplay}</div></div>
  </div>

  ${doc?.Remarks ? `
    <div class="notes">
      <div class="notes-title">ملاحظات</div>
      <div>${String(doc.Remarks).replace(/</g, "&lt;").split('\\n').join('<br/>')}</div>
    </div>` : ''}
</div>


    <table>
    <thead>
  <tr>
    <th>#</th>
    <th>المندوب</th>
    <th>رمز الصنف</th>
    <th>اسم الصنف</th>
    <th>الكمية</th>
    <th> القطعة</th>
    <th>الإجمالي</th>
    <th>الصنف</th>
  </tr>
</thead>
      <tbody>
        ${rowsHTML || `<tr><td class="c" colspan="7" style="color:#777;padding:18px">لا توجد أصناف</td></tr>`}
      </tbody>
    </table>

    <div class="summary">
      <div class="summary-grid">
        <div class="summary-cell">
          <div class="label">المبلغ الكلي</div>
          <div class="value">${fmt(subTotal)}</div>
        </div>
        <div class="summary-cell">
          <div class="label">الخصم</div>
          <div class="value">${fmt(discount)}</div>
        </div>
        <div class="summary-cell">
          <div class="label">مبلغ المنصّة</div>
          <div class="value">${fmt(rounding)}</div>
        </div>
        <div class="summary-cell">
          <div class="label">الإجمالي</div>
          <div class="value">${fmt(grandTotalDoc)}</div>
        </div>
        <div class="summary-cell">
          <div class="label">مبلغ القسط</div>
          <div class="value">${fmt(installment)}</div>
        </div>
      </div>
    </div>

   

   <div class="footer">
     <div class="sig"><div class="who">توقيع المستلم</div><div class="line">الاسم / التوقيع</div></div>
  <div class="sig"><div class="who">توقيع المحاسب</div><div class="line">الاسم / التوقيع</div></div>
  <div class="sig"><div class="who">أمين المخزن</div><div class="line">الاسم / التوقيع</div></div>
</div>

<div class="footer">
     اني الموقع اعلاه استلمت البضاعة كاملة من دون كسر او ضرر
     واوافق على الاستقطاع من راتبي الشخصي من حسابات الدائرة انفا
</div>

  </div>
</body>
</html>`;
  }

  // يحوّل HTML إلى Blob URL
  function makeBlobUrlFromHTML(html) {
    const blob = new Blob([html], { type: "text/html" });
    return URL.createObjectURL(blob);
  }

  // تنظيف رابط المعاينة
  function closePrintModal() {
  try { if (printUrl) URL.revokeObjectURL(printUrl); } catch {}
  setPrintUrl("");
  setHasCreated(false);     // ⬅️ جديد
  setCanPrint(false);       // ⬅️ جديد
  setAutoPrintOnce(false);  // ⬅️ جديد
  setPrintOpen(false);
}

  // طباعة من داخل iframe
  function printInIframe() {
    try {
      const w = printIframeRef.current?.contentWindow;
      if (w) w.focus(), w.print();
    } catch (e) {
      notify("error", "تعذر تنفيذ الطباعة من المعاينة");
    }
  }

  // 🧩 تحويل المعاينة إلى صورة بعد تحميل iframe
useEffect(() => {
  const iframe = printIframeRef.current;
  if (!iframe || !lastCreatedDocEntry) return;

  const handleLoad = async () => {
    try {
      const iframeDoc = iframe.contentDocument;
      const sheet = iframeDoc.querySelector(".sheet");
      if (!sheet) {
        console.warn("⚠️ لم يتم العثور على عنصر .sheet داخل iframe");
        return;
      }

const canvas = await html2canvas(sheet, {
  scale: 2,
  useCORS: true,      // ✅ ضروري حتى يرسم الصور الخارجية
  allowTaint: true,   // ✅ يسمح بالرسم حتى بدون ترويسة CORS
});

      const imgData = canvas.toDataURL("image/jpeg", 0.9);

      const res = await fetch("/api/sale-order/save-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docEntry: lastCreatedDocEntry,
            invoiceNo, // ← رقم الفاتورة من Customer Ref. No.

          imageBase64: imgData,
        }),
      });

      if (res.ok) {
        console.log("✅ Saved image to server");
      } else {
        console.error("❌ Failed to save:", await res.text());
      }
    } catch (e) {
      console.error("❌ html2canvas failed:", e);
    }
  };

  iframe.addEventListener("load", handleLoad);
  return () => iframe.removeEventListener("load", handleLoad);
}, [printUrl, lastCreatedDocEntry]);


  useEffect(() => {
    return () => { try { if (printUrl) URL.revokeObjectURL(printUrl); } catch { } };
  }, [printUrl]);

  // يجمّع رسالة خطأ ودية من ردّ SL
  function getSLFriendlyError(raw) {
    try {
      const data = raw?.data ?? raw;
      const mainMsg =
        data?.error?.message?.value ??
        data?.error?.message ??
        data?.message ??
        data?.Message ??
        data?.msg ??
        "";
      const details =
        data?.error?.innererror?.errordetails ??
        data?.innererror?.errordetails ??
        data?.details ??
        [];
      const parts = [];
      if (mainMsg) parts.push(String(mainMsg));
      if (Array.isArray(details)) {
        for (const d of details) {
          const line =
            d?.message ??
            d?.ErrorMessage ??
            [d?.code, d?.propertyref || d?.target, d?.severity].filter(Boolean).join(" • ");
          if (line) parts.push(String(line));
        }
      }
      const joined = parts.filter(Boolean).join(" | ");
      const lower = joined.toLowerCase();
      const codeStr =
        String(data?.error?.code ?? data?.code ?? raw?.status ?? "") ||
        (joined.match(/\b\d{3,5}\b/)?.[0] ?? "");

      if (
        codeStr === "4013" ||
        /posting\s*period.*locked|period.*not\s*open|specify an alternative date/i.test(joined)
      ) {
        return "الفترة المحاسبية للشهر الحالي مغلقة في نظام SAP يرجى التواصل مع مدير الحسابات واعادة المحاولة.";
      }
      if (
        /exchange\s*rate|rate must be defined|no rate defined|is not fully defined in exchange rate table/i.test(joined)
      ) {
        const ccy = (joined.match(/\b[A-Z]{3}\b/) || [])[0] || "";
        return `لا يوجد سعر صرف${ccy ? ` لعملة ${ccy}` : ""}. في نظام SAP يرجى التواصل مع مدير الحسابات واعادة المحاولة.`;
      }
      if (joined) return `${codeStr ? codeStr + " - " : ""}${joined}`;
      return "تعذّر إكمال الطلب";
    } catch {
      return "تعذّر إكمال الطلب";
    }
  }

  // ---------- فاليديشن قبل الإنشاء ----------
  function validateBeforeCreate() {
    const errs = [];
    const fe = {
      customer: false,
      ministry: false,
      phone1: false,
      U_LV1: false,
      invoiceNo: false,
      installments: false,
      payType: false,
      U_HKU: false,
    };
    const ie = {};

    const customerName = (cardName || customerQuery || "").trim();
    if (!customerName) {
      errs.push("يرجى إدخال اسم الزبون.");
      fe.customer = true;
    }

    if (!(groupName || "").trim()) {
      errs.push("يرجى اختيار الوزارة.");
      fe.ministry = true;
    }

    const rawPhone = (phone1 || "").trim();
    const phoneDigits = rawPhone.replace(/\D/g, "");
    if (!rawPhone) { errs.push("يرجى إدخال رقم الهاتف."); fe.phone1 = true; }
    else if (!(phoneDigits.length === 10 || phoneDigits.length === 11)) {
      errs.push("رقم الهاتف يجب أن يكون 10 أو 11 رقمًا.");
      fe.phone1 = true;
    }

    if (!(invoiceNo || "").trim()) {
      errs.push("يرجى إدخال رقم الفاتورة.");
      fe.invoiceNo = true;
    }

  if (!(payType || "").trim()) {
    errs.push("يرجى اختيار نوع الدفع.");
    fe.payType = true;
  }

  if (!(U_HKU || "").trim()) {
     errs.push("يرجى اختيار الجهة.");
     fe.U_HKU = true;
        }

    const inst = getInstCount(installments, termsList);
if (!(inst > 0)) {
  errs.push("اختر شرط دفع يحتوي عدد أقساط صحيح.");
  fe.installments = true;
}

    const validLines = items.filter((it) => it.itemCode && Number(it.quantity) > 0);
    if (!validLines.length) {
      errs.push("أضف صنفًا واحدًا على الأقل قبل إنشاء أمر البيع.");
    }


    items.forEach((it, idx) => {
      if (!(it.itemCode && Number(it.quantity) > 0)) return;
      const rowNo = idx + 1;
            const missingSlp = (it.slpCode == null || String(it.slpCode) === "");
      if (missingSlp) {
        errs.push(`السطر ${rowNo}: اسم المندوب إلزامي.`);
       ie[it.id] = { ...(ie[it.id] || {}), slpName: true };
     }
      if (!(Number(it.price) > 0)) {
        errs.push(`السطر ${rowNo}: يرجى إدخال سعر الوحدة.`);
        ie[it.id] = { ...(ie[it.id] || {}), price: true };
      }
    });

    setFieldErrors(fe);
    setItemErrors(ie);

    return { ok: errs.length === 0, errors: errs };
  }

  const NO_SLP_CODE = -1;
  const NO_SLP_NAME = "-No Sales Employee / Buyer-";

  // يبني بصمة ثابتة من المدخلات الحالية كي نكشف التغييرات
  const draftSig = useMemo(() => {
    const compactItems = items
      .filter(it => it.itemCode && Number(it.quantity) > 0)
      .map(it => ({
        itemCode: it.itemCode,
        quantity: Number(it.quantity) || 0,
        price: Number(it.price) || 0,
        slpCode: (it.slpCode ?? null),
        slpName: (it.slpName || "")
      }));

    const sigObj = {
      cardCode,
      cardName,
      customerQuery,
      docDate,
      payType,
      discountAmt: Number(discountAmt) || 0,
      platformAmt: Number(platformAmt) || 0,
    Installments: Number(installments) || "",     // يبقى GroupNum لإرسالـه للـSAP
      InstallmentsCount: instCount, 
      groupName,
      U_LV1,
      U_LV2,
      U_HKU,
      U_HKUN,
      remarks: (remarks || "").trim(),
      lines: compactItems
    };
    return JSON.stringify(sigObj);
  }, [
    cardCode, cardName, customerQuery, docDate, payType,
    discountAmt, platformAmt, invoiceNo, installments,
    groupName, U_LV1, U_LV2, U_HKU, U_HKUN, remarks, items
  ]);

  const canSubmit = lastSubmittedSigRef.current !== draftSig;

  // ---------- NEW: snapshot من الحالة الحالية (للمعاينة و للتحديث بعد الإنشاء) ----------
  function buildSnapshotFromState(createdData = null) {
  const totalBefore = items.reduce((s, it) => s + (Number(it.quantity) || 0) * (Number(it.price) || 0), 0);

  const sys = bpSAP || {};
  const pick = (v) => (v ?? "").toString().trim();
  const asCode = (v) => (v === 0 || v) ? String(v) : "";

  // ✅ احسبها هنا بنطاق الدالة
  const instCountForSnap = getInstCount(installments, termsList);

  const resolveHKUName = (code) => {
    const h = hkuList.find(x => String(x.Code) === String(code));
    return h?.Name || "";
  };
const payTypeCodeEff  = (pick(payType) || pick(sys.U_PayType)); // مثال: "02"
const payTypeLabelEff = PAYTYPE_CODE_TO_LABEL[payTypeCodeEff] || payTypeCodeEff;

const effective = {
  // نحتفظ بالاثنين: كود للاستخدام الداخلي + اسم للطباعة
  PayTypeCode: payTypeCodeEff,
  PayTypeLabel: payTypeLabelEff,
    CardName: pick(cardName) || pick(customerQuery) || pick(sys.CardName),
    Phone1: pick(phone1) || pick(sys.Phone1),
    GroupName: pick(groupName) || pick(sys.GroupName),
    U_LV1: pick(U_LV1) || pick(sys.U_LV1),
    U_LV2: pick(U_LV2) || pick(sys.U_LV2),
    U_HKU: asCode(U_HKU) || asCode(sys.U_HKU),
    HKUName: pick(HKUName) || pick(sys.HKU_Name) || resolveHKUName(asCode(U_HKU) || asCode(sys.U_HKU)),
    U_HKUN: pick(U_HKUN) || pick(sys.U_HKUN),
  };

  const headerMap = getUserMap(dataEntryName);
  const headerSlpCode = headerMap?.code;
  const headerSlpName = headerMap?.name || "";

  const payloadLines = items
    .filter((it) => it.itemCode && Number(it.quantity) > 0)
    .map((it) => {
      const hasChosenSlp = it.slpCode != null && String(it.slpCode).trim() !== "";
      const lineSlpCode = hasChosenSlp
        ? Number(it.slpCode)
        : (Number.isFinite(Number(headerSlpCode)) ? Number(headerSlpCode) : undefined);

      return {
        ItemCode: it.itemCode,
        Quantity: Number(it.quantity) || 0,
        UnitPrice: Number(it.price) || 0,
        WarehouseCode: warehouseCode,
        ...(lineSlpCode != null ? { SalesPersonCode: lineSlpCode } : {}),
        SalesPersonName: hasChosenSlp ? (it.slpName?.trim() || "") : (headerSlpName || NO_SLP_NAME),
        Description: it.description || "",
        OnHand: Number(it.onHand) || 0,
        Category: it.category || ""
      };
    });

  return {
    doc: {
      DocEntry: createdData?.DocEntry ?? null,
      DocNum: createdData?.DocNum ?? null,
      DocDate: docDate,
      Discount: Number(discountAmt) || 0,
      PlatformAmt: Number(platformAmt) || 0,
PayType: effective.PayTypeLabel,   // يظهر "منصة" في الطباعة
  PayTypeCode: effective.PayTypeCode, // احتفاظ اختياري بالكود في السناپشوت    
   InvoiceNo: invoiceNo?.trim() || "",
      Remarks: remarks?.slice(0, 1000) || "",
      GrandTotal: Math.max(totalBefore - Math.min(Number(discountAmt) || 0, totalBefore), 0) + (Number(platformAmt) || 0),
      Installments: Number(installments) || "",
      InstallmentsCount: instCountForSnap,   // ✅ صار معرّف
      BookNo: (bookNo || "").trim(),
      DataEntryName: (dataEntryName || "").trim(),
      ManRef: (platformRef || "").trim(),
    },
    customer: {
      CardCode: cardCode,
      CardName: effective.CardName,
      Phone1: effective.Phone1,
      GroupName: effective.GroupName,
      U_LV1: effective.U_LV1,
      U_LV2: effective.U_LV2,
      U_HKU: effective.U_HKU,
      HKUName: effective.HKUName,
      U_HKUN: effective.U_HKUN,
    },
    lines: payloadLines,
    meta: { printedAt: new Date().toISOString() }
  };
}
  // ---------- NEW: فتح المعاينة (بدون إنشاء) ----------
  async function openPreview() {
    const v = validateBeforeCreate();
    if (!v.ok) {
      notify("error", "يرجى ملئ جميع الحقول", v.errors.map((e) => `• ${e}`).join("\n"));
      return;
    }
    try {
      const snapshot = buildSnapshotFromState(null);
      const html = buildPrintHTML(snapshot);
      const url = makeBlobUrlFromHTML(html);
setPrintUrl(url);
setHasCreated(false);     // ⬅️ جديد
setCanPrint(false);       // ⬅️ جديد
setAutoPrintOnce(false);  // ⬅️ جديد
setPrintOpen(true);
    } catch (e) {
      notify("error", "تعذر فتح المعاينة", e?.message || "غير معروف");
    }
  }

  // ---------- إنشاء أمر البيع ----------
  const createSO = async () => {
    if (!canSubmit) { notify("warning","لا توجد تغييرات"); return false; }
  if (creatingSO) return false;

  setCreatingSO(true);
    try {
      const headerMap = getUserMap(dataEntryName);
      const headerSlpCode = Number(headerMap?.code);
      const headerSlpName = headerMap?.name || "";
      

      const payload = {
        header: {
          CardCode: cardCode,
          DocDate: docDate,
          U_PayType: payType || undefined,
          Discount: Number(discountAmt) || 0,
          Rounding: Number(platformAmt) || 0,
          NumAtCard: (invoiceNo?.trim() || "").slice(0, 99),
          PaymentGroupCode: (Number.isFinite(Number(installments)) && Number(installments) > 0)
            ? Number(installments)
            : undefined,
          ...(Number.isFinite(Number(headerSlpCode)) ? { SalesPersonCode: Number(headerSlpCode) } : {}),
          U_ManRef: (platformRef || "").trim() || undefined,
          U_LV1: U_LV1 || undefined,
          U_LV2: U_LV2 || undefined,
          U_HKU: (U_HKU ?? "") || undefined,
          U_HKUN: U_HKUN || undefined,
          HKU_Name: HKUName || undefined,
          UpdateBP: true,
          UpdateBPInstallments: true

        },
        lines: items
          .filter(it => it.itemCode && Number(it.quantity) > 0)
          .map(it => {
            const lineSlp = it.slpCode != null && String(it.slpCode) !== "" ? Number(it.slpCode) : (Number.isFinite(headerSlpCode) ? headerSlpCode : undefined);
            return {
              ItemCode: it.itemCode,
              Quantity: Number(it.quantity) || 0,
              UnitPrice: Number(it.price) || 0,
              WarehouseCode: warehouseCode, // 👈 ensure WHS is sent
              ...(lineSlp != null ? { SalesPersonCode: lineSlp } : {}),
              SalesPersonName: (it.slpCode != null && String(it.slpCode) !== "") ? (it.slpName?.trim() || "") : (headerSlpName || NO_SLP_NAME),
              Description: it.description || "",
              OnHand: Number(it.onHand) || 0,
            };
          }),
      };
      console.log("[payload.header]", payload.header); // افتحها وتأكد يحتوي SalesPersonCode


      const res = await fetch("/api/sale-order/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();

       if (!(res.ok && data.ok)) {
      const errText = getSLFriendlyError(data);
      notify("error", "فشل إنشاء أمر البيع", errText);
      return false;
    }

      // SUCCESS: تحديث المعاينة بالـ DocEntry/DocNum (والإبقاء على Portrait)
 const createdData = { DocEntry: data.DocEntry, DocNum: data.DocNum ?? null };
const snapshot = buildSnapshotFromState(createdData);
const html = buildPrintHTML(snapshot);
const url = makeBlobUrlFromHTML(html);
setPrintUrl((old) => { try { if (old) URL.revokeObjectURL(old); } catch {} return url; });
setHasCreated(true);
setCanPrint(false);
setAutoPrintOnce(true);
setLastCreatedDocEntry(data.DocEntry);




      // قفل التكرار على نفس البيانات
      lastSubmittedSigRef.current = draftSig; // اقفل التكرار
    notify("success", "تم إنشاء أمر البيع", `DocEntry: ${data.DocEntry}`);
    return true;
  } catch (e) {
    notify("error", "حدث خطأ", e?.message || "غير معروف");
    return false;
  } finally {
    setCreatingSO(false);
  }
};
 


  // تقييد إدخال الهاتف
  const onPhoneChange = (e) => {
    let v = e.target.value;
    v = v.replace(/[^\d+]/g, "");
    v = v.replace(/(?!^)\+/g, "");
    setPhone1(v);
    setFieldErrors((p) => ({ ...p, phone1: false }));
  };

  // NEW: زر واحد — يطبع ثم ينشئ
  async function printAndCreate() {
    // الطباعة أولاً
    printInIframe();
    // ثم الإنشاء
    await createSO();
  }

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-br from-indigo-100 via-white to-blue-200" dir="rtl">
      <main className="flex flex-1 items-center justify-center">
        <motion.div initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, type: "spring", stiffness: 100 }}
          className="bg-white/50 backdrop-blur-2xl border border-white/40 rounded-3xl shadow-xl p-8 sm:p-12 w-full max-w-5xl">

          {/* العنوان + الأزرار */}
          <div className="flex justify-between items-center mb-8">
            <h2 className="text-3xl font-extrabold text-gray-800">إنشاء أمر بيع</h2>
            <div className="flex gap-3">
              <button
                onClick={() => readCustomerFromSystem(cardCode || pendingBP?.CardCode)}
                disabled={readingBP}
                className={cls(
                  "px-4 py-2 rounded-lg font-semibold shadow text-white",
                  readingBP ? "bg-emerald-500 opacity-70 cursor-not-allowed" : "bg-emerald-600 hover:bg-emerald-700"
                )}
              >
                {readingBP ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="w-4 h-4 inline-block rounded-full border-2 border-white/70 border-t-transparent animate-spin" />
                    <span>جاري القراءة…</span>
                  </span>
                ) : (
                  "قراءة معلومات الزبون"
                )}
              </button>
              {bpSAP && (
                <button
                  onClick={openEditCustomer}
                  className="px-4 py-2 rounded-lg font-semibold shadow text-white bg-violet-600 hover:bg-violet-700"
                  title="تعديل بطاقة الزبون من مصدرها"
                >
                  تعديل بطاقة الزبون
                </button>
              )}

              <button onClick={() => router.back()} className="px-6 py-3 bg-indigo-600 text-white rounded-lg font-semibold shadow hover:bg-indigo-700">
                رجوع
              </button>
            </div>
          </div>

          {/* الهيدر */}
          <motion.section variants={container} initial="hidden" animate="show" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            {/* كود الزبون */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">كود الزبون</label>
              <input
                className="w-full rounded-md px-2 py-1.5 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105 border
                           border-gray-300"
                placeholder="CUS00000001" value={cardCode}
  readOnly
              />
            </motion.div>

            {/* اسم الزبون + اقتراح (إلزامي) */}
            <motion.div variants={itemAnim} className="relative">
              <label className="block text-xs font-medium text-gray-600 mb-1">اسم الزبون</label>
              <input
                ref={customerInputRef}
                className={cls(
                  "w-full border rounded-md px-2 py-1.5 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105",
                  fieldErrors.customer ? "border-rose-500 ring-rose-300 ring-2" : "border-gray-300"
                )}
                placeholder="أدخل 3 أحرف للبحث"
                value={customerQuery}
                onChange={(e) => { const v = e.target.value; setCustomerQuery(v); if ((v?.length || 0) >= 3) setShowCustOpts(true); setFieldErrors((p) => ({ ...p, customer: false })); }}
                onFocus={() => { if ((customerQuery?.length || 0) >= 3) setShowCustOpts(true); }}
                onBlur={() => { setTimeout(() => setShowCustOpts(false), 150); }}
                onKeyDown={handleCustomerKeyDown}
              />
              {showCustOpts && (
<div
  className="absolute top-full left-0 right-0 z-50 mt-1 bg-white border border-indigo-200 rounded-md shadow-xl max-h-64 overflow-auto"
  data-popover="cust-suggest"
>                 {isCustLoading && <div className="px-3 py-2 text-sm text-gray-600">جارٍ البحث…</div>}
                  {!isCustLoading && custError && <div className="px-3 py-2 text-sm text-red-600">خطأ: {custError}</div>}
                  {!isCustLoading && !custError && customerQuery.length >= 3 && (!customerOpts || customerOpts.length === 0) && (
                    <div className="px-3 py-2 text-sm text-gray-700 space-y-2">
                      <div>لا توجد نتائج مطابقة</div>
                      <button
                        type="button"
                        onMouseDown={(e) => { e.preventDefault(); openNewCustomerTab(); }}
                        className="px-3 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        + إضافة زبون جديد
                      </button>
                    </div>
                  )}
                  {!isCustLoading && !custError && Array.isArray(customerOpts) && customerOpts.length > 0 && customerOpts.map((bp) => (
                    <div
                      key={bp.CardCode}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        skipCustSearchRef.current = true;
                        setPendingBP(bp);
                        setShowCustOpts(false);
                        setCustomerQuery(bp.CardName || "");
                        setCardCode(bp.CardCode || "");
                        setFieldErrors((p) => ({ ...p, customer: false }));
                        setCustomerOpts([]);
                        requestAnimationFrame(() => customerInputRef.current?.focus());
                      }}
                      className="px-3 py-2 hover:bg-indigo-50 cursor-pointer text-sm"
                    >
                      <div className="font-semibold">{bp.CardName}</div>
                    </div>
                  ))}
                </div>
              )}
              {pendingBP && !bpSAP && (
                <div className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-1">
                  تم اختيار: <b>{pendingBP.CardName}</b> — اضغط <b>قراءة معلومات الزبون</b> لجلب التفاصيل من السستم.
                </div>
              )}
              {bpSAP && (
                <div className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1 mt-1">
                  تمت القراءة من السستم: <b>{bpSAP.CardName}</b>
                </div>
              )}

            </motion.div>

            {/* تاريخ */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">تاريخ المستند</label>
              <input type="date" className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105"
                value={docDate} onChange={(e) => setDocDate(e.target.value)} />
            </motion.div>

            {/* هاتف (إلزامي) */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">رقم الهاتف</label>
              <input
  type="tel"
  className="w-full rounded-md px-2 py-1.5 text-sm bg-gray-100 border border-gray-300 cursor-not-allowed"
  value={phone1}
  readOnly
/>

            </motion.div>

            {/* نوع الدفع */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">نوع الدفع</label>
             <select
  className={cls(
    "w-full border rounded-md px-2 py-1.5 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105",
    fieldErrors.payType ? "border-rose-500 ring-rose-300 ring-2" : "border-gray-300"
  )}
  value={payType}                  // الآن payType يحمل "01"/"02"/"03"
  onChange={(e) => setPayType(e.target.value)}
>
  <option value="">—</option>
  <option value="01">الكتروني</option>
  <option value="02">منصة</option>
  <option value="03">يدوي</option>
</select>

            </motion.div>

            {/* رقم الفاتورة (إلزامي) */}
           <motion.div variants={itemAnim}>
  <label className="block text-xs font-medium text-gray-600 mb-1">رقم الفاتورة</label>
  <div className="relative">
    <input
      className={cls(
        "w-full rounded-md px-2 py-1.5 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105",
        fieldErrors.invoiceNo ? "border-rose-500 ring-rose-300 ring-2" : "border border-gray-300"
      )}
      placeholder={isLoadingInvoiceRef ? "جاري جلب الرقم…" : "اكتب رقم الفاتورة"}
      value={invoiceNo}
      onChange={(e) => {
        userEditedInvoiceRef.current = true;  // المستخدم تدخّل يدويًا
        setInvoiceNo(e.target.value);
        setFieldErrors((p) => ({ ...p, invoiceNo: false }));
      }}
    />
    {isLoadingInvoiceRef && (
      <span className="absolute inset-y-0 left-2 my-auto w-4 h-4 border-2 border-gray-300 border-t-transparent rounded-full animate-spin" />
    )}
  </div>
</motion.div>



            {/* الوزارة */}
            <motion.div variants={itemAnim} className="relative">
              <label className="block text-xs font-medium text-gray-600 mb-1">الوزارة</label>
             <input
  className="w-full rounded-md px-2 py-1.5 text-sm bg-gray-100 border border-gray-300 cursor-not-allowed"
  value={groupName || ""}  // مجرد عرض
  readOnly
/>
              {!isSAPCustomer && showMinistryOpts && (
                <div className="absolute top-full left-0 right-0 z-50 mt-1 bg-white border border-indigo-200 rounded-md shadow-xl max-h-64 overflow-auto">
                  {(ministryOpts || []).length === 0 && (
                    <div className="px-3 py-2 text-sm text-gray-500">لا توجد نتائج</div>
                  )}
                  {(ministryOpts || []).map(m => (
                    <div
                      key={String(m.Code)}
                      onMouseDown={() => {
                        setSelectedMinistryCode(String(m.Code));
                        setGroupName(m.Name || "");
                        setMinistryQuery(m.Name || "");
                        setShowMinistryOpts(false);
                      }}
                      className="px-3 py-2 hover:bg-indigo-50 cursor-pointer text-sm"
                    >
                      {m.Name}
                    </div>
                  ))}
                </div>
              )}
              {groupName ? <div className="text-[11px] text-gray-500 mt-1">الوزارة: {groupName}</div> : null}
            </motion.div>

            {/* الدائرة */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">الدائرة</label>
             <select
  className="w-full rounded-md px-2 py-1.5 text-sm bg-gray-100 border border-gray-300 cursor-not-allowed"
  value={U_LV1}
  disabled
>
  <option value="">{U_LV1 ? U_LV1 : "—"}</option>
  {departments.map((d) => <option key={d} value={d}>{d}</option>)}
</select>
            </motion.div>

            {/* المديرية */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">المديرية</label>
              <input className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm bg-white/70"
                value={U_LV2} onChange={(e) => setU_LV2(e.target.value)} />
            </motion.div>

            {/* الجهة (HKU) */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">الجهة</label>
              <select
 className={cls(
   "w-full border rounded-md px-2 py-1.5 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105",
   fieldErrors.U_HKU ? "border-rose-500 ring-rose-300 ring-2" : "border-gray-300"
 )}
value={String(U_HKU || "")}
                onChange={(e) => {
                  const code = e.target.value;
                  setSelectedHKU(code);
                  setU_HKU(code);
                  const h = hkuList.find(x => String(x.Code) === String(code));
                  setHKUName(h?.Name || "");
                }}
              >
                <option value="">— اختر الجهة —</option>
                {hkuList.map(h => (
                  <option key={String(h.Code)} value={String(h.Code)}>
                    {h.Name}
                  </option>
                ))}
              </select>
            </motion.div>

            {/* موظف العلاقات */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">اسم موظف العلاقات</label>
              <input className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm bg-white/70"
                value={U_HKUN} onChange={(e) => setU_HKUN(e.target.value)} />
            </motion.div>

            {/* خصم + منصة */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">الخصم (مبلغ)</label>
              <input inputMode="numeric" className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105"
                value={discountAmt ? discountAmt.toLocaleString("en-US") : ""} placeholder="0"
                onChange={(e) => setDiscountAmt(parseMoney(e.target.value))} />
            </motion.div>
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">المنصّة (مبلغ)</label>
              <input inputMode="numeric" className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105"
                value={platformAmt ? platformAmt.toLocaleString("en-US") : ""} placeholder="0"
                onChange={(e) => setPlatformAmt(parseMoney(e.target.value))} />
            </motion.div>

            {/* أقساط (إلزامي) */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">عدد الأقساط</label>
              <select
                className={cls(
                  "w-full rounded-md px-2 py-1.5 text-sm bg-white/70",
                  fieldErrors.installments ? "border-rose-500 ring-rose-300 ring-2" : "border border-gray-300"
                )}
                value={String(installments || "")}
                onChange={(e) => { setInstallments(e.target.value); setFieldErrors(p => ({ ...p, installments: false })); }}
              >
                <option value="">— اختر شرط الدفع —</option>

                {termsList.map(t => (
                  <option key={t.GroupNum} value={String(t.GroupNum)}>
                    {t.PymntGroup || t.GroupNum}
                    {t.InstalNo ? ` — (${t.InstalNo} قسط)` : ""}
                  </option>
                ))}


              </select>


            </motion.div>
            {/* رقم الدفتر (PDF فقط) */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">رقم الدفتر </label>
              <input
                className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105"
                placeholder="مثال: 2025/دفتر/001"
                value={bookNo}
                onChange={(e) => setBookNo(e.target.value)}
              />
            </motion.div>

            {/* مدخل البيانات (يُقرأ من الجلسة) */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">مدخل البيانات</label>
              <input
                className="w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm bg-gray-100"
                value={dataEntryName || ""}
                onChange={(e) => setDataEntryName(e.target.value)}
                readOnly
              />
            </motion.div>

            {/* معرّف المنصّة (U_ManRef) */}
            <motion.div variants={itemAnim}>
              <label className="block text-xs font-medium text-gray-600 mb-1">معرّف المنصّة</label>
              <input
  className={cls(
  "w-full border border-gray-300 rounded-md px-2 py-1.5 text-sm",
  payType !== "02" ? "bg-gray-100 cursor-not-allowed" : "bg-white/70 focus:ring-2 focus:ring-indigo-400 focus:scale-105"
)}
  placeholder="اكتب معرف المنصة..."
  value={platformRef}
  onChange={(e) => setPlatformRef(e.target.value)}
disabled={payType !== "02"}
/>

            </motion.div>

          </motion.section>

          {/* جدول الأصناف */}
          <section className="mb-8">
            <h3 className="text-lg font-semibold text-gray-700 mb-3">تفاصيل الأصناف</h3>
            <div className="relative overflow-x-visible rounded-lg border border-gray-300 bg-white/70">
              <table className="w-full text-sm text-gray-700 table-fixed">
                <thead className="bg-indigo-100">
                  <tr>
                    <th className="p-2 border w-32">رمز الصنف</th>
                    <th className="p-2 border">الوصف</th>
                    <th className="p-2 border w-36">المندوب</th>
                    <th className="p-2 border w-20">الكمية</th>
                    <th className="p-2 border w-32">سعر الوحدة</th>
                    <th className="p-2 border w-24">المتوفر</th>
                    <th className="p-2 border w-32">الإجمالي</th>
                    <th className="p-2 border w-20">إجراء</th>
                  </tr>
                </thead>
                <tbody>
                  <AnimatePresence>
                    {items.map((it, i) => (
                      <motion.tr key={it.id} initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }} transition={{ duration: 0.3 }}>
                        {/* itemCode */}
                        <td className="p-2 border relative overflow-visible">
                          <input
                            ref={(el) => (inputsRef.current[i * FIELDS_PER_ROW + 0] = el)}
                            className="w-full p-1 border rounded focus:scale-105 transition-transform duration-200 focus:ring-1 focus:ring-purple-300 outline-none border-gray-300"
                            value={it.itemCode}
                            onChange={(e) => onItemQueryChange(i, e.target.value, "itemCode")}
                            onFocus={() => setShowItemOpts((p) => ({ ...p, [it.id]: (it.itemCode?.length || 0) >= 3 }))}
                            onKeyDown={(e) => handleKeyDown(e, i, 0)}
                          />
                        </td>

                        {/* description */}
                        <td className="p-2 border relative overflow-visible">
                          <input
                            ref={(el) => (inputsRef.current[i * FIELDS_PER_ROW + 1] = el)}
                            className="w-full p-1 border rounded focus:scale-105 transition-transform duration-200 focus:ring-1 focus:ring-purple-300 outline-none border-gray-300"
                            value={it.description}
                            onChange={(e) => onItemQueryChange(i, e.target.value, "description")}
                            onFocus={() => setShowItemOpts((p) => ({ ...p, [it.id]: (it.description?.length || 0) >= 3 }))}
                            onKeyDown={(e) => handleKeyDown(e, i, 1)}
                          />
                          {showItemOpts[it.id] && (
<div
  className="absolute top-full left-0 z-50 mt-1 w-[24rem] bg-white border border-indigo-200 rounded-md shadow-xl max-h-72 overflow-auto"
  data-popover="item-suggest"
>                            {isItemLoading[it.id] && (
                                <div className="px-3 py-2 text-sm text-gray-600">جارٍ البحث…</div>
                              )}
                              {!isItemLoading[it.id] && itemSearchError[it.id] && (
                                <div className="px-3 py-2 text-sm text-red-600">خطأ: {itemSearchError[it.id]}</div>
                              )}
                              {!isItemLoading[it.id] && !itemSearchError[it.id] &&
                                ((itemOpts[it.id]?.length || 0) === 0) && ((it.description?.length || 0) >= 3) && (
                                  <div className="px-3 py-2 text-sm text-gray-500">لا توجد نتائج مطابقة</div>
                                )}
                              {!isItemLoading[it.id] && !itemSearchError[it.id] &&
                                (itemOpts[it.id]?.length || 0) > 0 &&
                                itemOpts[it.id].map((row) => (
                                  <div
                                    key={row.ItemCode}
                                    onMouseDown={() => pickItem(i, row)}
                                    className="px-3 py-2 hover:bg-indigo-50 cursor-pointer text-sm"
                                  >
                                    <div className="font-semibold">{row.ItemName} — {row.ItemCode}</div>
                                    <div className="text-gray-600 text-xs">المتوفر: {row.OnHand}</div>
                                  </div>
                                ))
                              }
                            </div>
                          )}
                        </td>

                        {/* مندوب */}
                        <td className="p-2 border relative overflow-hidden">
                          {/* كان overflow-visible */}
                          {/* Tooltip بالاسم الكامل عبر title */}
                         <select
  className={cls(
   "w-full select-truncate border rounded p-1 outline-none",
     itemErrors[it.id]?.slpName ? "border-rose-500 ring-1 ring-rose-300" : "border-gray-300 focus:ring-1 focus:ring-purple-300"
   )}
                            title={it.slpName || ""}
                            value={it.slpCode != null ? String(it.slpCode) : ""}
                            onFocus={loadAllSales}
                            onChange={(e) => {
                              const codeStr = e.target.value;
                              const codeNum = codeStr ? Number(codeStr) : null;
                              const row = salesList.find(s => String(s.SlpCode) === codeStr);
                              updateItem(i, "slpCode", codeNum);
                              updateItem(i, "slpName", row?.SlpName || "");
                              markItemError(it.id, "slpName", false);
                            }}
                          >
                            <option value="">{salesLoading ? "— تحميل… —" : "— اختر —"}</option>
                            {salesList.map(s => (
                              <option
                                key={String(s.SlpCode)}
                                value={String(s.SlpCode)}
                                title={s.SlpName}   // Tooltip لكل خيار
                              >
                                {s.SlpName}
                              </option>
                            ))}
                          </select>
                        </td>



                        {/* quantity */}
                        <td className="p-2 border">
                          <input
                            ref={(el) => (inputsRef.current[i * FIELDS_PER_ROW + 3] = el)}
                            type="number"
                            inputMode="numeric"
                            min={1}
                            step={1}
                            className="w-full p-1 border rounded focus:scale-105 transition-transform duration-200 outline-none border-gray-300 focus:ring-1 focus:ring-purple-300"
                            value={it.quantity ?? 1}
                            onChange={(e) => {
                              const num = Math.max(1, parseInt(e.target.value || "0", 10) || 0);
                              updateItem(i, "quantity", num);
                            }}
                            onKeyDown={(e) => handleKeyDown(e, i, 3)}
                          />
                        </td>

                        {/* price */}
                        <td className="p-2 border">
                          <input
                            ref={(el) => (inputsRef.current[i * FIELDS_PER_ROW + 4] = el)}
                            type="text"
                            className={cls(
                              "w-full p-1 border rounded focus:scale-105 transition-transform duration-200 outline-none",
                              itemErrors[it.id]?.price ? "border-rose-500 ring-rose-300" : "border-gray-300 focus:ring-purple-300"
                            )}
                            value={it.price ? it.price.toLocaleString("en-US") : ""}
                            onChange={(e) => {
                              const raw = e.target.value.replace(/,/g, "");
                              const num = Number(raw);
                              updateItem(i, "price", isNaN(num) ? 0 : num);
                              markItemError(it.id, "price", false);
                            }}
                            onKeyDown={(e) => handleKeyDown(e, i, 4)}
                          />
                          <input type="number" value={it.price} hidden readOnly />
                        </td>

                        <td className="p-2 border text-center">{nf.format(it.onHand || 0)}</td>
                        <td className="p-2 border text-right">{nf.format((Number(it.quantity) || 0) * (Number(it.price) || 0))} د.ع</td>
                        <td className="p-2 border text-center">
                          <button type="button" onClick={() => removeItem(it.id)} className="text-red-500 font-semibold">حذف</button>
                        </td>
                      </motion.tr>
                    ))}
                  </AnimatePresence>
                </tbody>
              </table>
            </div>

            <button type="button" onClick={addItem} className="mt-3 text-indigo-600 font-semibold">+ إضافة</button>
          </section>

          {/* الفوتر */}
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">ملاحظات</label>
              <textarea
                rows={3}
                maxLength={1000}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                className="w-full border border-gray-300 rounded-lg p-2 bg-white/70 focus:ring-2 focus:ring-indigo-400"
                placeholder="اكتب ملاحظاتك هنا..."
              />
              <div className="text-[11px] text-gray-500 mt-1">{remarks.length}/1000</div>
            </div>
            <div className="bg-white/70 rounded-xl border border-gray-300 p-4 space-y-2 text-sm" dir="rtl">
              <div className="flex justify-between"><span>المجموع قبل الخصم:</span><span className="font-semibold">{nf.format(total)} د.ع</span></div>
              <div className="flex justify-between"><span>الخصم:</span><span className="font-semibold">{nf.format(Math.min(discountAmt, total))} د.ع</span></div>
              <div className="flex justify-between"><span>المجموع بعد الخصم:</span><span className="font-semibold">{nf.format(afterDiscount)} د.ع</span></div>
              <div className="flex justify-between"><span>المنصة:</span><span className="font-semibold">{nf.format(taxAmount)} د.ع</span></div>
              <div className="flex justify-between text-lg font-bold border-t pt-2"><span>الإجمالي:</span><span>{nf.format(grandTotal)} د.ع</span></div>
              <div className="flex justify-between"><span>مبلغ القسط:</span><span className="font-semibold">{nf.format(liveInstallment)} د.ع</span></div>
            </div>
          </section>

          {/* الأزرار */}
          <div className="mt-8 flex justify-end gap-4">
            {/* فتح المعاينة أولاً */}
            <button
              onClick={openPreview}
              className="px-6 py-3 rounded-lg font-semibold shadow text-white bg-indigo-600 hover:bg-indigo-700"
            >
              معاينة
            </button>

            <button type="button" className="px-6 py-3 bg-gray-200 text-gray-700 rounded-lg font-semibold hover:bg-gray-300">
              إلغاء
            </button>

            {!canSubmit && (
              <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                لا يمكنك إنشاء أمر البيع بنفس البيانات. قم بتعديل أي حقل أولاً قبل “إنشاء أمر البيع”.
              </div>
            )}
          </div>
        </motion.div>
      </main>

      {/* -------- Modal المعاينة -------- */}
      {printOpen && (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={closePrintModal} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-[95vw] h-[90vh] max-w-6xl border border-gray-200 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b bg-gray-50">
              <div className="font-bold text-gray-700">معاينة أمر البيع</div>
              <div className="flex gap-2">
                {/* زر واحد: طباعة + إنشاء */}
              {hasCreated && (
  <button onClick={printInIframe} className="px-3 py-1.5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700">
    طباعة
  </button>
)}
                <button
  onClick={createThenPreview}
  disabled={creatingSO || !canSubmit}
  className={cls(
    "px-6 py-3 rounded-lg font-semibold shadow text-white",
    (creatingSO || !canSubmit) ? "bg-indigo-500 opacity-70 cursor-not-allowed" : "bg-indigo-600 hover:bg-indigo-700"
  )}
>
  {creatingSO ? "جاري الإنشاء…" : "إنشاء أمر البيع"}
</button>


                <button onClick={closePrintModal} className="px-3 py-1.5 rounded-md bg-gray-200 text-gray-700 hover:bg-gray-300">
                  إغلاق
                </button>
              </div>
            </div>
            <iframe
  key={printUrl || "empty"}
  ref={printIframeRef}
  src={printUrl}
  onLoad={() => {
    setCanPrint(true);
    if (autoPrintOnce) {
      setTimeout(() => { printInIframe(); setAutoPrintOnce(false); }, 60);
    }
  }}
  className="w-full h-[calc(90vh-52px)] bg-white"
  title="Sale Order Print Preview"
/>

          </div>
        </div>
      )}

      {/* Toasts */}
      <ToastStack toasts={toasts} onClose={closeToast} />
    </div>
  );
}
