import { preload } from "react-dom";
import { orgLd, SITE_NAME, SITE_URL } from "@/lib/seo";
import { JsonLd } from "./json-ld";
import { RootDocument } from "./root";

// Fonts are self-hosted (public/fonts, @font-face in globals.css). Only the Arabic-script subset is
// preloaded (it carries the first paint); the Latin subsets and the mono face load on demand.
const FONT_PRELOAD = "/fonts/vazirmatn-arabic.v5-3.woff2";

/** the Persian document: the (fa) root layout and the 404 of unmatched addresses */
export function FaDocument({ children }: { children: React.ReactNode }) {
  preload(FONT_PRELOAD, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  return (
    <RootDocument lang="fa" skip="رفتن به محتوای اصلی"
      head={<JsonLd data={[orgLd, { "@type": "WebSite", "@id": SITE_URL + "/#site", url: SITE_URL, name: SITE_NAME, inLanguage: "fa-IR", publisher: { "@id": orgLd["@id"] },
        potentialAction: { "@type": "SearchAction", target: { "@type": "EntryPoint", urlTemplate: SITE_URL + "/domains?q={search_term_string}" }, "query-input": "required name=search_term_string" } }]} />}>
      {children}
    </RootDocument>
  );
}
