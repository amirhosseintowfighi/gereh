/* Which provider the AI API resells: OpenRouter unless AI_UPSTREAM_URL names another OpenAI-compatible
   service. The key comes from the server environment only (OPENROUTER_API_KEY, or the older AI_UPSTREAM_KEY). */
import "server-only";
import { OPENROUTER_API } from "@/lib/openrouter";

export const upstreamBase = () => (process.env.AI_UPSTREAM_URL || OPENROUTER_API).replace(/\/$/, "");
export const upstreamKey = () => (process.env.OPENROUTER_API_KEY || process.env.AI_UPSTREAM_KEY || "").trim();
/** the configured URL is OpenRouter's (whether or not a key is set) */
export const onOpenRouter = () => /(^|\/\/|\.)openrouter\.ai(\/|$)/i.test(upstreamBase());
/** requests really go to OpenRouter: a key is set and the URL is OpenRouter's */
export const isOpenRouter = () => !!upstreamKey() && onOpenRouter();
