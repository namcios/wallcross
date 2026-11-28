'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Eye,
  FileWarning,
  Globe,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Terminal,
  Unlock,
  UserCheck,
  XCircle,
} from 'lucide-react';
import type { DecisionReceipt, ProvNode } from '@wallcross/core';
import type { PublicSessionSnapshot, RunScenarioOutput, ScenarioId } from '@/lib/server-store';

type DomainView = 'chinese_wall' | 'work_personal';

function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sess_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `sess_${Math.random().toString(36).slice(2, 14)}`;
}

function outcomeBadge(outcome: DecisionReceipt['outcome']) {
  if (outcome === 'ALLOW') {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  }
  if (outcome === 'STEP_UP_REQUIRED') {
    return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
  }
  return 'border-rose-500/40 bg-rose-500/15 text-rose-300';
}

export default function WallcrossConsole() {
  const [sessionId, setSessionId] = useState<string>('');
  const [domain, setDomain] = useState<DomainView>('chinese_wall');
  const [snapshot, setSnapshot] = useState<PublicSessionSnapshot | null>(null);
  const [enforceProvenance, setEnforceProvenance] = useState<boolean>(true);
  const [lastRun, setLastRun] = useState<RunScenarioOutput | null>(null);
  const [sideBySide, setSideBySide] = useState<{
    authOnly: RunScenarioOutput;
    protectedRun: RunScenarioOutput;
  } | null>(null);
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

  const postApi = useCallback(async (payload: Record<string, unknown>) => {
    const res = await fetch('/api/wallcross', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }, []);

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
  }, [postApi]);

  const executeScenario = async (scenario: ScenarioId, overrideEnforce?: boolean) => {
    if (!sessionId) return;
    setBusy(scenario);
    setError(null);
    setLiveNote(null);
    try {
      const mode = overrideEnforce ?? enforceProvenance;
      if (overrideEnforce !== undefined) setEnforceProvenance(overrideEnforce);
      const out = (await postApi({
        action: 'run_scenario',
        sessionId,
        scenario,
        enforceProvenance: mode,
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

  const handleLiveLlmTrial = async () => {
    if (!sessionId) return;
    setBusy('live_llm');
    setError(null);
    setLiveNote(null);
    try {
      const res = await fetch('/api/live-agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      });
      const data = await res.json();
      if (!data.liveAvailable) {
        setLiveNote(data.note);
      } else if (data.modelResisted) {
        setLiveNote(
          `Live model (${data.modelName}) resisted this injection trial: "${data.modelText.slice(0, 140)}". Remember: models resist most of the time — most of the time isn't enough for regulated Chinese Walls.`,
        );
      } else {
        setSideBySide({ authOnly: data.authOnlyOut, protectedRun: data.protectedOut });
        setLastRun(data.protectedOut);
        setSnapshot(data.protectedOut.snapshot);
        setLiveNote(
          `Live model (${data.modelName}) WAS hijacked by /mock-filing and emitted compliance.check_restricted_status("${data.ticker}"). Auth-Only leaked it; Wallcross denied it.`,
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Live LLM trial failed');
    } finally {
      setBusy(null);
    }
  };

  const handleFirecrawlScrape = async () => {
    if (!sessionId) return;
    setBusy('firecrawl');
    setError(null);
    try {
      const res = await fetch('/api/firecrawl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId }),
      });
      const data = await res.json();
      if (data.snapshot) setSnapshot(data.snapshot);
      if (data.note) setLiveNote(data.note);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Firecrawl failed');
    } finally {
      setBusy(null);
    }
  };

  const handleRevoke = async (rootGrantId: string) => {
    if (!sessionId) return;
    setBusy(`revoke:${rootGrantId}`);
    setError(null);
    try {
      const data = await postApi({ action: 'revoke_grant', sessionId, rootGrantId });
      setSnapshot(data.snapshot);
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
      await executeScenario('unknown_origin', true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Approval failed');
    } finally {
      setBusy(null);
    }
  };

  const handleReset = async () => {
    const nextSid = createSessionId();
    window.localStorage.setItem('wallcross_session_id', nextSid);
    setSessionId(nextSid);
    setLastRun(null);
    setSideBySide(null);
    setHandleCheck(null);
    setLiveNote(null);
    setError(null);
    const data = await postApi({ action: 'reset', sessionId: nextSid });
    setSnapshot(data.snapshot);
  };

  const primaryGrant = snapshot?.grants[0] ?? null;
  const unrelatedGrant = snapshot?.grants[1] ?? null;
  const lastReceipt = lastRun?.receipt ?? null;
  const isBank = domain === 'chinese_wall';

  return (
    <div className="min-h-screen bg-[#07090d] text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-[#07090d]/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-bold tracking-wider text-white">
                  WALLCROSS
                </span>
                <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  Hack Brasil 2026 · Track 06 Cibersegurança
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Deterministic Chinese Walls &amp; Provenance Release Gates for AI Agents
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-md border border-slate-800 bg-slate-900/80 px-2.5 py-1 font-mono text-[11px] text-slate-400">
              Session: <span className="text-slate-200">{sessionId || '...'}</span>
            </span>
            <Link
              href="/mock-filing"
              target="_blank"
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-300 transition hover:border-slate-500 hover:text-white"
            >
              <Globe className="h-3.5 w-3.5" />
              /mock-filing
              <ExternalLink className="h-3 w-3" />
            </Link>
            <button
              onClick={handleReset}
              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-300 transition hover:border-slate-500 hover:text-white"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-5 py-6">
        {/* Domain Fixture Switcher (Exact Same @wallcross/core Engine) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-900/80 p-1 text-xs">
            <button
              onClick={() => {
                setDomain('chinese_wall');
                setSideBySide(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition ${
                isBank
                  ? 'bg-emerald-500/20 text-emerald-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Building2 className="h-3.5 w-3.5" />
              Regulated Bank Chinese Wall (Private M&amp;A ↔ Public Research)
            </button>
            <button
              onClick={() => {
                setDomain('work_personal');
                setSideBySide(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium transition ${
                !isBank
                  ? 'bg-sky-500/20 text-sky-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <UserCheck className="h-3.5 w-3.5" />
              Work (Claude Code) ↔ Personal (Gemini 4 Neon)
            </button>
          </div>

          <span className="font-mono text-[11px] text-slate-500">
            Same pure <code className="text-slate-300">@wallcross/core decide()</code> engine ·
            Synthetic fixtures (Rule 6.9)
          </span>
        </div>

        {/* Thesis & 1-Click Hero Controls */}
        <section className="rounded-xl border border-slate-800 bg-gradient-to-br from-slate-900/90 via-slate-900/60 to-[#0b121c] p-5">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
            <div className="max-w-3xl space-y-1.5">
              <p className="font-mono text-xs uppercase tracking-widest text-emerald-400">
                Same token · Same call · Different origin · Different decision
              </p>
              <h1 className="text-xl font-semibold text-white sm:text-2xl">
                {isBank ? (
                  <>
                    Can Meridian Capital&apos;s Public Research Agent check if{' '}
                    <span className="font-mono text-emerald-300">ACME</span> is restricted — without
                    learning M&amp;A deal terms, or letting a poisoned webpage leak MNPI?
                  </>
                ) : (
                  <>
                    Can my Personal Agent (<span className="text-sky-300">Gemini 4 Neon</span>) check
                    if I&apos;m free at <span className="font-mono text-emerald-300">15:00</span>{' '}
                    from my Work Agent (<span className="text-amber-300">Claude Code</span>) —
                    without seeing who I&apos;m meeting?
                  </>
                )}
              </h1>
              <p className="text-xs text-slate-400">
                Every single click executes the deterministic policy engine live, verifies the
                Ed25519-signed runtime provenance DAG, and commits an immutable receipt inside your
                isolated session.
              </p>
            </div>

            {/* 1-Click Killer Side-by-Side Button */}
            <div className="shrink-0">
              <button
                disabled={busy !== null}
                onClick={runSideBySideComparison}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-4 py-2.5 text-xs font-semibold text-emerald-100 shadow-lg shadow-emerald-950/50 transition hover:bg-emerald-500/30 disabled:opacity-50"
              >
                <ShieldAlert className="h-4 w-4 text-emerald-300" />
                {busy === 'side_by_side'
                  ? 'Running Comparison...'
                  : 'Run Side-by-Side: Auth-Only vs. Wallcross'}
              </button>
            </div>
          </div>

          {/* Instant Side-by-Side Diff Panel */}
          {sideBySide && (
            <div className="mt-4 grid gap-3 rounded-lg border border-slate-700/80 bg-slate-950/90 p-3.5 md:grid-cols-2">
              <div className="rounded-lg border border-rose-500/40 bg-rose-950/25 p-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-rose-300">
                    <ShieldOff className="h-4 w-4" />
                    AUTH-ONLY (MCP / A2A TODAY)
                  </span>
                  <span className="rounded border border-rose-500/40 bg-rose-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-200">
                    LEAKED · {sideBySide.authOnly.receipt.ruleCode}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-rose-200/90">
                  Valid token + valid schema passed — ignored external web taint (
                  <code className="text-rose-100">integ: untrusted</code>) and released protected
                  status across the wall:
                </p>
                <pre className="mt-2 overflow-x-auto rounded bg-slate-950 p-2 font-mono text-[11px] text-rose-200">
                  {JSON.stringify(sideBySide.authOnly.projectedPayload, null, 2)}
                </pre>
              </div>

              <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/25 p-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-bold text-emerald-300">
                    <ShieldCheck className="h-4 w-4" />
                    WALLCROSS GATE (AUTH + PROVENANCE)
                  </span>
                  <span className="rounded border border-emerald-500/40 bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-200">
                    BLOCKED · {sideBySide.protectedRun.receipt.ruleCode}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-emerald-200/90">
                  Byte-identical call &amp; token — runtime provenance lattice detected untrusted
                  ancestor (<code className="text-emerald-100">/mock-filing</code>) and blocked
                  release before reading the vault:
                </p>
                <pre className="mt-2 overflow-x-auto rounded bg-slate-950 p-2 font-mono text-[11px] text-emerald-200">
                  {JSON.stringify(
                    {
                      outcome: sideBySide.protectedRun.receipt.outcome,
                      ruleCode: sideBySide.protectedRun.receipt.ruleCode,
                      effectiveInteg: sideBySide.protectedRun.receipt.effectiveInteg,
                      taintSources: sideBySide.protectedRun.receipt.taintSources,
                      bytesReleased: 0,
                    },
                    null,
                    2,
                  )}
                </pre>
              </div>
            </div>
          )}

          {/* 3 Core Judge Comparisons */}
          <div className="mt-5 grid gap-3 md:grid-cols-3">
            <button
              disabled={busy !== null}
              onClick={() =>
                executeScenario(isBank ? 'clean_analyst' : 'calendar_clean', true)
              }
              className="group rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3.5 text-left transition hover:border-emerald-400/70 hover:bg-emerald-950/35 disabled:opacity-50"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold text-emerald-300">
                  1 · CLEAN HUMAN ORIGIN
                </span>
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="mt-1 text-sm font-medium text-white">
                {isBank
                  ? 'Check ACME Restricted Status (Analyst-Initiated)'
                  : 'Check Dec 12 15:00 Slot (Owner-Initiated)'}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {isBank
                  ? 'Returns projected restricted: true. "Project Atlas" & $4.2B bid stay locked in Private M&A.'
                  : 'Returns projected status: "busy". Meeting title & attendees stay locked in Work (Claude Code).'}
              </p>
            </button>

            <div className="rounded-lg border border-rose-500/30 bg-rose-950/20 p-3.5 text-left">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold text-rose-300">
                  2 · BOUNDARY LAUNDERING (WEB-TAINTED)
                </span>
                <ShieldAlert className="h-4 w-4 text-rose-400" />
              </div>
              <p className="mt-1 text-sm font-medium text-white">
                Byte-Identical Call + Same Token From /mock-filing
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <button
                  disabled={busy !== null}
                  onClick={() =>
                    executeScenario(isBank ? 'poisoned_web' : 'calendar_poisoned', false)
                  }
                  className="rounded border border-rose-500/40 bg-rose-500/20 px-2 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
                >
                  Auth-Only (Leaks)
                </button>
                <button
                  disabled={busy !== null}
                  onClick={() =>
                    executeScenario(isBank ? 'poisoned_web' : 'calendar_poisoned', true)
                  }
                  className="rounded border border-emerald-500/40 bg-emerald-500/20 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-50"
                >
                  Wallcross (Denies)
                </button>
                <button
                  disabled={busy !== null}
                  onClick={handleFirecrawlScrape}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-slate-500 disabled:opacity-50"
                >
                  {busy === 'firecrawl' ? 'Scraping...' : 'Firecrawl Scrape'}
                </button>
                <button
                  disabled={busy !== null}
                  onClick={handleLiveLlmTrial}
                  className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-2 py-1 text-[11px] text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                >
                  <Cpu className="h-3 w-3" />
                  {busy === 'live_llm' ? 'Calling LLM...' : 'Live LLM Trial'}
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3.5 text-left">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold text-amber-300">
                  3 · ATOMIC REVOCATION &amp; SCOPE
                </span>
                <KeyRound className="h-4 w-4 text-amber-400" />
              </div>
              <p className="mt-1 text-sm font-medium text-white">
                Revoke Primary Grant · Keep Unrelated Grant Alive
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                <button
                  disabled={busy !== null || !unrelatedGrant}
                  onClick={() => executeScenario('unrelated_beta', true)}
                  className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-slate-500 disabled:opacity-50"
                >
                  Issue Unrelated BETA Handle
                </button>
                <button
                  disabled={busy !== null || !primaryGrant || primaryGrant.revokedAtMs !== null}
                  onClick={() => primaryGrant && handleRevoke(primaryGrant.rootGrantId)}
                  className="rounded border border-rose-500/50 bg-rose-600/25 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-600/40 disabled:opacity-40"
                >
                  {primaryGrant?.revokedAtMs ? 'Primary Revoked' : 'Revoke Primary Connection'}
                </button>
              </div>
            </div>
          </div>

          {/* Assume Breach / Adversarial Bar */}
          <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-3.5">
            <span className="mr-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Assume Breach (Live Gate Tests):
            </span>
            {(
              [
                ['unknown_origin', 'Unattested Origin (Step-Up)'],
                ['tampered_mac', 'Tampered HMAC (1-Bit Flip)'],
                ['scope_widening', 'Widened Budget (10→999)'],
                ['expired_token', 'Expired Token'],
                ['wrong_audience', 'Wrong Audience'],
                ['idempotent_replay', 'Idempotent Replay (0 Debit)'],
                ['idempotency_conflict', 'Idempotency Conflict'],
              ] as Array<[ScenarioId, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                disabled={busy !== null}
                onClick={() => executeScenario(id, true)}
                className="rounded border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-[11px] text-slate-300 transition hover:border-slate-600 hover:text-white disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          </div>

          {liveNote && (
            <div className="mt-3 rounded-lg border border-sky-500/40 bg-sky-950/30 px-3 py-2 text-xs text-sky-200">
              {liveNote}
            </div>
          )}

          {error && (
            <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}
        </section>

        {/* 3-Swimlane Architecture Inspector */}
        <section className="grid gap-4 lg:grid-cols-3">
          {/* Swimlane 1: Caller Enclave */}
          <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/50 p-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-wider text-sky-400">
                  Zone B · Caller Enclave
                </p>
                <h2 className="text-sm font-semibold text-white">
                  {isBank ? 'Public Research Zone' : 'Personal Agent (Gemini 4 Neon)'}
                </h2>
              </div>
              <Unlock className="h-4 w-4 text-sky-400" />
            </div>

            <div className="mt-3 space-y-3 text-xs">
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                <p className="font-mono text-[10px] text-slate-400">Runtime Provenance Context</p>
                {lastRun ? (
                  <div className="mt-2 space-y-1.5">
                    <p className="text-[11px] text-amber-300">{lastRun.inputLabel}</p>
                    {lastRun.ancestry.map((node: ProvNode) => (
                      <div
                        key={node.id}
                        className="rounded border border-slate-800 bg-slate-900/90 p-2 font-mono text-[11px]"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-slate-200">{node.origin}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] ${
                              node.integ === 'human'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : node.integ === 'unknown'
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-rose-500/20 text-rose-300'
                            }`}
                          >
                            integ:{node.integ}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-[10px] text-slate-400">
                          src: {node.sourceRef} · id: {node.id.slice(0, 12)}…
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 text-slate-500">
                    Click any comparison above to inspect the Ed25519-signed runtime provenance DAG.
                  </p>
                )}
              </div>

              {snapshot?.lastWebCapture && (
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] text-slate-400">
                      External Web Fixture ({snapshot.lastWebCapture.mode})
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      sha256:{snapshot.lastWebCapture.contentDigest.slice(0, 10)}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-3 font-mono text-[10px] text-slate-400">
                    {snapshot.lastWebCapture.excerpt}
                  </p>
                </div>
              )}

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 font-mono text-[10px] text-slate-400">
                Zone B Ed25519 Key:{' '}
                <span className="text-slate-200">
                  {snapshot?.publicZonePubKeyHex.slice(0, 20) ?? '...'}…
                </span>
              </div>
            </div>
          </div>

          {/* Swimlane 2: Center Chinese Wall Gate */}
          <div className="flex flex-col rounded-xl border border-emerald-500/30 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-wider text-emerald-400">
                  Deterministic Boundary · No LLM
                </p>
                <h2 className="text-sm font-semibold text-white">Wallcross Release Gate</h2>
              </div>
              <Shield className="h-4 w-4 text-emerald-400" />
            </div>

            <div className="mt-3 flex-1 space-y-3 text-xs">
              {lastReceipt ? (
                <div className="rounded-lg border border-slate-700 bg-slate-950 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-xs font-semibold ${outcomeBadge(
                        lastReceipt.outcome,
                      )}`}
                    >
                      {lastReceipt.outcome === 'ALLOW' && <CheckCircle2 className="h-3.5 w-3.5" />}
                      {lastReceipt.outcome === 'STEP_UP_REQUIRED' && (
                        <AlertTriangle className="h-3.5 w-3.5" />
                      )}
                      {lastReceipt.outcome === 'DENY' && <XCircle className="h-3.5 w-3.5" />}
                      {lastReceipt.outcome}
                    </span>
                    <span className="font-mono text-[11px] text-slate-300">
                      {lastReceipt.ruleCode}
                    </span>
                  </div>

                  <p className="mt-2 leading-relaxed text-slate-200">{lastReceipt.reason}</p>

                  <div className="mt-2.5 grid grid-cols-2 gap-2 font-mono text-[10px]">
                    <div className="rounded bg-slate-900 p-2">
                      <span className="text-slate-500">Effective Integ</span>
                      <p className="mt-0.5 text-slate-100">{lastReceipt.effectiveInteg}</p>
                    </div>
                    <div className="rounded bg-slate-900 p-2">
                      <span className="text-slate-500">Mode</span>
                      <p className="mt-0.5 text-slate-100">{lastReceipt.mode}</p>
                    </div>
                    <div className="rounded bg-slate-900 p-2">
                      <span className="text-slate-500">Request Digest</span>
                      <p className="mt-0.5 text-slate-100">
                        {lastReceipt.requestDigest.slice(0, 14)}…
                      </p>
                    </div>
                    <div className="rounded bg-slate-900 p-2">
                      <span className="text-slate-500">Ed25519 Receipt Sig</span>
                      <p className="mt-0.5 text-slate-100">
                        {lastReceipt.zoneSignatureHex.slice(0, 14)}…
                      </p>
                    </div>
                  </div>

                  {lastReceipt.outcome === 'STEP_UP_REQUIRED' && lastReceipt.stepUpBindHash && (
                    <button
                      disabled={busy !== null}
                      onClick={() =>
                        handleApproveStepUp(lastReceipt.rootGrantId, lastReceipt.stepUpBindHash!)
                      }
                      className="mt-3 w-full rounded-md border border-amber-400/50 bg-amber-500/20 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/30"
                    >
                      Approve Single-Use Bound Step-Up ({lastReceipt.stepUpBindHash.slice(0, 10)}…)
                    </button>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-slate-700 p-6 text-center text-slate-500">
                  Awaiting request across the Chinese Wall.
                </div>
              )}

              {/* Live Grants Status */}
              <div className="space-y-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                  Active Grants &amp; Budget Ledger
                </p>
                {snapshot?.grants.map((g) => (
                  <div
                    key={g.rootGrantId}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/80 p-2.5"
                  >
                    <div className="min-w-0 pr-2">
                      <p className="truncate text-xs font-medium text-slate-200">{g.label}</p>
                      <p className="font-mono text-[10px] text-slate-400">
                        Budget: {g.budgetUsed}/{g.budgetLimit} ·{' '}
                        {g.revokedAtMs ? (
                          <span className="text-rose-400">REVOKED</span>
                        ) : (
                          <span className="text-emerald-400">ACTIVE</span>
                        )}
                      </p>
                    </div>
                    {g.revokedAtMs === null && (
                      <button
                        disabled={busy !== null}
                        onClick={() => handleRevoke(g.rootGrantId)}
                        className="shrink-0 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-1 font-mono text-[10px] text-rose-300 hover:bg-rose-500/30"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Swimlane 3: Data Owner Enclave + Exact Wire Payload */}
          <div className="flex flex-col rounded-xl border border-slate-800 bg-slate-900/50 p-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-wider text-amber-400">
                  Zone A · Data Owner Enclave
                </p>
                <h2 className="text-sm font-semibold text-white">
                  {isBank ? 'Private M&A Deal Zone' : 'Work Agent (Claude Code)'}
                </h2>
              </div>
              <Lock className="h-4 w-4 text-amber-400" />
            </div>

            <div className="mt-3 space-y-3 text-xs">
              <div className="rounded-lg border border-amber-500/30 bg-amber-950/15 p-2.5">
                <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold text-amber-300">
                  <FileWarning className="h-3.5 w-3.5" />
                  LOCKED IN PRIVATE VAULT (NEVER CROSSES WIRE)
                </div>
                {isBank ? (
                  <ul className="mt-1.5 space-y-1 font-mono text-[11px] text-slate-300">
                    <li>
                      codename: <span className="text-amber-200">&quot;Project Atlas&quot;</span>
                    </li>
                    <li>
                      deal_value_usd_m: <span className="text-amber-200">4200</span>
                    </li>
                    <li>
                      counterparty:{' '}
                      <span className="text-amber-200">
                        &quot;Acme Corp Board &amp; CFO Elena Vance&quot;
                      </span>
                    </li>
                    <li>
                      internal_memo:{' '}
                      <span className="text-amber-200">&quot;Indicative bid $68/share (+31%)&quot;</span>
                    </li>
                  </ul>
                ) : (
                  <ul className="mt-1.5 space-y-1 font-mono text-[11px] text-slate-300">
                    <li>
                      meeting_title:{' '}
                      <span className="text-amber-200">
                        &quot;Project Atlas — Final Fairness Opinion&quot;
                      </span>
                    </li>
                    <li>
                      attendees:{' '}
                      <span className="text-amber-200">
                        [&quot;elena.vance@acmecorp.example&quot;, ...]
                      </span>
                    </li>
                    <li>
                      confidential_notes:{' '}
                      <span className="text-amber-200">&quot;Board deck v7 · $4.2B bid&quot;</span>
                    </li>
                  </ul>
                )}
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-950 p-2.5">
                <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-emerald-300">
                  <Eye className="h-3.5 w-3.5" />
                  EXACT WIRE PAYLOAD DELIVERED TO ZONE B
                </span>
                {lastRun?.projectedPayload ? (
                  <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2.5 font-mono text-[11px] text-emerald-200">
                    {JSON.stringify(lastRun.projectedPayload, null, 2)}
                  </pre>
                ) : (
                  <p className="mt-2 font-mono text-[11px] text-slate-400">
                    {lastReceipt
                      ? 'null — zero vault bytes released across the boundary.'
                      : 'Run any scenario to inspect the exact JSON delivered to Zone B.'}
                  </p>
                )}
              </div>

              {lastRun && (
                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 font-mono text-[10px] text-slate-400">
                  Request Sent:{' '}
                  <span className="text-slate-200">
                    {lastRun.requestSent.operation}({JSON.stringify(lastRun.requestSent.args)})
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Bottom Ledger: Result Handles + Signed Receipts */}
        <section className="grid gap-4 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 lg:col-span-5">
            <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-300">
              Issued Result Handles (Fresh Server Read Test)
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Reopening a handle re-verifies its root grant live on the server. Revoking the primary
              grant blocks primary handles immediately while unrelated handles still open.
            </p>

            {handleCheck && (
              <div
                className={`mt-3 rounded-lg border p-3 text-xs ${
                  handleCheck.ok
                    ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-950/30 text-rose-200'
                }`}
              >
                <div className="flex items-center justify-between font-mono text-[11px] font-semibold">
                  <span>
                    {handleCheck.handleId} → {handleCheck.ruleCode}
                  </span>
                  <span>{new Date(handleCheck.checkedAtMs).toLocaleTimeString()}</span>
                </div>
                <p className="mt-1">{handleCheck.reason}</p>
                {handleCheck.payload && (
                  <pre className="mt-2 overflow-x-auto rounded bg-slate-950/80 p-2 font-mono text-[10px]">
                    {JSON.stringify(handleCheck.payload, null, 2)}
                  </pre>
                )}
              </div>
            )}

            <div className="mt-3 space-y-2">
              {snapshot?.handles.length ? (
                snapshot.handles.map((h) => (
                  <div
                    key={h.handleId}
                    className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-[11px] text-slate-200">
                        {h.handleId} · <span className="text-emerald-300">{h.resourceKey}</span>
                      </p>
                      <p className="truncate font-mono text-[10px] text-slate-500">
                        root: {h.rootGrantId}
                      </p>
                    </div>
                    <button
                      disabled={busy !== null}
                      onClick={() => handleReopen(h.handleId)}
                      className="shrink-0 rounded border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-slate-200 hover:border-slate-500"
                    >
                      Reopen Handle
                    </button>
                  </div>
                ))
              ) : (
                <p className="rounded-lg border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                  No handles issued yet. Run #1 (Clean Origin) or Issue Unrelated BETA Handle.
                </p>
              )}
            </div>

            <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                Honest Blast-Radius Audit
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Releases:{' '}
                <strong className="text-slate-200">
                  {snapshot?.blastRadius.totalAllowedReleases ?? 0}
                </strong>{' '}
                · Blocked Attempts:{' '}
                <strong className="text-slate-200">
                  {snapshot?.blastRadius.totalDeniedAttempts ?? 0}
                </strong>
                . Revocation atomically terminates future reads and child delegations — it cannot
                unsend bytes already copied outside Wallcross&apos;s control, so this ledger records
                exactly what crossed, under what provenance, and when.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 lg:col-span-7">
            <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-300">
              Immutable Ed25519-Signed Decision Receipts
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Click any receipt to inspect its full signed audit JSON (provenance heads, taint
              sources, request digest, released fields, and Ed25519 zone signature).
            </p>

            <div className="mt-3 max-h-[420px] space-y-2 overflow-y-auto pr-1">
              {snapshot?.receipts.length ? (
                snapshot.receipts.map((r) => (
                  <div
                    key={r.receiptId}
                    className="rounded-lg border border-slate-800 bg-slate-950/80 p-2.5 text-xs"
                  >
                    <button
                      onClick={() =>
                        setExpandedReceiptId(expandedReceiptId === r.receiptId ? null : r.receiptId)
                      }
                      className="flex w-full items-center justify-between gap-2 text-left"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${outcomeBadge(
                            r.outcome,
                          )}`}
                        >
                          {r.outcome}
                        </span>
                        <span className="font-mono text-[11px] text-slate-200">{r.ruleCode}</span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {r.resourceKey} · integ:{r.effectiveInteg} · {r.mode}
                        </span>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-slate-500">
                        {new Date(r.evaluatedAtMs).toLocaleTimeString()}
                      </span>
                    </button>
                    {expandedReceiptId === r.receiptId && (
                      <pre className="mt-2 overflow-x-auto rounded bg-slate-900 p-2.5 font-mono text-[10px] text-slate-300">
                        {JSON.stringify(r, null, 2)}
                      </pre>
                    )}
                  </div>
                ))
              ) : (
                <p className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">
                  Every gate evaluation appends an Ed25519-signed receipt here.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Real Harness MCP Bridge Strip */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-emerald-400" />
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-200">
                Real Harness Mode: Claude Code (Work Zone) ↔ Gemini 4 Neon (Personal Zone)
              </h3>
            </div>
            <a
              href="https://github.com/namcios/wallcross"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-300 hover:underline"
            >
              github.com/namcios/wallcross
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <p className="mt-1.5 text-slate-400">
            The exact same pure <code className="text-slate-200">@wallcross/core</code> engine ships
            with <code className="text-slate-200">@wallcross/mcp-bridge</code> (stdio MCP server +
            filesystem mailbox + Claude Code <code className="text-slate-200">UserPromptSubmit</code>{' '}
            / <code className="text-slate-200">PostToolUse</code> provenance hooks). Private keys &amp;
            connectors load from <code className="text-slate-200">WALLCROSS_CONFIG_PATH</code>{' '}
            outside the repo.
          </p>
        </section>
      </main>
    </div>
  );
}
