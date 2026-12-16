import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import type { ALOrderingObserver } from '@shared/alm/inbound/admission/resolve-al-ordering-observer-role.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import '../../../setup-browser-indexeddb.ts';
import {
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SELF_PEER_ID,
    INBOUND_TEST_SENDER_PEER_ID,
    INBOUND_TEST_SOURCE,
    runInboundWorkDueNow,
    type InboundTestRuntime,
    type InboundTestStorage
} from '../inbound-runtime-test-fixture.ts';

const START_MS = Date.UTC(2026, 11, 12, 12);
const ROOM = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room' };
const SHORT_TTL_MS = 2_000;
const STORAGES: readonly InboundTestStorage[] = ['memory', 'indexeddb'];

/** One arrival, or a move of the clock past which the work due runs. */
type Step = ALMessage | Readonly<{ advanceMs: number; }>;

interface Copy {
    readonly seq: number;
    /** The sequence the copy's record names before it: this session's prior, or the WS server's carrier prior. */
    readonly priorSeq: number;
    readonly supersedenceKey?: string;
    readonly ttlMs?: number;
}

interface Outcome {
    readonly delivered: readonly (number | undefined)[];
    readonly resynchronized: readonly (number | undefined)[];
}

let fixtureCount = 0;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(START_MS);
});

afterEach(() => {
    vi.useRealTimers();
});

// Rule 2 of D1109: at a browser session a release or a hold's end that reaches a held copy that expired or that a newer
// message of its supersedence key replaced passes it, completes the track's progress through it, and goes on to the next.
// Each step drains to quiet, and a refused dispatch retries on the machine's clock: IndexedDB runs take seconds under load.
describe('a session that reaches a held copy that expired or was replaced', { timeout: 20_000 }, () => {
    it.each(STORAGES)('on %s, passes a copy that expired while held, at the top of the released run (SE8)', async (storage) => {
        const fixture = createFixture('addressed', storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            session({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
            { advanceMs: 3_000 },
            session({ seq: 2, priorSeq: 1 }),
            session({ seq: 5, priorSeq: 4 }),
            session({ seq: 6, priorSeq: 5 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 3, 5, 6], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 4, throughSeq: 4, reason: 'held-message-expired' }]);
    });

    it.each(STORAGES)('on %s, passes a copy that expired while held, inside the released run (SE6)', async (storage) => {
        const fixture = createFixture('addressed', storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: SHORT_TTL_MS }),
            session({ seq: 4, priorSeq: 3 }),
            { advanceMs: 3_000 },
            session({ seq: 2, priorSeq: 1 }),
            session({ seq: 5, priorSeq: 4 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }]);
    });

    it('passes the expired copy that follows the arriving copy itself (H3)', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: SHORT_TTL_MS }),
            { advanceMs: 3_000 },
            session({ seq: 2, priorSeq: 1 }),
            session({ seq: 4, priorSeq: 3 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 2, 4], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }]);
    });

    it.each(STORAGES)('on %s, passes a copy that expires after its release committed and before the release runs', async (storage) => {
        let secondHeld = true;
        const fixture = createFixture('addressed', storage, (msg) => !secondHeld || msg.ordering?.seq !== 2);
        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, ttlMs: SHORT_TTL_MS }),
            session({ seq: 2, priorSeq: 1 }),
            { advanceMs: 3_000 }
        ]);
        expect(fixture.deliveredMessages.map((message) => message.ordering?.seq)).toEqual([1]);

        secondHeld = false;
        const outcome = await runSteps(fixture, [{ advanceMs: 1_000 }, session({ seq: 4, priorSeq: 3 })]);

        expect(outcome).toEqual({ delivered: [1, 2, 4], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([{ fromSeq: 3, throughSeq: 3, reason: 'held-message-expired' }]);
    });

    it('gives up a gap and passes a held copy that a newer message of its key replaced (H1)', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            session({ seq: 4, priorSeq: 3, supersedenceKey: 'feed' }),
            session({ seq: 5, priorSeq: 4, supersedenceKey: 'feed' }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 6, priorSeq: 5 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 5, 6], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 4, throughSeq: 4, reason: 'held-message-replaced' },
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' }
        ]);
    });

    it.each(STORAGES)('on %s, gives up a gap and passes a held copy that expired (H2)', async (storage) => {
        const fixture = createFixture('addressed', storage);
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2 }),
            session({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
            session({ seq: 5, priorSeq: 4 }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 6, priorSeq: 5 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 3, 5, 6], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' },
            { fromSeq: 4, throughSeq: 4, reason: 'held-message-expired' }
        ]);
    });

    it('gives up a gap below a held run whose first copy a newer message of its key replaced (H4)', async () => {
        const fixture = createFixture('addressed', 'memory');
        const outcome = await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, supersedenceKey: 'feed' }),
            session({ seq: 4, priorSeq: 3, supersedenceKey: 'feed' }),
            ...RENEWAL_SCHEDULE,
            session({ seq: 5, priorSeq: 4 })
        ]);

        expect(outcome).toEqual({ delivered: [1, 4, 5], resynchronized: [] });
        expect(readSkips(fixture)).toEqual([
            { fromSeq: 3, throughSeq: 3, reason: 'held-message-replaced' },
            { fromSeq: 2, throughSeq: 2, reason: 'gave-up' }
        ]);
    });
});

