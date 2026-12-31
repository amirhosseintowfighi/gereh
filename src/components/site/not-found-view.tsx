import Link from "next/link";
import { BTN_G, BTN_P } from "@/lib/cls";
import { Icon } from "../icon";
import { Footer } from "./footer";
import { Navbar } from "./navbar";

/** what the Persian 404 says */
export function NotFoundText() {
  return (
    <div className="fade-page max-w-xl mx-auto px-4 py-28 text-center">
      <div className="mono text-[7rem] leading-none font-medium silver" aria-hidden="true">404</div>
      <h1 className="text-2xl font-black mt-6">این صفحه پیدا نشد</h1>
      <p className="text-white/55 mt-3">آدرس را بررسی کنید یا به صفحه اصلی برگردید.</p>
      <div className="mt-8 flex flex-wrap justify-center gap-3">
        <Link href="/" className={BTN_P + " px-6 h-11"}><Icon name="house" size={17} /> صفحه اصلی</Link>
        <Link href="/vps" className={BTN_G + " px-6 h-11"}>سرور ابری</Link>
      </div>
    </div>
  );
}

/** the same with the site's header and footer, where no layout brings them */
export function NotFoundView() {
  return (
    <div className="flex flex-col min-h-screen">
      <Navbar />
      <main id="main" className="flex-1"><NotFoundText /></main>
      <Footer />
    </div>
  );
}
