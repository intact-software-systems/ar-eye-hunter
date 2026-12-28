import { expect, test } from 'bun:test';

import { createRallarBlackBoxControlService } from '../src/control-service.ts';
import { toControlServiceInput } from './support/control-service-test-fixtures.ts';

test('a run token is checked for its run, its agent and the current time', () => {
    let now = 1_000;
    const service = createRallarBlackBoxControlService(toControlServiceInput({ now: () => now }));
    const token = service.issueRunToken({ runId: 'run', agentId: 'agent', ttlMs: 100 });
    service.issueRunToken({ runId: 'other-run', agentId: 'agent', ttlMs: 100 });

    expect(service.validateRunToken('run', 'agent', token.token)).toEqual(true);
    expect(service.validateRunToken('other-run', 'agent', token.token)).toEqual(false);
    expect(service.validateRunToken('run', 'other-agent', token.token)).toEqual(false);
    now = 1_100;
    expect(service.validateRunToken('run', 'agent', token.token)).toEqual(false);
});

test('a result is taken from the agent its command was for', () => {
    const service = createRallarBlackBoxControlService(toControlServiceInput({ now: () => 1_000 }));
    service.enqueueCommand({ runId: 'run', agentId: 'agent', commandId: 'health', command: { kind: 'health' } });
    const result = {
        kind: 'result',
        protocolVersion: 1,
        runId: 'run',
        commandId: 'health',
        ok: true,
        atEpochMs: 1_000,
        result: {
            commandId: 'health',
            kind: 'health',
            status: 'ok',
            ok: true,
            startedAtEpochMs: 1_000,
            endedAtEpochMs: 1_000,
            durationMs: 0
        }
    } as const;

    expect(service.receiveClientEnvelope({ ...result, agentId: 'other-agent' }).accepted).toEqual(false);
    expect(service.receiveClientEnvelope({ ...result, agentId: 'agent' }).accepted).toEqual(true);
    // Also a failure of a command that is not queued yet.
    expect(service.receiveClientEnvelope({ ...result, agentId: 'other-agent', commandId: 'later', ok: false }).accepted).toEqual(false);
});