// D1109: a session names a track by its admitted copies, so a skip stated by the track's key alone can be reported.
describe('a session told of each ordered copy it admitted', () => {
    it('is told of every admitted copy, and of the replacing copy before the skip its admission states', async () => {
        const told: { readonly seq: number | undefined; readonly skipsStated: number; }[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'addressed',
            stores: createInboundTestStores({ namespace: 'held-slot-pass-told', storage: 'memory', observer: createPassThroughIndexedDbOperationObserver() }),
            random: () => 0,
            effectWorkerId: 'held-slot-pass-told',
            onOrderedAdmission: (msg) => told.push({ seq: msg.ordering?.seq, skipsStated: readSkips(fixture).length })
        });

        await runSteps(fixture, [
            session({ seq: 1, priorSeq: 0 }),
            session({ seq: 3, priorSeq: 2, supersedenceKey: 'feed' }),
            session({ seq: 4, priorSeq: 3, supersedenceKey: 'feed' })
        ]);

        expect(told).toEqual([{ seq: 1, skipsStated: 0 }, { seq: 3, skipsStated: 0 }, { seq: 4, skipsStated: 0 }]);
        expect(readSkips(fixture)).toEqual([{ fromSeq: 3, throughSeq: 3, reason: 'held-message-replaced' }]);
    });

    it('is not told again of a duplicate copy', async () => {
        const told: (number | undefined)[] = [];
        const fixture = createInboundTestRuntime({
            carrier: 'ws',
            orderingObserver: 'addressed',
            stores: createInboundTestStores({
                namespace: 'held-slot-pass-refused',
                storage: 'memory',
                observer: createPassThroughIndexedDbOperationObserver()
            }),
            random: () => 0,
            effectWorkerId: 'held-slot-pass-refused',
            onOrderedAdmission: (msg) => told.push(msg.ordering?.seq)
        });

        await runSteps(fixture, [session({ seq: 1, priorSeq: 0 }), session({ seq: 1, priorSeq: 0 }), ...RENEWAL_SCHEDULE]);

        expect(told).toEqual([1]);
    });
});

