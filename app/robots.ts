import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/schools/", "/saved", "/coverage"],
        disallow: ["/api/", "/admin"],
      },
    ],
    sitemap: "https://baoyan-info.vercel.app/sitemap.xml",
  };
}
