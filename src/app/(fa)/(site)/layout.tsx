import { ChatWidget } from "@/components/site/chat-widget";
import { Footer } from "@/components/site/footer";
import { Navbar, ScrollChrome } from "@/components/site/navbar";
import { ServiceNotice } from "@/components/site/service-notice";

export default function SiteLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-col min-h-screen">
      <ScrollChrome />
      <Navbar />
      <main id="main" className="flex-1"><ServiceNotice />{children}</main>
      <Footer />
      <ChatWidget />
    </div>
  );
}
