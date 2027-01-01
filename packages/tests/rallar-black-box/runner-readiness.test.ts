import { describe, expect, it } from 'vitest';
import { toRunnerFriendlyControlFailureMessage } from '../../../apps/rallar-black-box/src/legacy/runner/shared/to-runner-friendly-control-failure-message.ts';
import { runnerDisabledReason, runnerFriendlyErrorMessage, runnerReadinessStatus } from '../../../apps/rallar-black-box/src/runner-readiness.ts';

describe('runner readiness', () => {
    it('allows local runs before distributed agents are connected', () => {
        const readiness = runnerReadinessStatus({
            apiStatus: 'online',
            authenticated: true,
            groupId: 'bb-group',
            controlStatus: 'offline',
            controlRunId: '',
            connectedAgentCount: 0,
            targetableAgentCount: 0
        });

        expect(readiness.canRunLocal).toBe(true);
        expect(readiness.canRunDistributed).toBe(false);
        expect(readiness.primaryMessage).toBe(
            'Ready to run in this browser. Distributed: Control server offline'
        );
        expect(runnerDisabledReason(readiness, 'local-browser')).toBeUndefined();
        expect(runnerDisabledReason(readiness, 'connected-agents')).toBe('Control server offline');
    });

    it('blocks local and distributed runs on auth, API, or recipe prerequisites', () => {
        const readiness = runnerReadinessStatus({
            apiStatus: 'offline',
            authenticated: false,
            groupId: '',
            controlStatus: 'online',
            controlRunId: 'run-1',
            connectedAgentCount: 2,
            targetableAgentCount: 2,
            recipePrerequisiteIssues: ['Recipe JSON is not bundled.']
        });

        expect(readiness.canRunLocal).toBe(false);
        expect(readiness.canRunDistributed).toBe(false);
        expect(readiness.localBlockers).toContain('API is offline');
        expect(readiness.localBlockers).toContain('Login required');
        expect(readiness.localBlockers).toContain('Current group missing');
        expect(readiness.localBlockers).toContain('Recipe JSON is not bundled.');
    });

    it('rewrites vague network errors into actionable service guidance', () => {
        expect(runnerFriendlyErrorMessage('Failed to fetch')).toContain('Service is offline');
        expect(runnerFriendlyErrorMessage('401 Unauthorized')).toContain('Log in again');
    });

    it('rewrites a control failure value through the same guidance the thrown error used', () => {
        expect(
            toRunnerFriendlyControlFailureMessage({
                kind: 'http',
                status: 401,
                statusText: 'Unauthorized',
                message: 'Control server request failed: 401 Unauthorized'
            })
        ).toBe('Authentication failed. Log in again and retry the recipe.');
        expect(
            toRunnerFriendlyControlFailureMessage({
                kind: 'http',
                status: 403,
                statusText: 'Forbidden',
                message: 'Control server request failed: 403 Forbidden'
            })
        ).toBe('The current user is not allowed to run this action.');
    });

    it('keeps a control failure the readiness vocabulary does not name, and names an absent one', () => {
        expect(
            toRunnerFriendlyControlFailureMessage({
                kind: 'transfer-limit',
                maxBytes: 64,
                message: 'Control artifact response exceeds the 64-byte transfer limit.'
            })
        ).toBe('Control artifact response exceeds the 64-byte transfer limit.');
        expect(toRunnerFriendlyControlFailureMessage(undefined)).toBe(
            'The control server request failed.'
        );
    });

    it('shows empty TURN/STUN as a warning without blocking recipe actions', () => {
        const readiness = runnerReadinessStatus({
            apiStatus: 'online',
            authenticated: true,
            groupId: 'bb-group',
            controlStatus: 'online',
            controlRunId: 'run-1',
            connectedAgentCount: 1,
            targetableAgentCount: 1,
            turnStatus: 'empty'
        });

        expect(readiness.canRunLocal).toBe(true);
        expect(readiness.canRunDistributed).toBe(true);
        expect(runnerDisabledReason(readiness, 'local-browser')).toBeUndefined();
        expect(runnerDisabledReason(readiness, 'connected-agents')).toBeUndefined();
        expect(readiness.checks).toContainEqual(expect.objectContaining({
            id: 'turn',
            status: 'warning',
            message: 'No TURN/STUN servers returned. Cross-region WebRTC may fail; configure a TURN provider.',
            action: 'Set the TURN secrets of Cloudflare or Metered and restart API-v1 before cross-region RTC tests.'
        }));
    });

    it('shows TURN endpoint failures as warnings without blocking recipe actions', () => {
        const readiness = runnerReadinessStatus({
            apiStatus: 'online',
            authenticated: true,
            groupId: 'bb-group',
            controlStatus: 'online',
            controlRunId: 'run-1',
            connectedAgentCount: 1,
            targetableAgentCount: 1,
            turnStatus: 'error',
            turnDetail: 'HTTP 502'
        });

        expect(readiness.canRunLocal).toBe(true);
        expect(readiness.canRunDistributed).toBe(true);
        expect(readiness.checks).toContainEqual(expect.objectContaining({
            id: 'turn',
            status: 'warning',
            message: 'TURN/STUN check failed: HTTP 502',
            action: 'Check login, API URL, CORS, or the TURN provider configuration.'
        }));
    });
});
