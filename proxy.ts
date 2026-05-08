import { NextRequest, NextResponse } from "next/server";

function isTokenValid(token: string): boolean {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return false;
    const payload = parts[1] + "=".repeat((4 - (parts[1].length % 4)) % 4);
    const { exp } = JSON.parse(Buffer.from(payload, "base64").toString("utf-8"));
    return exp ? exp * 1000 > Date.now() : true;
  } catch {
    return false;
  }
}

export default function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/_next/") ||
    pathname === "/favicon.ico"
  ) {
    return NextResponse.next();
  }

  if (!process.env.JWT_SECRET) return NextResponse.next();

  const loginUrl = process.env.STRUCTUM_LOGIN_URL;
  if (!loginUrl) {
    console.error("[proxy] STRUCTUM_LOGIN_URL is not set — cannot redirect unauthenticated users");
    return NextResponse.next();
  }

  const token = req.cookies.get("token")?.value;
  if (!token || !isTokenValid(token)) {
    const response = NextResponse.redirect(
      loginUrl.includes("?")
        ? `${loginUrl}&returnTo=${encodeURIComponent(pathname + req.nextUrl.search)}`
        : `${loginUrl}?returnTo=${encodeURIComponent(pathname + req.nextUrl.search)}`
    );
    if (token) response.cookies.set("token", "", { maxAge: 0, path: "/" });
    return response;
  }

  return NextResponse.next();
}
