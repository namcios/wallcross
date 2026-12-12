import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/site';

/** `/mock-filing` is a noindex test fixture, so it is left out on purpose. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: SITE_URL,
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: 1,
    },
  ];
}
