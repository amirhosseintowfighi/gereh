import { LegalPage } from "@/components/site/legal";
import { pageMetaEn } from "@/lib/seo";

export const metadata = pageMetaEn({ title: "Service level agreement (SLA)", description: "Gereh's 99.9% monthly uptime commitment, how to request compensation for an outage and how planned maintenance is announced.", path: "/en/sla", fa: "/sla" });

export default function Page() {
  return <LegalPage doc="sla" lang="en" />;
}
