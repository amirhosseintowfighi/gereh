"use client";
/* The page of a service the owner switched off for sale says so at the top; existing customers are pointed to the
   panel, where what they have keeps working (src/lib/services.ts). */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { serviceLabel, serviceOfPage, serviceOn } from "@/lib/services";
import { useDB } from "@/lib/store";
import { Icon } from "../icon";

export function ServiceNotice() {
  const path = usePathname();
  const services = useDB().settings.services;
  const id = serviceOfPage(path);
  if (!id || serviceOn(services, id)) return null;
  return (
    <div role="status" className="relative z-20 max-w-6xl mx-auto px-4 sm:px-6 mt-4">
      <div className="rounded-2xl border border-amber-300/30 bg-amber-400/[0.08] px-4 py-3 text-sm text-amber-100 flex flex-wrap items-center gap-x-3 gap-y-1">
        <Icon name="circle-alert" size={17} className="shrink-0" />
        <span className="flex-1 min-w-0">فروش «{serviceLabel(id)}» فعلاً متوقف است و سفارش جدید ثبت نمی‌شود. اگر از قبل این سرویس را دارید، مثل همیشه کار می‌کند.</span>
        <Link href="/panel" className="font-bold underline underline-offset-4 shrink-0">رفتن به پنل</Link>
      </div>
    </div>
  );
}
