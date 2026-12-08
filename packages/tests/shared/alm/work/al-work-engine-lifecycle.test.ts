import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { ALWorkLoop, type ALWorkLoopDependencies } from '@shared/alm/work/al-work-loop.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { createManualTimers } from '../../resilience/manual-timers.ts';
import { fakePort, toTestALWorkReadySelection } from './al-work-test-entries.ts';

afterEach(() => {
    vi.useRealTimers();
});

interface EngineLifecycleWorkLoopInput {
    readonly engine: InboxOutboxEngine;
    readonly ownsQueueEngine: boolean;
    readonly selectReady: ALWorkLoopDependencies['selectReady'];
}

function createEngineLifecycleWorkLoop(input: EngineLifecycleWorkLoopInput): ALWorkLoop {
    return new ALWorkLoop({
        timers: createManualTimers(0),
        workerId: 'engine-lifecycle-work',
        port: fakePort({ claims: [], onRelease: () => {} }),
        queueEngine: input.engine,
        ownsQueueEngine: input.ownsQueueEngine,
        clock: { nowMs: Date.now },
        pageSize: 16,
        readinessMemoryMs: 0,
        readNextReadyAtMs: async () => undefined,
        selectReady: input.selectReady,
        claimSuccessor: undefined,
        runClaim: async () => ({ status: 'completed' }),
        diagnostics: undefined
    });
}

it('a borrowed engine continues scheduling its other owner after work loop disposal', async () => {
    vi.useFakeTimers();
    const engine = new InboxOutboxEngine();
    const completed: string[] = [];
    let otherWorkDue = false;
    engine.includeTask('other-owner', {
        name: 'other-owner',
        maxConcurrency: () => 1,
        isWork: async () => otherWorkDue,
        runnable: async () => {
            otherWorkDue = false;
            completed.push('other-owner');
        },
        ongoingTasks: []
    });
    const workLoop = createEngineLifecycleWorkLoop({
        engine,
        ownsQueueEngine: false,
        selectReady: async () => toTestALWorkReadySelection([])
    });
    try {
        await workLoop.ready();
        engine.start();
        await vi.advanceTimersByTimeAsync(0);
        await workLoop.dispose();
        otherWorkDue = true;
        engine.wake();
        await vi.advanceTimersByTimeAsync(0);

        expect(completed).toEqual(['other-owner']);
    }
    finally {
        await Promise.all([workLoop.dispose(), engine.stop()]);
    }
});

it('an owned engine stays stopped when disposal lands during gated bootstrap', async () => {
    vi.useFakeTimers();
    const engine = new InboxOutboxEngine();
    const selectionEntered = Promise.withResolvers<void>();
    const selectionAllowed = Promise.withResolvers<void>();
    const completed: string[] = [];
    engine.includeTask('other-owner', {
        name: 'other-owner',
        maxConcurrency: () => 1,
        isWork: async () => true,
        runnable: async () => {
            completed.push('unexpected-restart');
        },
        ongoingTasks: []
    });
    const workLoop = createEngineLifecycleWorkLoop({
        engine,
        ownsQueueEngine: true,
        selectReady: async () => {
            selectionEntered.resolve();
            await selectionAllowed.promise;
            return toTestALWorkReadySelection([]);
        }
    });
    const bootstrap = workLoop.ready();
    await selectionEntered.promise;
    const disposal = workLoop.dispose();
    try {
        selectionAllowed.resolve();
        await Promise.all([bootstrap, disposal]);
        await vi.advanceTimersByTimeAsync(0);

        expect(completed).toEqual([]);
    }
    finally {
        selectionAllowed.resolve();
        await Promise.all([bootstrap, disposal, workLoop.dispose(), engine.stop()]);
    }
});
