import type { MetadataRoute } from 'next';

/**
 * `/mock-filing` stays crawlable for two reasons: `/api/firecrawl` scrapes it, and crawlers
 * must be able to fetch the page to see its `noindex` directive.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/' },
    sitemap: 'https://wallcross.vercel.app/sitemap.xml',
  };
}
