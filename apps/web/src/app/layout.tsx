import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Wallcross — Deterministic Chinese Walls for AI Agents',
  description:
    'Same token. Same call. Different origin. Different decision. Cryptographic provenance release gates and atomic revocation across AI trust zones.',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#07090d] text-slate-100 antialiased selection:bg-emerald-500/30">
        {children}
      </body>
    </html>
  );
}
