import { SECURITY_CONTEXT } from '@/content/security-context';
import { ExternalLink, SUBHEAD, Section } from './primitives';

export default function SecurityContextSection() {
  return (
    <Section
      id="context"
      title="External security and regulatory context"
      intro="Public incidents, standards and rules behind the problem. Each entry states only what its linked sources say."
    >
      <div className="divide-y divide-[#E4E2DA] border-y border-[#E4E2DA]">
        {SECURITY_CONTEXT.map((entry) => (
          <article
            key={entry.title}
            className="grid gap-x-10 gap-y-2 py-5 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"
          >
            <div>
              <h3 className={SUBHEAD}>{entry.title}</h3>
              <p className="mt-1 text-xs leading-5 text-[#5E5D56]">{entry.source}</p>
            </div>
            <div>
              <p className="text-[15px] leading-relaxed text-[#45443E]">{entry.body}</p>
              <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-[#5E5D56]">
                {entry.links.map((link) => (
                  <li key={link.href}>
                    <ExternalLink href={link.href}>{link.label}</ExternalLink>
                  </li>
                ))}
              </ul>
            </div>
          </article>
        ))}
      </div>
    </Section>
  );
}
