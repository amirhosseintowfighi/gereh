import type { MetadataRoute } from "next";
import { DEVOPS_SERVICES } from "@/content/devops";
import { STACK_GUIDES } from "@/content/paas";
import { DOCS, GUIDES } from "@/content/docs";
import { KB } from "@/content/kb";
import { tldSlug } from "@/content/tlds";
import { TLDS } from "@/lib/catalog";
import { EN_PAGES, SITE_URL } from "@/lib/seo";
import { publishedPosts } from "@/server/blog";
import { db } from "@/server/ctx";

// blog posts live in the database, so the sitemap is built per request
export const dynamic = "force-dynamic";

const PAGES: [path: string, priority: number, freq: MetadataRoute.Sitemap[number]["changeFrequency"]][] = [
  ["/", 1, "weekly"], ["/vps", 0.9, "weekly"], ["/hosting", 0.9, "weekly"], ["/domains", 0.9, "weekly"],
  ["/about", 0.6, "monthly"], ["/contact", 0.6, "monthly"], ["/terms", 0.3, "yearly"], ["/privacy", 0.3, "yearly"], ["/sla", 0.3, "yearly"], ["/status", 0.4, "daily"],
  ["/docs", 0.8, "weekly"], ["/kb", 0.7, "weekly"], ["/blog", 0.7, "daily"], ["/docs/api", 0.6, "monthly"], ["/compare", 0.6, "monthly"], ["/devops", 0.9, "weekly"],
  ["/paas", 0.9, "weekly"], ["/paas/databases", 0.8, "weekly"], ["/docs/paas", 0.6, "monthly"], ["/docs/paas/ci-cd", 0.5, "monthly"], ["/docs/paas/docker", 0.5, "monthly"], ["/docs/paas/stack-templates", 0.5, "monthly"],
  ["/inquiry", 0.9, "weekly"], ["/docs/inquiry", 0.6, "monthly"], ["/ai-api", 0.9, "weekly"], ["/build", 0.9, "weekly"], ["/docs/ai-api", 0.6, "monthly"], ["/docs/mcp", 0.6, "monthly"], ["/mirror", 0.8, "weekly"], ["/wordpress", 0.9, "weekly"], ["/geo-dns", 0.9, "weekly"], ["/storage", 0.9, "weekly"], ["/mail", 0.9, "weekly"], ["/docs/geo-dns", 0.6, "monthly"],
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // lastModified only where the content has a real date (guides, posts): search engines ignore the field on a site
  // whose pages all claim to have changed the moment the sitemap was read
  const posts = await publishedPosts(await db(), 1000).catch((e) => { console.error("[sitemap] posts", e); return []; });
  return [
    ...PAGES.map(([p, priority, changeFrequency]) => {
      const en = EN_PAGES.find(([, fa]) => fa === p)?.[0];
      return { url: SITE_URL + p, changeFrequency, priority, ...(en ? { alternates: { languages: { "fa-IR": SITE_URL + p, en: SITE_URL + en } } } : {}) };
    }),
    ...EN_PAGES.map(([en, fa]) => ({ url: SITE_URL + en, changeFrequency: "monthly" as const, priority: 0.5, alternates: { languages: { "fa-IR": SITE_URL + fa, en: SITE_URL + en } } })),
    ...DOCS.filter((d) => GUIDES[d.slug]).map((d) => ({ url: SITE_URL + "/docs/" + d.slug, changeFrequency: "monthly" as const, priority: 0.6 })),
    ...KB.map((a) => ({ url: SITE_URL + "/kb/" + a.slug, lastModified: new Date(a.updated), changeFrequency: "monthly" as const, priority: 0.5 })),
    ...DEVOPS_SERVICES.map((s) => ({ url: SITE_URL + "/devops/" + s.slug, changeFrequency: "monthly" as const, priority: 0.7 })),
    ...STACK_GUIDES.map((g) => ({ url: SITE_URL + "/paas/" + g.slug, changeFrequency: "monthly" as const, priority: 0.7 })),
    ...TLDS.map((t) => ({ url: SITE_URL + "/domains/" + tldSlug(t.tld), changeFrequency: "monthly" as const, priority: 0.6 })),
    ...posts.map((p) => ({ url: SITE_URL + "/blog/" + encodeURIComponent(p.slug), lastModified: p.updatedAt, changeFrequency: "monthly" as const, priority: 0.6 })),
  ];
}
