import type { MetadataRoute } from 'next';

/** `/mock-filing` is a noindex test fixture, so it is left out on purpose. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: 'https://wallcross.vercel.app/',
      lastModified: new Date(),
      changeFrequency: 'weekly',
      priority: 1,
    },
  ];
}
