/**
 * Site identity. Every absolute URL the site emits (canonical, Open Graph, JSON-LD, sitemap,
 * robots.txt, llms.txt) is built from `SITE_URL`, so the forms cannot drift apart.
 */

/** The home page, always with its trailing slash. Append paths without a leading slash. */
export const SITE_URL = 'https://wallcross.vercel.app/';

export const REPO_URL = 'https://github.com/namcios/wallcross';
export const DEMO_VIDEO_URL = 'https://www.loom.com/share/be58cef4429945c18df753c40312a6ea';

export const SITE_NAME = 'Wallcross';
export const SITE_TAGLINE = 'Information barriers for AI agents';
export const SITE_TITLE = `${SITE_NAME} | ${SITE_TAGLINE}`;
export const SITE_DESCRIPTION =
  'Wallcross stops indirect prompt injection from leaking private data between AI agents. Built for investment banks, law firms, and enterprise AI teams.';

/** Social card, rendered once to `public/og-image.png`. */
export const OG_IMAGE = {
  url: `${SITE_URL}og-image.png`,
  width: 1200,
  height: 630,
  alt: `${SITE_NAME}: ${SITE_TAGLINE}`,
};

/** A file in the public repository, linked from the page and from llms.txt. */
export function repoFile(path: string) {
  return `${REPO_URL}/blob/main/${path}`;
}
