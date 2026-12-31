import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: { absolute: "Page not found | Gereh Cloud" }, robots: { index: false } };

/** any other address under /en: the English 404 (not-found.tsx beside it) */
export default function EnUnknown() { notFound(); }
