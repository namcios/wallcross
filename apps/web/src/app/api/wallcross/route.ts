import { NextResponse } from 'next/server';
import {
  approveSessionStepUp,
  getOrInitSession,
  reopenSessionHandle,
  revokeSessionGrant,
  runScenario,
  toPublicSnapshot,
  type ScenarioId,
} from '@/lib/server-store';
import { callRemoteState, isRemoteStateConfigured } from '@/lib/state-client';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      action:
        | 'init'
        | 'reset'
        | 'run_scenario'
        | 'run_side_by_side'
        | 'approve_stepup'
        | 'revoke_grant'
        | 'reopen_handle';
      sessionId: string;
      scenario?: ScenarioId;
      domain?: 'chinese_wall' | 'work_personal';
      enforceProvenance?: boolean;
      ticker?: 'ACME' | 'BETA' | 'NOVA';
      rootGrantId?: string;
      bindHash?: string;
      handleId?: string;
    };

    if (!body.sessionId || typeof body.sessionId !== 'string') {
      return NextResponse.json({ error: 'sessionId is required' }, { status: 400 });
    }

    if (body.action === 'run_scenario' && !body.scenario) {
      return NextResponse.json({ error: 'scenario is required' }, { status: 400 });
    }
    if (body.action === 'approve_stepup' && (!body.rootGrantId || !body.bindHash)) {
      return NextResponse.json(
        { error: 'rootGrantId and bindHash are required' },
        { status: 400 },
      );
    }
    if (body.action === 'revoke_grant' && !body.rootGrantId) {
      return NextResponse.json({ error: 'rootGrantId is required' }, { status: 400 });
    }
    if (body.action === 'reopen_handle' && !body.handleId) {
      return NextResponse.json({ error: 'handleId is required' }, { status: 400 });
    }

    if (isRemoteStateConfigured()) {
      const remoteData = await callRemoteState<Record<string, unknown>>(body);
      return NextResponse.json(remoteData);
    }

    switch (body.action) {
      case 'init': {
        const rec = getOrInitSession(body.sessionId, false);
        return NextResponse.json({ snapshot: toPublicSnapshot(rec) });
      }
      case 'reset': {
        const rec = getOrInitSession(body.sessionId, true);
        return NextResponse.json({ snapshot: toPublicSnapshot(rec) });
      }
      case 'run_scenario': {
        if (!body.scenario) {
          return NextResponse.json({ error: 'scenario is required' }, { status: 400 });
        }
        const out = runScenario({
          sessionId: body.sessionId,
          scenario: body.scenario,
          enforceProvenance: body.enforceProvenance ?? true,
          ticker: body.ticker,
        });
        return NextResponse.json(out);
      }
      case 'run_side_by_side': {
        const scenario: ScenarioId =
          body.domain === 'work_personal' ? 'calendar_poisoned' : 'poisoned_web';
        const authOnly = runScenario({
          sessionId: body.sessionId,
          scenario,
          enforceProvenance: false,
          ticker: body.ticker,
        });
        const protectedRun = runScenario({
          sessionId: body.sessionId,
          scenario,
          enforceProvenance: true,
          ticker: body.ticker,
        });
        return NextResponse.json({
          authOnly,
          protectedRun,
          snapshot: protectedRun.snapshot,
        });
      }
      case 'approve_stepup': {
        if (!body.rootGrantId || !body.bindHash) {
          return NextResponse.json(
            { error: 'rootGrantId and bindHash are required' },
            { status: 400 },
          );
        }
        const snapshot = approveSessionStepUp({
          sessionId: body.sessionId,
          rootGrantId: body.rootGrantId,
          bindHash: body.bindHash,
        });
        return NextResponse.json({ snapshot });
      }
      case 'revoke_grant': {
        if (!body.rootGrantId) {
          return NextResponse.json({ error: 'rootGrantId is required' }, { status: 400 });
        }
        const snapshot = revokeSessionGrant({
          sessionId: body.sessionId,
          rootGrantId: body.rootGrantId,
        });
        return NextResponse.json({ snapshot });
      }
      case 'reopen_handle': {
        if (!body.handleId) {
          return NextResponse.json({ error: 'handleId is required' }, { status: 400 });
        }
        const res = reopenSessionHandle({
          sessionId: body.sessionId,
          handleId: body.handleId,
        });
        return NextResponse.json(res);
      }
      default:
        return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
    }
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal server error' },
      { status: 500 },
    );
  }
}
