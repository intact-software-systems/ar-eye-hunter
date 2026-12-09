import '../../../setup-browser-indexeddb.ts';

import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { createDefaultIndexedDbALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { toALInboundWorkType } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { toALOutboundWorkType } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import {
    ALWAYS_OWNED_AL_DURABLE_WORK,
    type ALDurableWorkOwnership
} from '@shared/alm/work/al-durable-work-ownership.ts';
import {
    AL_WORK_READINESS_MEMORY_MS,
    ALWorkLoop,
    type ALWorkDiagnostics,
    type ALWorkReadinessProbeDiagnostics
} from '@shared/alm/work/al-work-loop.ts';
import type { ALWorkCommittedRows } from '@shared/alm/work/al-work-readiness-memory.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';

import { createManualTimers } from '../../resilience/manual-timers.ts';
import {
    createInboundTestMessage,
    createInboundTestRuntime,
    INBOUND_TEST_SOURCE
} from '../inbound-runtime-test-fixture.ts';
import type { InboundTestRuntime } from '../inbound-runtime-test-fixture.ts';
import { createOutboundMessage } from '../outbound-runtime-test-fixture.ts';
import {
    createOutboundTestSession,
    createSessionOutboundTestRuntime,
    createTestDurableWorkOwnership,
    type TestDurableWorkOwnership
} from '../session-outbound-test-runtime.ts';
import {
    collectProbe,
    fakePort,
    toFakeALWorkKey,
    toTestALWorkReadySelection
} from './al-work-test-entries.ts';

const WORK_TYPE = 'AL_TEST';
const COMMITTED_W1: ALWorkCommittedRows = { dueByMs: 1_000, writtenKeys: [toFakeALWorkKey('w-1')] };

afterEach(() => {
    vi.restoreAllMocks();
});

describe('ALWorkLoop under a session ownership', () => {
    it('registers no engine task, runs no batch and announces its commits while another runtime owns the work', async () => {
        const fixture = createOwnedWorkLoop(createTestDurableWorkOwnership(false));

        await fixture.workLoop.ready();
        fixture.workLoop.committed(COMMITTED_W1);
        fixture.engine.wakeAfterExternalWrite(new Set([WORK_TYPE]));
        await fixture.engine.runOnce();

        expect(fixture.released).toEqual([]);
        expect(fixture.probes).toEqual([]);
        expect(fixture.ownership.announced).toEqual([{ workType: WORK_TYPE, rows: COMMITTED_W1 }]);
    });

    it('registers its task and runs the bootstrap batch once when ownership turns true', async () => {
        const fixture = createOwnedWorkLoop(createTestDurableWorkOwnership(false));
        await fixture.workLoop.ready();

        fixture.ownership.take();

        await vi.waitFor(() => expect(fixture.released).toEqual(['w-1:completed']));
        await fixture.workLoop.ready();
        expect(fixture.batchCount()).toBe(1);
        // The task now answers the engine's rounds, and an external write reaches its memory.
        await fixture.engine.runOnce();
        fixture.engine.wakeAfterExternalWrite(new Set([WORK_TYPE]));
        await fixture.engine.runOnce();
        expect(fixture.probes.map((probe) => probe.cause)).toEqual(['no-memory', 'external-wake']);
        // An owner runs its own commits and announces none.
        fixture.workLoop.committed(COMMITTED_W1);
        expect(fixture.ownership.announced).toEqual([]);
    });

    it('takes nothing over once disposed', async () => {
        const fixture = createOwnedWorkLoop(createTestDurableWorkOwnership(false));

        await fixture.workLoop.dispose();
        fixture.ownership.take();
        await fixture.ownership.owned.whenIdle();
        await fixture.engine.runOnce();

        expect(fixture.released).toEqual([]);
        expect(fixture.probes).toEqual([]);
    });

    it('owns its work from construction under the always-owned value, as without one', async () => {
        const fixture = createOwnedWorkLoop(ALWAYS_OWNED_AL_DURABLE_WORK);

        await fixture.engine.runOnce();

        expect(fixture.probes.map((probe) => probe.cause)).toEqual(['no-memory']);
    });
});

describe('two outbound runtimes of one session store', () => {
    it('admits a durable send where the work is not owned, and the owner sends it once on the announced commit', async () => {
        const session = createOutboundTestSession();
        const owner = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true));
        const other = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(false));

        const admitted = await other.runtime.enqueueIfAbsent(createOutboundMessage('durable-1'));
        await other.engine.runOnce();

        expect(admitted.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(other.sent).toEqual([]);
        expect(other.readDurableProbes()).toEqual([]);
        expect(other.ownership.announced).toEqual([
            {
                workType: toALOutboundWorkType(other.namespace),
                rows: { dueByMs: expect.any(Number), writtenKeys: [expect.any(String)] }
            }
        ]);

        // The session channel relays the announcement; here it is handed to the owner directly.
        other.ownership.announced.forEach((commit) => owner.ownership.deliver(commit));

        await vi.waitFor(() => expect(owner.sent).toEqual(['durable-1']));
        expect(other.sent).toEqual([]);
    });

    it.each([
        ['held until the send is observed', false],
        ['released', true]
    ])('takes over: registers the durable task, and its bootstrap sends the row and reports restored (batch %s)', async (_name, released) => {
        const session = createOutboundTestSession();
        const previous = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(true));
        await previous.runtime.ready();
        await previous.runtime.dispose();
        const sendGate = Promise.withResolvers<void>();
        if (released) {
            sendGate.resolve();
        }
        const other = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(false), {
            sendGate: sendGate.promise
        });
        await other.runtime.enqueueIfAbsent(createOutboundMessage('durable-1'));

        other.ownership.take();

        try {
            await vi.waitFor(() => expect(other.sent).toEqual(['durable-1']));
        }
        finally {
            // A held batch never ends, so the runtime's disposal would wait on it past a failed wait.
            sendGate.resolve();
        }
        // The send lands mid-batch, and a running batch answers the engine's round without a probe: the round waits
        // for the bootstrap batch to end.
        await other.runtime.ready();
        await other.engine.runOnce();
        expect(other.readDurableProbes()).not.toEqual([]);
        expect(session.storage.filter((event) => event.kind === 'recovery')).toEqual([
            { kind: 'recovery', storeId: session.namespace, outcome: { kind: 'storage-created' } },
            { kind: 'recovery', storeId: session.namespace, outcome: { kind: 'restored', claimed: 1, expired: 0 } }
        ]);
    });

    it('sends a volatile message from its own memory lane while the durable work is owned elsewhere', async () => {
        const session = createOutboundTestSession();
        const other = createSessionOutboundTestRuntime(session, createTestDurableWorkOwnership(false));

        await other.runtime.enqueueIfAbsent(createOutboundMessage('volatile-1'));

        await vi.waitFor(() => expect(other.sent).toEqual(['volatile-1']));
        expect(other.ownership.announced).toEqual([]);
    });
});

