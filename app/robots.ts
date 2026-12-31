import type { MetadataRoute } from "next";
import { getSiteUrl } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/schools/", "/saved", "/coverage"],
        disallow: ["/api/", "/admin"],
      },
    ],
    sitemap: `${getSiteUrl()}/sitemap.xml`,
  };
}
