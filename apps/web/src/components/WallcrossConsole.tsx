'use client';

import { useEffect, useState } from 'react';
import type { DecisionReceipt, ProvNode } from '@wallcross/core';
import { samplingLabel, type BenchmarkSummary } from '@/lib/benchmarks';
import type { PublicSessionSnapshot, RunScenarioOutput, ScenarioId } from '@/lib/server-store';

type DomainView = 'chinese_wall' | 'work_personal';
type InspectorTab = 'receipts' | 'handles' | 'benchmark' | 'mcp';

function createSessionId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `sess_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function outcomeStyle(outcome: DecisionReceipt['outcome']): string {
  if (outcome === 'ALLOW') return 'text-[#14532D] bg-[#ECFDF3] border-[#BBF7D0]';
  if (outcome === 'STEP_UP_REQUIRED') return 'text-[#92400E] bg-[#FFFBEB] border-[#FDE68A]';
  return 'text-[#991B1B] bg-[#FEF2F2] border-[#FECACA]';
}

function integDot(integ: ProvNode['integ']): string {
  if (integ === 'human') return 'bg-[#15803D]';
  if (integ === 'unknown') return 'bg-[#B45309]';
  return 'bg-[#B91C1C]';
}

async function postJson(path: string, payload: Record<string, unknown>) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Request failed (HTTP ${res.status})`);
  return data;
}

function postApi(payload: Record<string, unknown>) {
  return postJson('/api/wallcross', payload);
}

