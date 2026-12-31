import type { Metadata, Viewport } from "next";
import { SITE_DESC, SITE_NAME, SITE_URL } from "@/lib/seo";
import { MeshBackground } from "./brand";
import { AppProvider } from "./providers";

/* What the root layouts share. There are two, (fa) and (en), so that <html> carries the right language and direction;
   moving between the languages is a full page load. */
export const rootMetadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: "گره | سرور ابری، هاست و دامنه", template: "%s | گره" },
  description: SITE_DESC,
  applicationName: SITE_NAME,
  keywords: ["سرور ابری", "خرید سرور مجازی", "VPS", "سرور اختصاصی", "هاست وردپرس", "هاست لینوکس", "ثبت دامنه", "دامنه ir", "گره", "gereh"],
  authors: [{ name: "ویرگول", url: "https://virgule.studio" }],
  creator: "ویرگول",
  publisher: SITE_NAME,
  alternates: { canonical: "/" },
  openGraph: { type: "website", locale: "fa_IR", siteName: SITE_NAME, url: "/", title: "گره | سرور ابری، هاست و دامنه", description: SITE_DESC, images: [{ url: "/og.png", width: 1200, height: 630, alt: "گره — سرعت ابر، استواری زمین" }] },
  twitter: { card: "summary_large_image", title: "گره | سرور ابری، هاست و دامنه", description: SITE_DESC, images: ["/og.png"] },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 } },
  formatDetection: { telephone: false },
  icons: { icon: [{ url: "/icon.svg", type: "image/svg+xml" }, { url: "/icon-192.png", sizes: "192x192", type: "image/png" }], apple: "/apple-icon.png" },
};

export const rootViewport: Viewport = {
  themeColor: "#04050b",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export function RootDocument({ lang, skip, head, children }: { lang: "fa" | "en"; skip: string; head?: React.ReactNode; children: React.ReactNode }) {
  return (
    <html lang={lang} dir={lang === "fa" ? "rtl" : "ltr"}>
      <body className="font-sans min-h-screen">
        <a href="#main" className="sr-only-focusable fixed top-2 start-2 z-[100] rounded-xl bg-white text-slate-900 px-4 py-2 font-bold">{skip}</a>
        {head}
        <MeshBackground />
        <AppProvider>
          <div className="relative z-10 min-h-screen">{children}</div>
        </AppProvider>
      </body>
    </html>
  );
}
