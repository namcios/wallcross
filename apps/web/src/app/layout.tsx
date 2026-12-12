import type { Metadata } from 'next';
import { IBM_Plex_Mono, Inter } from 'next/font/google';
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

const title = 'Wallcross | Information barriers for AI agents';
const description =
  'Wallcross stops indirect prompt injection from leaking private data between AI agents. Built for investment banks, law firms, and enterprise AI teams.';

export const metadata: Metadata = {
  metadataBase: new URL('https://wallcross.vercel.app'),
  title,
  description,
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
  alternates: { canonical: '/' },
  openGraph: { title, description, url: '/', siteName: 'Wallcross', type: 'website' },
  twitter: { card: 'summary', title, description },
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
