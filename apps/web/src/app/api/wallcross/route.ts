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

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      action:
        | 'init'
        | 'reset'
        | 'run_scenario'
        | 'approve_stepup'
        | 'revoke_grant'
        | 'reopen_handle';
      sessionId: string;
      scenario?: ScenarioId;
      enforceProvenance?: boolean;
      ticker?: 'ACME' | 'BETA' | 'NOVA';
      rootGrantId?: string;
      bindHash?: string;
      handleId?: string;
    };

    if (!body.sessionId || typeof body.sessionId !== 'string') {
      return NextResponse.json({ error: 'sessionId is required' }, { status: 400 });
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
