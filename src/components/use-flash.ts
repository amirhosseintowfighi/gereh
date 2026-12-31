"use client";
import { useEffect, useState } from "react";
import { FLASH_COOKIE } from "@/lib/flash";

/** the message left by the last redirect, once; "" when there is none */
export function useFlash() {
  const [msg, setMsg] = useState("");
  useEffect(() => {
    const raw = new RegExp("(?:^|; )" + FLASH_COOKIE + "=([^;]*)").exec(document.cookie)?.[1];
    if (!raw) return;
    document.cookie = FLASH_COOKIE + "=; path=/; max-age=0";
    queueMicrotask(() => { try { setMsg(decodeURIComponent(raw)); } catch { /* not ours */ } });
  }, []);
  return msg;
}
