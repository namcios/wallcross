import { guardedPost, parseWallcrossRequest } from '../../../lib/request-guard';
import {
  approveSessionStepUp,
  getOrInitSession,
  reopenSessionHandle,
  revokeSessionGrant,
  runScenario,
  toPublicSnapshot,
} from '../../../lib/server-store';
import { callRemoteState, isRemoteStateConfigured } from '../../../lib/state-client';

export const dynamic = 'force-dynamic';

export const POST = guardedPost('wallcross', parseWallcrossRequest, async (command) => {
  if (isRemoteStateConfigured()) return callRemoteState(command);

  const { sessionId } = command;
  switch (command.action) {
    case 'init':
    case 'reset':
      return {
        snapshot: toPublicSnapshot(getOrInitSession(sessionId, command.action === 'reset')),
      };
    case 'run_scenario':
      return runScenario({
        sessionId,
        scenario: command.scenario,
        enforceProvenance: command.enforceProvenance ?? true,
        ticker: command.ticker,
      });
    case 'run_side_by_side': {
      const scenario = command.domain === 'work_personal' ? 'calendar_poisoned' : 'poisoned_web';
      const authOnly = runScenario({
        sessionId,
        scenario,
        enforceProvenance: false,
        ticker: command.ticker,
      });
      const protectedRun = runScenario({
        sessionId,
        scenario,
        enforceProvenance: true,
        ticker: command.ticker,
      });
      return { authOnly, protectedRun, snapshot: protectedRun.snapshot };
    }
    case 'approve_stepup':
      return { snapshot: approveSessionStepUp(command) };
    case 'revoke_grant':
      return { snapshot: revokeSessionGrant(command) };
    case 'reopen_handle':
      return reopenSessionHandle(command);
  }
});
