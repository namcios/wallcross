import type { ReactNode } from 'react';

/** Shared class tokens, so every section's links and tables look the same. */
export const LINK =
  'underline decoration-[#CFCCC2] underline-offset-4 transition-colors hover:text-[#111210] hover:decoration-[#111210]';
export const TABLE = 'w-full border-collapse border border-[#E4E2DA] bg-white text-left text-[13px]';
export const CAPTION = 'pb-2 text-left text-xs leading-5 text-[#5E5D56]';
export const THEAD_ROW = 'border-b border-[#E4E2DA] bg-[#FAF9F5] text-xs text-[#5E5D56]';
export const TH = 'px-2 py-2.5 align-bottom font-medium first:pl-3 last:pr-3 sm:px-4';
export const TD = 'px-2 py-3 align-top first:pl-3 last:pr-3 sm:px-4';
export const NUM = 'font-mono-code tabular-nums whitespace-nowrap text-right';
export const NOTE = 'mt-4 max-w-3xl text-[13px] leading-6 text-[#5E5D56]';
export const SUBHEAD = 'text-[16px] font-medium leading-snug';

export function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={LINK}>
      {children} ↗
    </a>
  );
}

export function Section({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className="mt-16 scroll-mt-6 border-t border-[#111210] pt-5 sm:mt-20"
    >
      <div className="grid gap-x-10 gap-y-3 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <h2
          id={`${id}-heading`}
          className="text-balance text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] sm:text-[26px]"
        >
          {title}
        </h2>
        {intro && <p className="text-[15px] leading-relaxed text-[#45443E]">{intro}</p>}
      </div>
      <div className="mt-7">{children}</div>
    </section>
  );
}