describe('two inbound runtimes of one session store', () => {
    it('admits a durable message where the work is not owned, and the owner delivers it on the announced commit', async () => {
        const namespace = `owned-inbound-${crypto.randomUUID()}`;
        const owner = createInboundSessionRuntime(namespace, createTestDurableWorkOwnership(true));
        const other = createInboundSessionRuntime(namespace, createTestDurableWorkOwnership(false));
        const message = createInboundTestMessage({ msgId: 'inbox-1', durability: 'local-inbox' });

        expect((await other.fixture.runtime.admitIncomingMessage(message, INBOUND_TEST_SOURCE)).right)
            .toEqual({ kind: 'admitted' });
        await other.fixture.queueEngine.runOnce();

        expect(other.fixture.delivered).toEqual([]);
        expect(other.ownership.announced.map((commit) => commit.workType)).toEqual([
            toALInboundWorkType(other.fixture.stores.admissionStore.namespace, 'ws')
        ]);

        other.ownership.announced.forEach((commit) => owner.ownership.deliver(commit));

        await vi.waitFor(() => expect(owner.fixture.delivered).toEqual(['dispatched']));
        expect(other.fixture.delivered).toEqual([]);
    });
});

interface OwnedWorkLoopFixture<TOwnership extends ALDurableWorkOwnership> {
    readonly workLoop: ALWorkLoop;
    readonly engine: InboxOutboxEngine;
    readonly ownership: TOwnership;
    readonly released: readonly string[];
    readonly probes: readonly ALWorkReadinessProbeDiagnostics[];
    readonly batchCount: () => number;
}

function createOwnedWorkLoop<TOwnership extends ALDurableWorkOwnership>(ownership: TOwnership): OwnedWorkLoopFixture<TOwnership> {
    const engine = new InboxOutboxEngine();
    onTestFinished(() => engine.stop());
    const released: string[] = [];
    const diagnostics: ALWorkDiagnostics[] = [];
    const probes: ALWorkReadinessProbeDiagnostics[] = [];
    const workLoop = new ALWorkLoop({
        timers: createManualTimers(0),
        workerId: 'owned-worker',
        port: fakePort({
            claims: ['w-1'],
            onRelease: (claim, outcome) => released.push(`${claim.entry.key.contextId}:${outcome.status}`)
        }),
        queueEngine: engine,
        ownsQueueEngine: false,
        clock: { nowMs: () => 1_000 },
        pageSize: 16,
        readinessMemoryMs: AL_WORK_READINESS_MEMORY_MS,
        readNextReadyAtMs: async () => undefined,
        selectReady: async (port, size) => toTestALWorkReadySelection(await port.claim({ maxCount: size, observedEntries: undefined, heldTypes: new Set() })),
        claimSuccessor: undefined,
        runClaim: async () => ({ status: 'completed' }),
        diagnostics: (event) => {
            diagnostics.push(event);
            collectProbe(probes, event);
        },
        durableOwnership: { ownership, workType: WORK_TYPE }
    });
    onTestFinished(() => workLoop.dispose());
    return {
        workLoop,
        engine,
        ownership,
        released,
        probes,
        batchCount: () => diagnostics.filter((event) => event.kind === 'work-batch').length
    };
}

interface InboundSessionFixture {
    readonly fixture: InboundTestRuntime;
    readonly ownership: TestDurableWorkOwnership;
}

function createInboundSessionRuntime(namespace: string, ownership: TestDurableWorkOwnership): InboundSessionFixture {
    const fixture = createInboundTestRuntime({
        stores: createDefaultIndexedDbALInboundRuntimeStores({ dbName: namespace, namespace }),
        carrier: 'ws',
        effectWorkerId: `al-inbound:${crypto.randomUUID()}`,
        durableWorkOwnership: ownership
    });
    return { fixture, ownership };
}
