import { LegalPage } from "@/components/site/legal";
import { pageMetaEn } from "@/lib/seo";

export const metadata = pageMetaEn({ title: "Privacy policy", description: "What Gereh keeps about you, which outside services receive it, the cookies we set, how long we keep each record and how to ask for a copy or deletion.", path: "/en/privacy", fa: "/privacy" });

export default function Page() {
  return <LegalPage doc="privacy" lang="en" />;
}
