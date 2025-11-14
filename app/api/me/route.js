// app/api/me/route.js
import { cookies } from "next/headers";

function extractNameFromCookieVal(val) {
  if (!val) return "";
  try {
    const decoded = decodeURIComponent(val);
    try {
      const obj = JSON.parse(decoded);
      return obj?.username || obj?.user?.username || obj?.name || "";
    } catch {
      return decoded; // لو مو JSON
    }
  } catch {
    return "";
  }
}

export async function GET() {
  try {
    const jar = cookies(); // ❌ ما تحتاج await

    const logged = jar.get("loggedIn")?.value === "true";
    if (!logged) {
      return new Response(JSON.stringify({ ok: false, error: "NO_SESSION" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    const raw = jar.get("portal_user")?.value || "";
    const username = extractNameFromCookieVal(raw);

    if (!username) {
      return new Response(JSON.stringify({ ok: false, error: "NO_USER" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(
      JSON.stringify({ ok: true, user: { username } }),
      {
        status: 200,
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store"
        },
      }
    );
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: err?.message || "Server error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
}
