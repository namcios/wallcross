import type { Metadata } from 'next';
import { IBM_Plex_Mono, Inter } from 'next/font/google';
import { OG_IMAGE, SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, SITE_URL } from '@/lib/site';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  // No `metadataBase` on purpose. With one set, Next rewrites a root-path canonical and og:url
  // to the bare origin, which drops the trailing slash. Every URL here is absolute instead.
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  keywords: [
    'AI agent security',
    'indirect prompt injection',
    'information barriers',
    'Chinese walls for AI agents',
    'MCP security',
    'A2A security',
    'agent provenance',
    'capability tokens',
    'data leak prevention',
  ],
  alternates: { canonical: SITE_URL },
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    url: SITE_URL,
    siteName: SITE_NAME,
    type: 'website',
    images: [OG_IMAGE],
  },
  twitter: {
    card: 'summary_large_image',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    images: [{ url: OG_IMAGE.url, alt: OG_IMAGE.alt }],
  },
  robots: { index: true, follow: true },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${ibmPlexMono.variable}`}>
      <body className="min-h-screen bg-[#F7F6F2] text-[#111210] antialiased selection:bg-[#111210] selection:text-[#F7F6F2]">
        {children}
      </body>
    </html>
  );
}