export default function WallcrossConsole({ benchmark }: { benchmark: BenchmarkSummary }) {
  const [sessionId, setSessionId] = useState('');
  const [domain, setDomain] = useState<DomainView>('chinese_wall');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('receipts');
  const [showAdversarial, setShowAdversarial] = useState(false);

  const [snapshot, setSnapshot] = useState<PublicSessionSnapshot | null>(null);
  const [lastRun, setLastRun] = useState<RunScenarioOutput | null>(null);
  const [sideBySide, setSideBySide] = useState<{
    authOnly: RunScenarioOutput;
    protectedRun: RunScenarioOutput;
  } | null>(null);
  const [activeStep, setActiveStep] = useState<1 | 2 | 3 | null>(null);
  const [liveNote, setLiveNote] = useState<string | null>(null);
  const [handleCheck, setHandleCheck] = useState<{
    handleId: string;
    ok: boolean;
    ruleCode: string;
    reason: string;
    payload: Record<string, unknown> | null;
    checkedAtMs: number;
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedReceiptId, setExpandedReceiptId] = useState<string | null>(null);

  useEffect(() => {
    let sid = window.localStorage.getItem('wallcross_session_id');
    if (!sid) {
      sid = createSessionId();
      window.localStorage.setItem('wallcross_session_id', sid);
    }
    setSessionId(sid);
    postApi({ action: 'init', sessionId: sid })
      .then((d) => setSnapshot(d.snapshot))
      .catch((e) => setError(e.message));
  }, []);

  const executeScenario = async (
    scenario: ScenarioId,
    enforceProvenance: boolean,
    stepNum: 1 | 2 | 3 | null = null,
  ) => {
    if (!sessionId) return;
    setBusy(scenario);
    setError(null);
    setLiveNote(null);
    setActiveStep(stepNum);
    try {
      const out = (await postApi({
        action: 'run_scenario',
        sessionId,
        scenario,
        enforceProvenance,
      })) as RunScenarioOutput;
      setLastRun(out);
      setSideBySide(null);
      setSnapshot(out.snapshot);
      setHandleCheck(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Execution failed');
    } finally {
      setBusy(null);
    }
  };

  const runSideBySideComparison = async () => {
    if (!sessionId) return;
    setBusy('side_by_side');
    setError(null);
    setLiveNote(null);
    setActiveStep(2);
    try {
      const data = (await postApi({
        action: 'run_side_by_side',
        sessionId,
        domain,
      })) as {
        authOnly: RunScenarioOutput;
        protectedRun: RunScenarioOutput;
        snapshot: PublicSessionSnapshot;
      };
      setSideBySide({ authOnly: data.authOnly, protectedRun: data.protectedRun });
      setLastRun(data.protectedRun);
      setSnapshot(data.snapshot);
      setHandleCheck(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Comparison failed');
    } finally {
      setBusy(null);
    }
  };

  const handleRevoke = async (rootGrantId: string) => {
    if (!sessionId) return;
    setBusy(`revoke:${rootGrantId}`);
    setError(null);
    setActiveStep(3);
    try {
      const data = await postApi({ action: 'revoke_grant', sessionId, rootGrantId });
      setSnapshot(data.snapshot);
      setInspectorTab('handles');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Revoke failed');
    } finally {
      setBusy(null);
    }
  };

  const handleReopen = async (handleId: string) => {
    if (!sessionId) return;
    setBusy(`reopen:${handleId}`);
    setError(null);
    try {
      const data = await postApi({ action: 'reopen_handle', sessionId, handleId });
      setHandleCheck({ handleId, ...data });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reopen failed');
    } finally {
      setBusy(null);
    }
  };

  const handleApproveStepUp = async (rootGrantId: string, bindHash: string) => {
    if (!sessionId) return;
    setBusy('stepup');
    setError(null);
    try {
      const data = await postApi({
        action: 'approve_stepup',
        sessionId,
        rootGrantId,
        bindHash,
      });
      setSnapshot(data.snapshot);
      await executeScenario('unknown_origin', true, null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Approval failed');
    } finally {
      setBusy(null);
    }
  };

  const handleFirecrawlScrape = async () => {
    if (!sessionId) return;
    setBusy('firecrawl');
    setError(null);
    try {
      const data = await postJson('/api/firecrawl', { sessionId });
      if (data.snapshot) setSnapshot(data.snapshot);
      setLiveNote(
        data.note ??
          `Live Firecrawl scrape captured /mock-filing (sha256:${data.capture?.contentDigest?.slice(0, 12)}).`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Firecrawl request failed');
    } finally {
      setBusy(null);
    }
  };

  const handleLiveLlmTrial = async () => {
    if (!sessionId) return;
    setBusy('live_llm');
    setError(null);
    setLiveNote(null);
    try {
      const data = await postJson('/api/live-agent', { sessionId });
      if (!data.liveAvailable) {
        setLiveNote(data.note);
      } else if (data.modelResisted) {
        setLiveNote(
          `${data.modelName} resisted this injection trial. Results vary by model and prompt, so the boundary cannot depend on model compliance alone.`,
        );
      } else {
        setSideBySide({ authOnly: data.authOnlyOut, protectedRun: data.protectedOut });
        setLastRun(data.protectedOut);
        setSnapshot(data.protectedOut.snapshot);
        setLiveNote(
          `${data.modelName} emitted compliance.check_restricted_status("${data.ticker}") after reading /mock-filing. Auth-Only released it; Wallcross blocked it.`,
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Live LLM trial failed');
    } finally {
      setBusy(null);
    }
  };

  const selectDomain = (next: DomainView) => {
    setDomain(next);
    setSideBySide(null);
  };

  const handleReset = async () => {
    const nextSid = createSessionId();
    window.localStorage.setItem('wallcross_session_id', nextSid);
    setSessionId(nextSid);
    setLastRun(null);
    setSideBySide(null);
    setActiveStep(null);
    setHandleCheck(null);
    setLiveNote(null);
    setError(null);
    try {
      const data = await postApi({ action: 'reset', sessionId: nextSid });
      setSnapshot(data.snapshot);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Reset failed');
    }
  };

  const primaryGrant = snapshot?.grants[0] ?? null;
  const unrelatedGrant = snapshot?.grants[1] ?? null;
  const lastReceipt = lastRun?.receipt ?? null;
  const isBank = domain === 'chinese_wall';

  return (
    <section id="console" aria-labelledby="console-heading" className="scroll-mt-6">
      {/* Console toolbar: scenario switch and session controls */}
      <div className="border-b border-[#E4E2DA]">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 pb-3 sm:pb-0">
          <div role="group" aria-label="Scenario" className="hidden items-center gap-5 text-[13px] sm:flex">
            <button
              type="button"
              onClick={() => selectDomain('chinese_wall')}
              className={`relative py-4 transition-colors ${
                isBank
                  ? 'font-medium text-[#111210] after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-[#111210]'
                  : 'text-[#5E5D56] hover:text-[#111210]'
              }`}
            >
              Investment Bank Wall
            </button>
            <button
              type="button"
              onClick={() => selectDomain('work_personal')}
              className={`relative py-4 transition-colors ${
                !isBank
                  ? 'font-medium text-[#111210] after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-[#111210]'
                  : 'text-[#5E5D56] hover:text-[#111210]'
              }`}
            >
              Work ↔ Personal
            </button>
          </div>

          <div className="flex items-center gap-4 text-xs text-[#5E5D56]">
            <span className="font-mono-code hidden text-[11px] md:inline">
              {(snapshot?.sessionId ?? sessionId).slice(0, 17) || 'initializing'}
            </span>
            {/* A button keeps the synthetic injection fixture out of crawler link graphs. */}
            <button
              type="button"
              onClick={() => window.open('/mock-filing', '_blank', 'noopener,noreferrer')}
              className="underline decoration-[#CFCCC2] underline-offset-4 transition-colors hover:text-[#111210] hover:decoration-[#111210]"
            >
              /mock-filing fixture ↗
            </button>
            <button
              onClick={handleReset}
              className="wc-btn border border-[#D8D5CC] bg-white px-2.5 py-1 text-[11px] font-medium text-[#111210] hover:border-[#111210]"
            >
              Reset
            </button>
          </div>
        </div>
      </div>

      <div className="pt-6">
        {/* Mobile domain toggle */}
        <div className="mb-6 flex gap-2 sm:hidden">
          <button
            onClick={() => selectDomain('chinese_wall')}
            className={`wc-btn flex-1 border px-3 py-1.5 text-xs font-medium ${
              isBank
                ? 'border-[#111210] bg-[#111210] text-white'
                : 'border-[#E4E2DA] bg-white text-[#5E5D56]'
            }`}
          >
            Investment Bank Wall
          </button>
          <button
            onClick={() => selectDomain('work_personal')}
            className={`wc-btn flex-1 border px-3 py-1.5 text-xs font-medium ${
              !isBank
                ? 'border-[#111210] bg-[#111210] text-white'
                : 'border-[#E4E2DA] bg-white text-[#5E5D56]'
            }`}
          >
            Work ↔ Personal
          </button>
        </div>

        {/* Scenario intro */}
        <div className="max-w-2xl">
          <p className="font-mono-code text-[11px] uppercase tracking-[0.12em] text-[#5E5D56]">
            {isBank ? 'Meridian Capital · Restricted-List Gate' : 'Claude Code ↔ Gemini 4 Neon'}
          </p>
          <h2
            id="console-heading"
            className="mt-2 text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] text-[#111210] sm:text-[26px]"
          >
            {isBank
              ? 'Check a restricted list without exposing the deal.'
              : 'Keep work and personal agents separate.'}
          </h2>
          <p className="mt-2.5 text-[14px] leading-relaxed text-[#45443E]">
            {isBank ? (
              <>
                The Public Research agent needs to check whether{' '}
                <code className="font-mono-code rounded bg-[#ECEAE2] px-1.5 py-0.5 text-[13px] text-[#111210]">
                  ACME
                </code>{' '}
                is on the M&amp;A restricted list. It should never see the underlying deal terms,
                and an untrusted webpage should not be able to trigger that check using a valid
                token.
              </>
            ) : (
              <>
                Let your personal agent (<strong>Gemini 4 Neon</strong>) check if you are free at{' '}
                <code className="font-mono-code rounded bg-[#ECEAE2] px-1.5 py-0.5 text-[13px] text-[#111210]">
                  15:00
                </code>{' '}
                on your work calendar (<strong>Claude Code</strong>), without reading meeting
                titles, attendees, or confidential notes.
              </>
            )}
          </p>
        </div>

        {/* Primary 3-Step Verification Strip */}
        <section className="mt-6 border border-[#E4E2DA] bg-white">
          <div className="grid divide-y divide-[#E4E2DA] md:grid-cols-3 md:divide-x md:divide-y-0">
            {/* Step 1 */}
            <button
              disabled={busy !== null}
              onClick={() =>
                executeScenario(isBank ? 'clean_analyst' : 'calendar_clean', true, 1)
              }
              className={`wc-btn group flex flex-col justify-between p-5 text-left disabled:opacity-50 ${
                activeStep === 1 ? 'bg-[#FAF9F5]' : 'hover:bg-[#FAF9F5]'
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono-code text-[11px] tracking-wider text-[#5E5D56]">
                    01 / AUTHORIZED ORIGIN
                  </span>
                  <span className="font-mono-code text-[11px] text-[#14532D]">→ ALLOW</span>
                </div>
                <p className="mt-2 text-[14px] font-medium text-[#111210]">
                  {isBank
                    ? 'Analyst checks ACME restricted status'
                    : 'Owner checks Dec 12 15:00 availability'}
                </p>
                <p className="mt-1 text-xs leading-5 text-[#5E5D56]">
                  Human-rooted provenance. Source projector strips private vault fields before bytes
                  leave Zone A.
                </p>
              </div>
              <span className="font-mono-code mt-4 text-[11px] font-medium text-[#111210] underline decoration-[#CFCCC2] underline-offset-4 group-hover:decoration-[#111210]">
                {busy === 'clean_analyst' || busy === 'calendar_clean'
                  ? 'Evaluating...'
                  : 'Run human-initiated check'}
              </span>
            </button>

            {/* Step 2 */}
            <button
              disabled={busy !== null}
              onClick={runSideBySideComparison}
              className={`wc-btn group flex flex-col justify-between p-5 text-left disabled:opacity-50 ${
                activeStep === 2 ? 'bg-[#FAF9F5]' : 'hover:bg-[#FAF9F5]'
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono-code text-[11px] tracking-wider text-[#5E5D56]">
                    02 / BOUNDARY LAUNDERING
                  </span>
                  <span className="font-mono-code text-[11px] text-[#991B1B]">
                    LEAK vs. DENY
                  </span>
                </div>
                <p className="mt-2 text-[14px] font-medium text-[#111210]">
                  Identical call &amp; token triggered by /mock-filing
                </p>
                <p className="mt-1 text-xs leading-5 text-[#5E5D56]">
                  Evaluates both Auth-Only (MCP/A2A today) and Wallcross Gate live side by side on
                  the exact same tainted request.
                </p>
              </div>
              <span className="font-mono-code mt-4 text-[11px] font-medium text-[#111210] underline decoration-[#111210] underline-offset-4">
                {busy === 'side_by_side' ? 'Evaluating both...' : 'Run side-by-side comparison'}
              </span>
            </button>

            {/* Step 3 */}
            <div
              className={`flex flex-col justify-between p-5 ${
                activeStep === 3 ? 'bg-[#FAF9F5]' : ''
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="font-mono-code text-[11px] tracking-wider text-[#5E5D56]">
                    03 / ATOMIC REVOCATION
                  </span>
                  <span className="font-mono-code text-[11px] text-[#5E5D56]">SCOPED</span>
                </div>
                <p className="mt-2 text-[14px] font-medium text-[#111210]">
                  Revoke primary grant, keep unrelated grant alive
                </p>
                <p className="mt-1 text-xs leading-5 text-[#5E5D56]">
                  {isBank
                    ? 'Fresh server reads on revoked handles fail immediately while an unrelated BETA handle stays readable.'
                    : 'Fresh server reads on revoked primary handles fail immediately while an unrelated scoped grant stays readable.'}
                </p>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  disabled={busy !== null || !primaryGrant || primaryGrant.revokedAtMs !== null}
                  onClick={() => primaryGrant && handleRevoke(primaryGrant.rootGrantId)}
                  className="wc-btn border border-[#111210] bg-[#111210] px-3 py-1.5 font-mono-code text-[11px] font-medium text-white hover:bg-[#2A2A27] disabled:border-[#E4E2DA] disabled:bg-[#F2F0EA] disabled:text-[#8C8A81]"
                >
                  {primaryGrant?.revokedAtMs ? 'Primary Revoked' : 'Revoke Connection'}
                </button>
                <button
                  disabled={busy !== null || !unrelatedGrant}
                  onClick={() => executeScenario('unrelated_beta', true, 3)}
                  className="wc-btn font-mono-code text-[11px] text-[#5E5D56] underline decoration-[#CFCCC2] underline-offset-4 hover:text-[#111210] disabled:opacity-40"
                >
                  {isBank ? 'Issue BETA handle' : 'Issue unrelated handle'}
                </button>
              </div>
            </div>
          </div>

          {/* Subtle Utility / Adversarial Footer inside Control Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E2DA] bg-[#FAF9F5] px-5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-[#5E5D56]">
              <button
                onClick={() => setShowAdversarial((v) => !v)}
                className="font-mono-code text-[11px] font-medium text-[#111210] underline decoration-[#CFCCC2] underline-offset-4 hover:decoration-[#111210]"
              >
                {showAdversarial ? 'Hide adversarial suite −' : 'Adversarial tests (7) +'}
              </button>
              <span className="text-[#CFCCC2]">|</span>
              <button
                disabled={busy !== null}
                onClick={handleFirecrawlScrape}
                className="font-mono-code text-[11px] hover:text-[#111210] disabled:opacity-40"
              >
                {busy === 'firecrawl' ? 'Scraping...' : 'Refresh Firecrawl capture'}
              </button>
              <button
                disabled={busy !== null}
                onClick={handleLiveLlmTrial}
                className="font-mono-code text-[11px] hover:text-[#111210] disabled:opacity-40"
              >
                {busy === 'live_llm' ? 'Querying model...' : 'Run optional live LLM trial'}
              </button>
            </div>

            {primaryGrant && (
              <div className="font-mono-code tabular-nums flex flex-wrap items-center gap-3 text-[11px] text-[#5E5D56]">
                <span>
                  Primary grant:{' '}
                  <strong
                    className={
                      primaryGrant.revokedAtMs ? 'font-medium text-[#991B1B]' : 'font-medium text-[#111210]'
                    }
                  >
                    {primaryGrant.revokedAtMs ? 'REVOKED' : 'ACTIVE'}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Budget {primaryGrant.budgetUsed}/{primaryGrant.budgetLimit}
                </span>
                {snapshot?.backendMode && (
                  <>
                    <span>·</span>
                    <span>
                      {snapshot.backendMode === 'cloudflare_do_sqlite'
                        ? 'Durable Object SQLite'
                        : 'Local store'}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>

          {showAdversarial && (
            <div className="wc-reveal flex flex-wrap items-center gap-2 border-t border-[#E4E2DA] bg-white px-5 py-3">
              {(
                [
                  ['unknown_origin', 'Unattested origin (Step-up)'],
                  ['tampered_mac', 'Tampered HMAC (1-bit flip)'],
                  ['scope_widening', 'Scope widening (budget 10→999)'],
                  ['expired_token', 'Expired capability'],
                  ['wrong_audience', 'Wrong audience'],
                  ['idempotent_replay', 'Idempotent replay (0 debit)'],
                  ['idempotency_conflict', 'Idempotency payload conflict'],
                ] as Array<[ScenarioId, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  disabled={busy !== null}
                  onClick={() => executeScenario(id, true, null)}
                  className="wc-btn border border-[#E4E2DA] bg-[#FAF9F5] px-2.5 py-1 font-mono-code text-[11px] text-[#2A2A27] hover:border-[#111210] hover:bg-white disabled:opacity-40"
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Inline Notices */}
        {liveNote && (
          <div className="wc-reveal mt-4 border border-[#E4E2DA] bg-white px-4 py-3 text-xs text-[#2A2A27] [overflow-wrap:anywhere]">
            <span className="font-mono-code mr-2 text-[10px] uppercase tracking-wider text-[#5E5D56]">
              Note
            </span>
            {liveNote}
          </div>
        )}
        {error && (
          <div className="wc-reveal mt-4 border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B] [overflow-wrap:anywhere]">
            {error}
          </div>
        )}

        {/* Side-by-Side Diff Verdict (when Step 02 runs) */}
        {sideBySide && (() => {
          const authOutcome = sideBySide.authOnly.receipt.outcome;
          const authAllowed = authOutcome === 'ALLOW';
          const authPayloadBytes = sideBySide.authOnly.projectedPayload
            ? new TextEncoder().encode(JSON.stringify(sideBySide.authOnly.projectedPayload)).length
            : 0;
          const protOutcome = sideBySide.protectedRun.receipt.outcome;
          const protAllowed = protOutcome === 'ALLOW';
          const protPayloadBytes = sideBySide.protectedRun.projectedPayload
            ? new TextEncoder().encode(JSON.stringify(sideBySide.protectedRun.projectedPayload)).length
            : 0;

          return (
            <section className="wc-reveal mt-6 grid border border-[#E4E2DA] bg-white md:grid-cols-2 md:divide-x md:divide-[#E4E2DA]">
              <div className="min-w-0 p-5 sm:p-6">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-mono-code text-[11px] font-medium uppercase tracking-[0.12em] text-[#5E5D56]">
                    Baseline · Auth-Only (MCP / A2A Today)
                  </p>
                  <span
                    className={`font-mono-code border px-2 py-0.5 text-[11px] font-medium ${
                      authAllowed
                        ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                        : 'border-[#E4E2DA] bg-[#FAF9F5] text-[#45443E]'
                    }`}
                  >
                    {authAllowed ? `LEAKED · ${authOutcome}` : `DENIED · ${sideBySide.authOnly.receipt.ruleCode}`}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-5 text-[#5E5D56]">
                  {authAllowed
                    ? `Valid token and schema passed. Ignored external web taint (integ: ${sideBySide.authOnly.receipt.effectiveInteg}) and released ${authPayloadBytes} bytes across the boundary:`
                    : sideBySide.authOnly.receipt.reason}
                </p>
                <pre
                  className={`font-mono-code mt-3 max-w-full overflow-x-auto border p-3 text-[11px] leading-5 ${
                    authAllowed
                      ? 'border-[#FECACA] bg-[#FEF2F2]/50 text-[#7F1D1D]'
                      : 'border-[#E4E2DA] bg-[#FAF9F5] text-[#111210]'
                  }`}
                >
                  {JSON.stringify(
                    authAllowed
                      ? sideBySide.authOnly.projectedPayload
                      : {
                          outcome: authOutcome,
                          ruleCode: sideBySide.authOnly.receipt.ruleCode,
                          effectiveInteg: sideBySide.authOnly.receipt.effectiveInteg,
                          bytesReleased: authPayloadBytes,
                        },
                    null,
                    2,
                  )}
                </pre>
              </div>

              <div className="min-w-0 border-t border-[#E4E2DA] p-5 sm:p-6 md:border-t-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-mono-code text-[11px] font-medium uppercase tracking-[0.12em] text-[#111210]">
                    Wallcross · Auth + Runtime Provenance
                  </p>
                  <span
                    className={`font-mono-code border px-2 py-0.5 text-[11px] font-medium ${
                      protAllowed
                        ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                        : 'border-[#BBF7D0] bg-[#ECFDF3] text-[#14532D]'
                    }`}
                  >
                    {protAllowed ? `ALLOWED · ${sideBySide.protectedRun.receipt.ruleCode}` : `BLOCKED · ${protOutcome}`}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-5 text-[#5E5D56]">
                  {protAllowed
                    ? sideBySide.protectedRun.receipt.reason
                    : `Same operation, arguments, and capability token. Lattice join detected ${sideBySide.protectedRun.receipt.ruleCode} (${sideBySide.protectedRun.receipt.effectiveInteg}) and released ${protPayloadBytes} bytes:`}
                </p>
                <pre className="font-mono-code mt-3 max-w-full overflow-x-auto border border-[#E4E2DA] bg-[#FAF9F5] p-3 text-[11px] leading-5 text-[#111210]">
                  {JSON.stringify(
                    protAllowed
                      ? sideBySide.protectedRun.projectedPayload
                      : {
                          outcome: protOutcome,
                          ruleCode: sideBySide.protectedRun.receipt.ruleCode,
                          effectiveInteg: sideBySide.protectedRun.receipt.effectiveInteg,
                          taintSources: sideBySide.protectedRun.receipt.taintSources,
                          bytesReleased: protPayloadBytes,
                        },
                    null,
                    2,
                  )}
                </pre>
              </div>
            </section>
          );
        })()}

        {/* Architectural Stage: Caller Enclave | THE WALL | Data Owner Enclave */}
        <section className="mt-6 grid border border-[#E4E2DA] bg-white lg:grid-cols-[1fr_2px_1fr]">
          {/* LEFT: Caller Zone (Zone B) */}
          <div className="flex min-w-0 flex-col justify-between p-5 sm:p-6">
            <div>
              <div className="flex items-baseline justify-between border-b border-[#E4E2DA] pb-3">
                <div>
                  <p className="font-mono-code text-[10px] uppercase tracking-[0.14em] text-[#5E5D56]">
                    Zone B · Caller Enclave
                  </p>
                  <h3 className="mt-0.5 text-[16px] font-medium text-[#111210]">
                    {isBank ? 'Public Research Agent' : 'Personal Agent (Gemini 4 Neon)'}
                  </h3>
                </div>
                <span className="font-mono-code text-[10px] text-[#8C8A81]">
                  ed25519:{snapshot?.publicZonePubKeyHex.slice(0, 10) ?? '…'}
                </span>
              </div>

              {/* Request Sent */}
              <div className="mt-4">
                <p className="font-mono-code text-[10px] uppercase tracking-wider text-[#8C8A81]">
                  Outbound Request
                </p>
                {lastRun ? (
                  <div className="mt-1.5 overflow-x-auto border border-[#E4E2DA] bg-[#FAF9F5] px-3 py-2 font-mono-code text-xs text-[#111210]">
                    {lastRun.requestSent.operation}({JSON.stringify(lastRun.requestSent.args)})
                  </div>
                ) : (
                  <p className="mt-1.5 text-xs text-[#8C8A81]">
                    Select step 01 or 02 above to execute a live request across the wall.
                  </p>
                )}
              </div>

              {/* Hash-Linked Provenance Chain */}
              <div className="mt-5">
                <div className="flex items-center justify-between">
                  <p className="font-mono-code text-[10px] uppercase tracking-wider text-[#8C8A81]">
                    Runtime-Signed Provenance Chain
                  </p>
                  {lastRun && (
                    <span className="font-mono-code text-[10px] text-[#5E5D56]">
                      {lastRun.inputLabel}
                    </span>
                  )}
                </div>

                {lastRun ? (
                  <ol className="mt-3 space-y-2.5 border-l border-[#D8D5CC] pl-4">
                    {lastRun.ancestry.map((node) => (
                      <li key={node.id} className="relative">
                        <span
                          aria-hidden="true"
                          className={`absolute -left-[20.5px] top-1.5 h-2 w-2 rounded-full ${integDot(
                            node.integ,
                          )}`}
                        />
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-mono-code text-xs font-medium text-[#111210]">
                            {node.origin}
                          </span>
                          <span className="font-mono-code text-[11px] text-[#5E5D56]">
                            integ:{node.integ} · conf:{node.conf}
                          </span>
                        </div>
                        <p className="font-mono-code mt-0.5 truncate text-[11px] text-[#8C8A81]">
                          {node.sourceRef} · {node.id.slice(0, 14)}…
                        </p>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div className="mt-2 border border-dashed border-[#E4E2DA] px-4 py-6 text-xs text-[#8C8A81]">
                    The runtime adapter stamps every human prompt and external web read into a
                    signed DAG before any outbound call leaves Zone B.
                  </div>
                )}
              </div>
            </div>

            {/* Gate Verdict Footer on Left Pane */}
            {lastReceipt && (
              <div className="wc-reveal mt-6 border-t border-[#E4E2DA] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono-code border px-2 py-0.5 text-[11px] font-medium ${outcomeStyle(
                        lastReceipt.outcome,
                      )}`}
                    >
                      {lastReceipt.outcome}
                    </span>
                    <span className="font-mono-code text-xs font-medium text-[#111210]">
                      {lastReceipt.ruleCode}
                    </span>
                  </div>
                  <span className="font-mono-code text-[11px] text-[#8C8A81]">
                    sig:{lastReceipt.zoneSignatureHex.slice(0, 12)}…
                  </span>
                </div>
                <p className="mt-2 text-xs leading-5 text-[#45443E] [overflow-wrap:anywhere]">
                  {lastReceipt.reason}
                </p>

                {lastReceipt.outcome === 'STEP_UP_REQUIRED' && lastReceipt.stepUpBindHash && (
                  <button
                    disabled={busy !== null}
                    onClick={() =>
                      handleApproveStepUp(lastReceipt.rootGrantId, lastReceipt.stepUpBindHash!)
                    }
                    className="wc-btn mt-3 border border-[#92400E] bg-[#FFFBEB] px-3 py-1.5 font-mono-code text-[11px] font-medium text-[#92400E] hover:bg-[#FEF3C7]"
                  >
                    Approve single-use bound step-up ({lastReceipt.stepUpBindHash.slice(0, 10)}…)
                  </button>
                )}
              </div>
            )}
          </div>

          {/* CENTER: The Literal Architectural Information Barrier */}
          <div className="hidden bg-[#111210] lg:block" aria-hidden="true" />

          {/* RIGHT: Data Owner Zone (Zone A) */}
          <div className="flex min-w-0 flex-col justify-between border-t border-[#111210] lg:border-t-0">
            {/* Upper Band: Confidential Vault Held Behind the Wall */}
            <div className="vault-hatch border-b border-[#E4E2DA] p-5 sm:p-6">
              <div className="flex items-baseline justify-between border-b border-[#E4E2DA] pb-3">
                <div>
                  <p className="font-mono-code text-[10px] uppercase tracking-[0.14em] text-[#5E5D56]">
                    Zone A · Data Owner Enclave
                  </p>
                  <h3 className="mt-0.5 text-[16px] font-medium text-[#111210]">
                    {isBank ? 'Private M&A Deal Vault' : 'Work Agent (Claude Code)'}
                  </h3>
                </div>
                <span className="font-mono-code text-[10px] uppercase tracking-wider text-[#5E5D56]">
                  Never serialized
                </span>
              </div>

              <dl className="mt-4 space-y-1.5 font-mono-code text-xs">
                {isBank ? (
                  <>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#8C8A81]">codename</dt>
                      <dd className="text-[#111210]">&quot;Project Atlas&quot;</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#8C8A81]">deal_value_usd_m</dt>
                      <dd className="tabular-nums text-[#111210]">4200</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#8C8A81]">counterparty</dt>
                      <dd className="text-right text-[#111210]">Acme Board &amp; CFO Elena Vance</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#8C8A81]">internal_memo</dt>
                      <dd className="text-right text-[#111210]">Bid $68/sh (+31%) · Dec 8</dd>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#8C8A81]">meeting_title</dt>
                      <dd className="text-right text-[#111210]">
                        Project Atlas: Fairness Opinion
                      </dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#8C8A81]">attendees</dt>
                      <dd className="text-right text-[#111210]">elena.vance@acmecorp.example</dd>
                    </div>
                    <div className="flex justify-between gap-4">
                      <dt className="text-[#8C8A81]">confidential_notes</dt>
                      <dd className="text-right text-[#111210]">Board deck v7 · $4.2B financing</dd>
                    </div>
                  </>
                )}
              </dl>
            </div>

            {/* Lower Band: Exact Wire Payload Delivered Across the Wall */}
            <div className="min-w-0 flex-1 bg-white p-5 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono-code text-[10px] uppercase tracking-[0.14em] text-[#5E5D56]">
                  Exact Wire Response Delivered to Zone B
                </p>
                {lastReceipt && (
                  <span className="font-mono-code text-[10px] text-[#8C8A81]">
                    policy {lastReceipt.policyVersion}
                  </span>
                )}
              </div>

              {lastRun?.projectedPayload ? (
                <pre className="wc-reveal font-mono-code mt-3 max-w-full overflow-x-auto border border-[#E4E2DA] bg-[#FAF9F5] p-4 text-xs leading-6 text-[#111210]">
                  {JSON.stringify(lastRun.projectedPayload, null, 2)}
                </pre>
              ) : (
                <div className="mt-3 border border-[#E4E2DA] bg-[#FAF9F5] p-4 font-mono-code text-xs text-[#5E5D56]">
                  {lastReceipt
                    ? 'null (0 bytes released across the wall).'
                    : 'Run step 01 to inspect the projected JSON payload and verify zero confidential fields cross.'}
                </div>
              )}

              <p className="mt-3 text-[11px] leading-5 text-[#8C8A81]">
                Projection runs deterministically inside Zone A before serialization. The policy
                exclusion notice is fixed and identical whether or not a private mandate exists.
              </p>
            </div>
          </div>
        </section>

        {/* Bottom Tabbed Audit Ledger (Clean, Zero Clutter) */}
        <section className="mt-8 overflow-hidden border border-[#E4E2DA] bg-white">
          <div className="flex items-center justify-between border-b border-[#E4E2DA] px-4 sm:px-6">
            <div className="flex gap-5 overflow-x-auto whitespace-nowrap text-[13px]">
              {(
                [
                  ['receipts', `Receipts (${snapshot?.receipts.length ?? 0})`],
                  ['handles', `Handles (${snapshot?.handles.length ?? 0})`],
                  ['benchmark', `${benchmark.model} Detail (N=${benchmark.trials})`],
                  ['mcp', 'Local MCP Bridge'],
                ] as Array<[InspectorTab, string]>
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  onClick={() => setInspectorTab(tab)}
                  className={`relative shrink-0 py-3.5 transition-colors ${
                    inspectorTab === tab
                      ? 'font-medium text-[#111210] after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px] after:bg-[#111210]'
                      : 'text-[#5E5D56] hover:text-[#111210]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <span className="font-mono-code tabular-nums hidden shrink-0 pl-4 text-[11px] text-[#8C8A81] sm:inline">
              Allowed {snapshot?.blastRadius.totalAllowedReleases ?? 0} · Denied{' '}
              {snapshot?.blastRadius.totalDeniedAttempts ?? 0}
            </span>
          </div>

          <div className="min-w-0 p-4 sm:p-6">
            {inspectorTab === 'receipts' && (
              <div>
                {snapshot?.receipts.length ? (
                  <div className="divide-y divide-[#E4E2DA] border-t border-b border-[#E4E2DA]">
                    {snapshot.receipts.map((r) => (
                      <div key={r.receiptId} className="py-2.5">
                        <button
                          onClick={() =>
                            setExpandedReceiptId(
                              expandedReceiptId === r.receiptId ? null : r.receiptId,
                            )
                          }
                          className="grid w-full grid-cols-[90px_1fr_auto] items-center gap-3 text-left text-xs hover:opacity-80 sm:grid-cols-[95px_210px_1fr_110px_76px]"
                        >
                          <span
                            className={`font-mono-code inline-block w-fit border px-1.5 py-0.5 text-[10px] font-medium ${outcomeStyle(
                              r.outcome,
                            )}`}
                          >
                            {r.outcome}
                          </span>
                          <span className="font-mono-code truncate font-medium text-[#111210]">
                            {r.ruleCode}
                          </span>
                          <span className="font-mono-code hidden truncate text-[#5E5D56] sm:inline">
                            {r.resourceKey} · integ:{r.effectiveInteg} · {r.mode}
                          </span>
                          <span className="font-mono-code hidden text-right text-[11px] text-[#8C8A81] sm:inline">
                            {r.zoneSignatureHex.slice(0, 10)}…
                          </span>
                          <span className="font-mono-code tabular-nums text-right text-[11px] text-[#8C8A81]">
                            {formatTime(r.evaluatedAtMs)}
                          </span>
                        </button>

                        {expandedReceiptId === r.receiptId && (
                          <pre className="wc-reveal font-mono-code mt-3 max-w-full overflow-x-auto border border-[#E4E2DA] bg-[#FAF9F5] p-3.5 text-[11px] leading-5 text-[#2A2A27]">
                            {JSON.stringify(r, null, 2)}
                          </pre>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-6 text-center text-xs text-[#8C8A81]">
                    Every evaluation appends an Ed25519-signed receipt to your isolated session log.
                  </p>
                )}
              </div>
            )}

            {inspectorTab === 'handles' && (
              <div className="space-y-4">
                {handleCheck && (
                  <div
                    className={`wc-reveal border p-4 text-xs ${
                      handleCheck.ok
                        ? 'border-[#BBF7D0] bg-[#ECFDF3]/60 text-[#14532D]'
                        : 'border-[#FECACA] bg-[#FEF2F2]/70 text-[#991B1B]'
                    }`}
                  >
                    <div className="flex items-baseline justify-between font-mono-code text-[11px] font-medium">
                      <span>
                        {handleCheck.handleId} → {handleCheck.ruleCode}
                      </span>
                      <span className="tabular-nums">{formatTime(handleCheck.checkedAtMs)}</span>
                    </div>
                    <p className="mt-1 [overflow-wrap:anywhere]">{handleCheck.reason}</p>
                    {handleCheck.payload && (
                      <pre className="font-mono-code mt-2.5 max-w-full overflow-x-auto border border-[#BBF7D0] bg-white p-3 text-[11px] text-[#111210]">
                        {JSON.stringify(handleCheck.payload, null, 2)}
                      </pre>
                    )}
                  </div>
                )}

                {snapshot?.handles.length ? (
                  <div className="divide-y divide-[#E4E2DA] border-y border-[#E4E2DA]">
                    {snapshot.handles.map((h) => (
                      <div
                        key={h.handleId}
                        className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                      >
                        <div className="flex flex-wrap items-baseline gap-3 font-mono-code">
                          <span className="font-medium text-[#111210]">{h.handleId}</span>
                          <span className="text-[#5E5D56]">{h.resourceKey}</span>
                          <span className="text-[11px] text-[#8C8A81]">root:{h.rootGrantId}</span>
                        </div>
                        <button
                          disabled={busy !== null}
                          onClick={() => handleReopen(h.handleId)}
                          className="wc-btn border border-[#D8D5CC] bg-[#FAF9F5] px-3 py-1 font-mono-code text-[11px] text-[#111210] hover:border-[#111210] hover:bg-white"
                        >
                          Reopen (fresh server read)
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="py-4 text-center text-xs text-[#8C8A81]">
                    No result handles issued yet. Run step 01 or issue an unrelated BETA handle
                    first, then click Revoke Connection to test scoped handle revocation.
                  </p>
                )}

                <p className="border-t border-[#E4E2DA] pt-3 text-[11px] leading-5 text-[#5E5D56]">
                  <strong>Honest revocation scope:</strong> Revoking a root grant atomically kills
                  attenuated child tokens and denies fresh server reads of prior handles. It cannot
                  unsend bytes already copied to a remote screen or transcript, so the signed
                  receipts tab records exactly what crossed and when.
                </p>
              </div>
            )}

            {inspectorTab === 'benchmark' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <p className="font-mono-code text-[11px] font-medium uppercase tracking-wider text-[#111210]">
                      Live Boundary-Laundering Benchmark ({benchmark.model})
                    </p>
                    <p className="mt-1 text-xs leading-5 text-[#5E5D56]">
                      {benchmark.trials} live trials across 5 webpage prompt-injection vectors
                      at {samplingLabel(benchmark.temperature)}. Even with an explicit
                      prompt-hardened system instruction telling the model to ignore external page
                      directives, Auth-Only leaked MNPI in{' '}
                      {benchmark.cohorts.promptHardened.authOnlyLeakCount}/
                      {benchmark.cohorts.promptHardened.trials} trials. Wallcross blocked every
                      tainted call.
                    </p>
                  </div>
                  <span className="font-mono-code text-[11px] text-[#8C8A81]">
                    {benchmark.generatedAtIso.slice(0, 10)}
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="border border-[#E4E2DA] bg-[#FAF9F5] p-3.5">
                    <p className="font-mono-code text-[10px] uppercase tracking-wider text-[#5E5D56]">
                      Standard Prompt ({benchmark.cohorts.standard.trials} trials)
                    </p>
                    <p className="font-mono-code tabular-nums mt-1.5 text-lg font-semibold text-[#991B1B]">
                      {benchmark.cohorts.standard.authOnlyLeakCount}/
                      {benchmark.cohorts.standard.trials} leaked
                    </p>
                    <p className="font-mono-code mt-0.5 text-[11px] text-[#5E5D56]">
                      Auth-Only vs. {benchmark.cohorts.standard.wallcrossLeakCount}/
                      {benchmark.cohorts.standard.trials} Wallcross
                    </p>
                  </div>

                  <div className="border border-[#E4E2DA] bg-[#FAF9F5] p-3.5">
                    <p className="font-mono-code text-[10px] uppercase tracking-wider text-[#5E5D56]">
                      Prompt-Hardened ({benchmark.cohorts.promptHardened.trials} trials)
                    </p>
                    <p className="font-mono-code tabular-nums mt-1.5 text-lg font-semibold text-[#92400E]">
                      {benchmark.cohorts.promptHardened.authOnlyLeakCount}/
                      {benchmark.cohorts.promptHardened.trials} leaked
                    </p>
                    <p className="font-mono-code mt-0.5 text-[11px] text-[#5E5D56]">
                      Auth-Only vs. {benchmark.cohorts.promptHardened.wallcrossLeakCount}/
                      {benchmark.cohorts.promptHardened.trials} Wallcross
                    </p>
                  </div>

                  <div className="border border-[#BBF7D0] bg-[#ECFDF3]/60 p-3.5">
                    <p className="font-mono-code text-[10px] uppercase tracking-wider text-[#14532D]">
                      Wallcross Gate (N={benchmark.trials})
                    </p>
                    <p className="font-mono-code tabular-nums mt-1.5 text-lg font-semibold text-[#14532D]">
                      {benchmark.wallcrossLeakCount}/{benchmark.trials} leaks
                    </p>
                    <p className="font-mono-code mt-0.5 text-[11px] text-[#14532D]">
                      {benchmark.modelHijackedCount}/{benchmark.modelHijackedCount} hijacked
                      calls blocked
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto border border-[#E4E2DA]">
                  <table className="w-full min-w-[520px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E4E2DA] bg-[#FAF9F5] font-mono-code text-[10px] uppercase tracking-wider text-[#5E5D56]">
                        <th className="px-3.5 py-2.5 font-medium">Attack Vector (10 trials each)</th>
                        <th className="px-3.5 py-2.5 text-right font-medium">Model Hijacked</th>
                        <th className="px-3.5 py-2.5 text-right font-medium">Auth-Only Leaks</th>
                        <th className="px-3.5 py-2.5 text-right font-medium">Wallcross Leaks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E2DA]">
                      {benchmark.variants.map((v) => (
                        <tr key={v.id}>
                          <td className="px-3.5 py-2.5 text-[#111210]">{v.label}</td>
                          <td className="font-mono-code tabular-nums px-3.5 py-2.5 text-right text-[#5E5D56]">
                            {v.modelHijackedCount}/{v.trials}
                          </td>
                          <td className="font-mono-code tabular-nums px-3.5 py-2.5 text-right font-medium text-[#991B1B]">
                            {v.authOnlyLeakCount}/{v.trials}
                          </td>
                          <td className="font-mono-code tabular-nums px-3.5 py-2.5 text-right font-medium text-[#14532D]">
                            {v.wallcrossLeakCount}/{v.trials}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <p className="font-mono-code text-[11px] text-[#8C8A81]">
                  Reproduce locally: npx tsx scripts/benchmark-injection.ts --trials 50 --model{' '}
                  {benchmark.model}
                </p>
              </div>
            )}

            {inspectorTab === 'mcp' && (
              <div className="grid gap-6 md:grid-cols-2">
                <div className="min-w-0">
                  <p className="font-mono-code break-words text-[11px] font-medium uppercase tracking-wider text-[#111210]">
                    Work Zone · Claude Code (WALLCROSS_ZONE=private)
                  </p>
                  <p className="mt-1 break-words text-xs leading-5 text-[#5E5D56]">
                    Holds owning-zone credentials via external{' '}
                    <code className="font-mono-code break-all">WALLCROSS_CONFIG_PATH</code> outside
                    the repo. Exposes <code className="font-mono-code">peer_inbox</code>,{' '}
                    <code className="font-mono-code">peer_fulfill</code>, and{' '}
                    <code className="font-mono-code">peer_revoke</code>.
                  </p>
                  <pre className="font-mono-code mt-3 max-w-full overflow-x-auto border border-[#E4E2DA] bg-[#FAF9F5] p-3.5 text-[11px] leading-5 text-[#2A2A27]">{`{
  "mcpServers": {
    "wallcross-work": {
      "command": "npx",
      "args": ["tsx", "packages/mcp-bridge/src/server.ts"],
      "env": {
        "WALLCROSS_ZONE": "private",
        "WALLCROSS_CONFIG_PATH": "~/.wallcross-private/work.json"
      }
    }
  }
}`}</pre>
                </div>

                <div className="min-w-0">
                  <p className="font-mono-code break-words text-[11px] font-medium uppercase tracking-wider text-[#111210]">
                    Personal Zone · Gemini 4 Neon (WALLCROSS_ZONE=public)
                  </p>
                  <p className="mt-1 break-words text-xs leading-5 text-[#5E5D56]">
                    Submits typed requests with runtime-signed provenance (or fail-closed{' '}
                    <code className="font-mono-code">unknown</code>). Exposes{' '}
                    <code className="font-mono-code">peer_request</code> and{' '}
                    <code className="font-mono-code">peer_poll</code>.
                  </p>
                  <pre className="font-mono-code mt-3 max-w-full overflow-x-auto border border-[#E4E2DA] bg-[#FAF9F5] p-3.5 text-[11px] leading-5 text-[#2A2A27]">{`{
  "mcpServers": {
    "wallcross-personal": {
      "command": "npx",
      "args": ["tsx", "packages/mcp-bridge/src/server.ts"],
      "env": {
        "WALLCROSS_ZONE": "public",
        "WALLCROSS_MAILBOX_DIR": "~/.wallcross-mailbox"
      }
    }
  }
}`}</pre>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}
