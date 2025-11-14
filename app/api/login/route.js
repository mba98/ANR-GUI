// app/api/login/route.js
import dbConnect from "@/lib/mongodb";
import mongoose from "mongoose";
import { NextResponse } from "next/server";

const UserSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  password: { type: String, required: true },
});

const User = mongoose.models.User || mongoose.model("User", UserSchema);

export async function POST(req) {
  try {
    await dbConnect();

    const body = await req.json();
    const { username, password } = body || {};

    if (!username || !password) {
      return NextResponse.json({ error: "Username/Password required" }, { status: 400 });
    }

    const user = await User.findOne({ username, password });

    if (!user) {
      return NextResponse.json({ error: "Invalid username or password" }, { status: 401 });
    }

    // 🔑 الرد مع الكوكيز
    const res = NextResponse.json({ success: true });

    res.cookies.set("loggedIn", "true", {
      httpOnly: true,
      path: "/",
      maxAge: 60 * 60, // ساعة
    });

    res.cookies.set(
      "portal_user",
      encodeURIComponent(JSON.stringify({ username: user.username })),
      {
        httpOnly: true,
        path: "/",
        maxAge: 60 * 60,
      }
    );

    return res;
  } catch (err) {
    return NextResponse.json({ error: err.message || "Server error" }, { status: 500 });
  }
}
