// lib/b1sl.js
import axios from "axios";
import http from "http";
import https from "https";

// —— إعدادات عامة ——
const SESSION_TTL_MS = 25 * 60 * 1000; // صلاحية افتراضية للجلسة ~25 دقيقة
const httpAgent  = new http.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 64 });
const httpsAgent = new https.Agent({ keepAlive: true, keepAliveMsecs: 30000, maxSockets: 64, rejectUnauthorized: false });

// —— متغيرات داخلية لإعادة الاستخدام ——
let cachedClient = null;
let lastLoginAt  = 0;
let loginPromise = null;
let cachedBase   = null;

// تطبيع عنوان Service Layer والتأكد من /b1s/v2
function normalizeBaseURL(u) {
  if (!u) throw new Error("B1_SL_BASE_URL missing");
  let base = String(u).trim().replace(/\/+$/, ""); // شيل / الزائدة
  if (!/\/b1s\/v2$/i.test(base)) base += "/b1s/v2";
  return base;
}

// تنفيذ Login فعلي وبناء عميل axios مع الكوكي
async function doLogin() {
  const rawBase = process.env.B1_SL_BASE_URL;
  const baseURL = normalizeBaseURL(rawBase);
  const isHttps = baseURL.startsWith("https://");

  const loginData = {
    CompanyDB: process.env.B1_SL_COMPANY,
    UserName:  process.env.B1_SL_USER,
    Password:  process.env.B1_SL_PASS,
  };

  const res = await axios.post(`${baseURL}/Login`, loginData, {
    httpAgent,
    httpsAgent,
    headers: { "Content-Type": "application/json", "Accept": "application/json", "Connection": "keep-alive" },
    validateStatus: () => true,
    timeout: 12000,
  });

  if (res.status !== 200 || !res.data?.SessionId) {
    const msg = typeof res.data === "object" ? JSON.stringify(res.data) : String(res.data);
    throw new Error(`SL login failed (status ${res.status}): ${msg}`);
  }

  const setCookie = res.headers["set-cookie"] || [];
  const cookieHeader = setCookie.map((c) => c.split(";")[0]).join("; ");

  const client = axios.create({
    baseURL,
    httpAgent,
    httpsAgent,
    headers: {
      "Content-Type": "application/json",
      "Accept": "application/json",
      "Connection": "keep-alive",
      Cookie: cookieHeader, // B1SESSION + ROUTEID
    },
    validateStatus: () => true,
    timeout: 15000,
  });

  // Interceptor: لو انتهت الجلسة، جرّب تسجيل الدخول مرة واحدة ثم أعد الطلب
  client.interceptors.response.use(
    (r) => r,
    async (error) => {
      const r = error?.response;
      const cfg = error?.config || {};
      if (r && (r.status === 401 || r.status === 403) && !cfg._retried) {
        // أعد إنشاء العميل
        cachedClient = null;
        lastLoginAt = 0;
        cfg._retried = true;
        const { client: c2 } = await slLogin(); // سيعيد تسجيل الدخول بآلية الحارس
        return c2.request(cfg);
      }
      throw error;
    }
  );

  cachedClient = client;
  lastLoginAt = Date.now();
  cachedBase = baseURL;
  return { client, sessionId: res.data.SessionId };
}

// دالة علنية تُرجع عميل جاهز معاد استخدامه
export async function slLogin() {
  try {
    const baseURL = normalizeBaseURL(process.env.B1_SL_BASE_URL);

    // لو عندنا عميل صالح ونفس الـ baseURL وما عدّى TTL → استخدمه
    if (cachedClient && cachedBase === baseURL && (Date.now() - lastLoginAt) < SESSION_TTL_MS) {
      return { client: cachedClient };
    }

    // حارس لمنع تعدد logins المتزامنة
    if (!loginPromise) loginPromise = doLogin().finally(() => { loginPromise = null; });
    const out = await loginPromise;
    return { client: out.client };
  } catch (e) {
    // في حال الفشل، نظّف الكاش حتى لا يبقى عميل شبه تالف
    cachedClient = null;
    lastLoginAt  = 0;
    cachedBase   = null;
    loginPromise = null;
    throw e;
  }
}
