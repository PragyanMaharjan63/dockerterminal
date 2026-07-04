import { NextRequest, NextResponse } from "next/server";
import { isAuthenticated } from "@lib/session";

export async function GET(req: NextRequest) {
  const authed = isAuthenticated(req.headers.get("cookie") || "");
  return NextResponse.json({ authenticated: authed });
}
