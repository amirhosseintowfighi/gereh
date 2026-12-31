import type { Metadata } from "next";
import { rootMetadata, rootViewport } from "@/components/root";
import { FaDocument } from "@/components/root-fa";
import { NotFoundView } from "@/components/site/not-found-view";
import "./globals.css";

/* An address no route matches. With two root layouts there is no common one to render the 404 in, so this file brings
   the whole document (next.config.ts: experimental.globalNotFound). notFound() inside a page uses (site)/not-found.tsx. */
export const metadata: Metadata = { ...rootMetadata, title: "صفحه پیدا نشد | گره", robots: { index: false }, alternates: undefined };
export const viewport = rootViewport;

export default function GlobalNotFound() {
  return <FaDocument><NotFoundView /></FaDocument>;
}
