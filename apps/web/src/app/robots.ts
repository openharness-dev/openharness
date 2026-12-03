import type { MetadataRoute } from "next";

// The app is not for search engines, except the public builder. The product
// site (openharness.tech) has its own robots.txt and sitemap.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/build", disallow: "/" } };
}
