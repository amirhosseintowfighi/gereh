import type { Metadata } from "next";
import { NotFoundText } from "@/components/site/not-found-view";

export const metadata: Metadata = { title: "صفحه پیدا نشد", robots: { index: false } };

/** notFound() of a site page. Next sends this file along with every page below it, so it leaves the header and footer
    to the layout; addresses no route matches use app/global-not-found.tsx */
export default function NotFound() {
  return <NotFoundText />;
}
