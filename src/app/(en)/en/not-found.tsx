import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/icon";
import { EnHeader } from "@/components/site/en-chrome";
import { BTN_G, BTN_P } from "@/lib/cls";

export const metadata: Metadata = { title: { absolute: "Page not found | Gereh Cloud" }, robots: { index: false } };

export default function EnNotFound() {
  return (
    <>
      <EnHeader />
      <div className="fade-page max-w-xl mx-auto px-4 py-28 text-center">
        <div className="mono text-[7rem] leading-none font-medium silver" aria-hidden="true">404</div>
        <h1 className="text-2xl font-black mt-6">Page not found</h1>
        <p className="text-white/55 mt-3">Check the address, or go back to the home page.</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Link href="/en" className={BTN_P + " px-6 h-11"}><Icon name="house" size={17} /> Home</Link>
          <Link href="/en/vps" className={BTN_G + " px-6 h-11"}>Cloud servers</Link>
        </div>
      </div>
    </>
  );
}
