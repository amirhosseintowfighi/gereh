"use client";
import { ErrorView, type ErrorProps } from "@/components/error-view";

export default function EnError(p: ErrorProps) {
  return <div lang="fa" dir="rtl"><ErrorView {...p} /></div>;
}
