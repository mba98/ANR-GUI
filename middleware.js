import { NextResponse } from "next/server";

export function middleware(req) {
  const loggedIn = req.cookies.get("loggedIn"); // أو إذا تستعمل localStorage، حولها لـ cookies
  const url = req.nextUrl.clone();

  // الصفحات اللي ما تحتاج حماية
  if (url.pathname.startsWith("/login")) {
    return NextResponse.next();
  }

  // أي صفحة ثانية → لازم login
  if (!loggedIn) {
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  return NextResponse.next();
}

// middleware.ts
export const config = {
  matcher: [
    // استثني api وملفات Next
    "/((?!api|_next/static|_next/image|favicon.ico).*)",
  ],
};
