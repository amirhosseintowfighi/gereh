import { LegalPage } from "@/components/site/legal";
import { pageMetaEn } from "@/lib/seo";

export const metadata = pageMetaEn({ title: "Terms of service", description: "The terms for Gereh cloud servers, web hosting and domains: acceptable use, payment and renewal, suspension and the 7-day money-back guarantee.", path: "/en/terms", fa: "/terms" });

export default function Page() {
  return <LegalPage doc="terms" lang="en" />;
}
