import { JsonLd } from "@/components/json-ld";
import { rootMetadata, rootViewport, RootDocument } from "@/components/root";
import { EnFooter } from "@/components/site/en-chrome";
import { orgLd } from "@/lib/seo";
import "../globals.css";

export const metadata = rootMetadata;
export const viewport = rootViewport;

/** root layout of the English site: its own <html lang="en" dir="ltr"> */
export default function EnLayout({ children }: LayoutProps<"/">) {
  return (
    <RootDocument lang="en" skip="Skip to main content" head={<JsonLd data={orgLd} />}>
      <div className="flex flex-col min-h-screen">
        <main id="main" className="flex-1">{children}</main>
        <EnFooter />
      </div>
    </RootDocument>
  );
}
