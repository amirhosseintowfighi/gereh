import { notFound } from "next/navigation";

/** any other address under /en: the English 404 (not-found.tsx beside it) */
export default function EnUnknown() { notFound(); }
