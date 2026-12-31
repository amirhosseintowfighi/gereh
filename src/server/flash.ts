import "server-only";
import type { NextResponse } from "next/server";
import { FLASH_COOKIE } from "@/lib/flash";

/** leaves a message for the page this response redirects to (read by useFlash); any script of ours may read it, so no secrets */
export function withFlash(res: NextResponse, text: string) {
  res.cookies.set(FLASH_COOKIE, text.slice(0, 600), { path: "/", maxAge: 60, sameSite: "lax", secure: process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "0" });
  return res;
}
