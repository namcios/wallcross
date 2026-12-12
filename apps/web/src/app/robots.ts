import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

/** Search and AI crawlers named one by one, so each finds its own explicit rule. */
const CRAWLERS = [
  'Googlebot',
  'Google-Extended',
  'OAI-SearchBot',
  'GPTBot',
  'ChatGPT-User',
  'ClaudeBot',
  'PerplexityBot',
  'FirecrawlAgent',
];

/**
 * `/mock-filing` stays crawlable for two reasons: `/api/firecrawl` scrapes it, and crawlers
 * must be able to fetch the page to see its `noindex` directive.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: ['*', ...CRAWLERS].map((userAgent) => ({ userAgent, allow: '/' })),
    sitemap: `${SITE_URL}sitemap.xml`,
  };
}