// The WS server observes every track and is out of D1109's scope, and it states no skip. For E8 and E9 it steps over the
// expired sequence, which no stored slot holds, and delivers the rest in order (D1106, ruled 2026-12-15: "No write, fix
// the check"); H8 and the unfilled gap stay as on `main`.
describe('the WS server, for the same shapes', () => {
    it.each(
        [
            {
                name: 'E8: the copy at the top of the released run expired while held',
                steps: () => [
                    wsLeg({ seq: 1, priorSeq: 0 }),
                    wsLeg({ seq: 3, priorSeq: 2 }),
                    wsLeg({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
                    { advanceMs: 3_000 },
                    wsLeg({ seq: 2, priorSeq: 1 }),
                    wsLeg({ seq: 5, priorSeq: 4 }),
                    wsLeg({ seq: 6, priorSeq: 5 })
                ],
                outcome: { delivered: [1, 2, 3, 5, 6], resynchronized: [] }
            },
            {
                name: 'E9: as E8, the next copy naming the copy below the expired one',
                steps: () => [
                    wsLeg({ seq: 1, priorSeq: 0 }),
                    wsLeg({ seq: 3, priorSeq: 2 }),
                    wsLeg({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
                    { advanceMs: 3_000 },
                    wsLeg({ seq: 2, priorSeq: 1 }),
                    wsLeg({ seq: 5, priorSeq: 3 }),
                    wsLeg({ seq: 6, priorSeq: 5 })
                ],
                outcome: { delivered: [1, 2, 3, 5, 6], resynchronized: [] }
            },
            {
                name: 'H8: a held start with a replaced and an expired copy, ended by the bounded hold',
                steps: () => [
                    wsLeg({ seq: 2, priorSeq: 1 }),
                    wsLeg({ seq: 3, priorSeq: 2, supersedenceKey: 'feed' }),
                    wsLeg({ seq: 4, priorSeq: 3, ttlMs: SHORT_TTL_MS }),
                    wsLeg({ seq: 6, priorSeq: 5 }),
                    wsLeg({ seq: 7, priorSeq: 4 }),
                    wsLeg({ seq: 8, priorSeq: 7, supersedenceKey: 'feed' }),
                    ...RENEWAL_SCHEDULE,
                    { advanceMs: 10_000 },
                    { advanceMs: 10_000 },
                    wsLeg({ seq: 9, priorSeq: 8 })
                ],
                outcome: { delivered: [2], resynchronized: [] }
            },
            {
                name: 'a gap above a delivered position that its sender never fills',
                steps: () => [
                    wsLeg({ seq: 1, priorSeq: 0 }),
                    wsLeg({ seq: 3, priorSeq: 2 }),
                    ...RENEWAL_SCHEDULE,
                    { advanceMs: 20_000 },
                    wsLeg({ seq: 4, priorSeq: 3 })
                ],
                outcome: { delivered: [1], resynchronized: [] }
            }
        ] satisfies readonly { name: string; steps: () => readonly Step[]; outcome: Outcome; }[]
    )('$name', async ({ steps, outcome }) => {
        const fixture = createFixture('every-track', 'memory');

        expect(await runSteps(fixture, steps())).toEqual(outcome);
        expect(readSkips(fixture)).toEqual([]);
    });
});

/** The renewal schedule at the fixture's stretch of 1: requests at 1 s, 3 s and 7 s, the last timer ending the gap. */
const RENEWAL_SCHEDULE: readonly Step[] = [
    { advanceMs: 1_000 },
    { advanceMs: 2_000 },
    { advanceMs: 4_000 },
    { advanceMs: 1_000 },
    { advanceMs: 1_000 }
];

const LANE_RUNS_ON: Step = { advanceMs: 1_000 };

const resynchronizedByFixture = new WeakMap<InboundTestRuntime, (number | undefined)[]>();

function createFixture(
    orderingObserver: ALOrderingObserver,
    storage: InboundTestStorage,
    canDispatchMessage?: (msg: ALMessage) => boolean
): InboundTestRuntime {
    fixtureCount += 1;
    const resynchronized: (number | undefined)[] = [];
    const fixture = createInboundTestRuntime({
        carrier: 'ws',
        orderingObserver,
        canDispatchMessage,
        stores: createInboundTestStores({
            namespace: `held-slot-pass-${fixtureCount}`,
            storage,
            observer: createPassThroughIndexedDbOperationObserver(),
            dbName: `held-slot-pass-${fixtureCount}`
        }),
        random: () => 0,
        effectWorkerId: `held-slot-pass-${fixtureCount}`,
        onResyncRequired: (resync) => resynchronized.push(resync.msg.ordering?.seq)
    });
    resynchronizedByFixture.set(fixture, resynchronized);
    return fixture;
}

/** Runs each step, then lets the lane run on for a second, as it does between arrivals. */
async function runSteps(fixture: InboundTestRuntime, steps: readonly Step[]): Promise<Outcome> {
    for (const step of [...steps, LANE_RUNS_ON]) {
        if ('advanceMs' in step) {
            vi.setSystemTime(Date.now() + step.advanceMs);
        }
        else {
            await fixture.runtime.admitIncomingMessage(step, INBOUND_TEST_SOURCE);
        }
        await runInboundWorkDueNow(fixture);
        await runInboundWorkDueNow(fixture);
    }
    return {
        delivered: fixture.deliveredMessages.map((message) => message.ordering?.seq),
        resynchronized: [...(resynchronizedByFixture.get(fixture) ?? [])]
    };
}

/** The skips the runtime stated, in the order it stated them. */
function readSkips(fixture: InboundTestRuntime): readonly Readonly<Record<string, unknown>>[] {
    return fixture.diagnostics.flatMap((event) =>
        event.kind === 'ordering-skip'
            ? [{ fromSeq: event.fromSeq, throughSeq: event.throughSeq, reason: event.reason }]
            : []
    );
}

/** The sender's room copy at `seq`, frozen to this session, its record naming `priorSeq` as this session's prior. */
function session(copy: Copy): ALMessage {
    const message = toCopy(copy);
    return { ...message, ordering: { orderingKey: 'chat', seq: copy.seq, priorSeqByRecipient: { [INBOUND_TEST_SELF_PEER_ID]: copy.priorSeq } } };
}

/** The sender's WS-leg copy at `seq` as the WS server receives it, naming `priorSeq` as the last WS send before it. */
function wsLeg(copy: Copy): ALMessage {
    const message = toCopy(copy);
    return {
        ...message,
        ordering: { orderingKey: 'chat', seq: copy.seq, originPriorSeqByRecipient: {}, carrierPriorSeq: copy.priorSeq }
    };
}

function toCopy(copy: Copy): ALMessage {
    const message = newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: INBOUND_TEST_SENDER_PEER_ID,
        route: { topicId: 'chat', resourceId: String(copy.seq), contextId: 'room' },
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: { text: String(copy.seq) },
        options: {
            ack: 'none',
            reliability: 'at-least-once',
            ttlMs: copy.ttlMs ?? 60_000,
            ...(copy.supersedenceKey === undefined ? {} : {
                qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: copy.supersedenceKey } } }
            })
        }
    });
    return toALFrozenMulticastMessage(
        { ...message, id: { ...message.id, msgId: String(copy.seq) } },
        { recipientPeerIds: [INBOUND_TEST_SELF_PEER_ID], snapshotVersion: 1 }
    );
}
