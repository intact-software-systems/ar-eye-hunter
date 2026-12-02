import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDedupAlgo, ALDedupOptions, ALEffectiveAlgorithm } from '@shared/al-contracts/al-policy.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { computeALInboundPlanningObservations } from '@shared/alm/inbound/al-inbound-planner-snapshot.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';

import {
    createInboundTestMessage,
    createInboundTestRuntime,
    createInboundTestStores,
    INBOUND_TEST_SENDER_PEER_ID,
    readInboundTestDecisionSurface,
    type InboundTestRuntime
} from '../inbound-runtime-test-fixture.ts';

type Dedup = ALEffectiveAlgorithm<ALDedupAlgo, ALDedupOptions>;

const RTC_ARRIVAL: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: INBOUND_TEST_SENDER_PEER_ID };
/** The durable lane keeps a message's owner row this long past its admission. */
const MSG_OWNER_TTL_MS = 5 * 60_000;
const DEDUP_WINDOW_MS = 60_000;
const SEMANTIC_K1: Dedup = { algo: 'semantic-key', opts: { windowMs: DEDUP_WINDOW_MS, semanticKey: 'K1' } };
const SEMANTIC_K2: Dedup = { algo: 'semantic-key', opts: { windowMs: DEDUP_WINDOW_MS, semanticKey: 'K2' } };
const MSG_ID: Dedup = { algo: 'msg-id', opts: { windowMs: DEDUP_WINDOW_MS } };
const MSG_ID_AND_SENDER: Dedup = { algo: 'msg-id+sender', opts: { windowMs: DEDUP_WINDOW_MS } };

const OTHER_KEY_CASES: readonly (readonly [name: string, first: Dedup, second: Dedup])[] = [
    ['K1, then K2', SEMANTIC_K1, SEMANTIC_K2],
    ['msg-id, then msg-id+sender', MSG_ID, MSG_ID_AND_SENDER],
    ['msg-id+sender, then msg-id', MSG_ID_AND_SENDER, MSG_ID]
];

describe('computeALInboundPlanningObservations: a copy of a live message id', () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it.each(OTHER_KEY_CASES)('is a duplicate under another dedup key while the owner row lives (%s)', async (_, first, second) => {
        const receiver = await admitFirstCopy(first);

        const read = await readInboundTestDecisionSurface(receiver.stores.admissionStore, toCopy(second));

        expect(read.dedupExpiresAt).toBeUndefined();
        expect(read.observations.messageOwner).toBeDefined();
        expect(computeALInboundPlanningObservations(read, false)).toMatchObject({ dedupSeen: true, duplicateCause: 'live-id' });
    });

    it('is a duplicate under its own key past that key\'s window while the owner row lives', async () => {
        const receiver = await admitFirstCopy(SEMANTIC_K1);
        vi.setSystemTime(Date.now() + DEDUP_WINDOW_MS);

        const read = await readInboundTestDecisionSurface(receiver.stores.admissionStore, toCopy(SEMANTIC_K1));

        expect(read.dedupExpiresAt).toBeUndefined();
        expect(computeALInboundPlanningObservations(read, false).dedupSeen).toBe(true);
    });

    it('is not a duplicate under another dedup key once the owner row expired', async () => {
        const receiver = await admitFirstCopy(SEMANTIC_K1);
        const admittedAtMs = Date.now();

        vi.setSystemTime(admittedAtMs + MSG_OWNER_TTL_MS - 1);
        const live = await readInboundTestDecisionSurface(receiver.stores.admissionStore, toCopy(SEMANTIC_K2));
        vi.setSystemTime(admittedAtMs + MSG_OWNER_TTL_MS);
        const expired = await readInboundTestDecisionSurface(receiver.stores.admissionStore, toCopy(SEMANTIC_K2));

        expect(computeALInboundPlanningObservations(live, false).dedupSeen).toBe(true);
        expect(expired.observations.messageOwner).toBeUndefined();
        expect(computeALInboundPlanningObservations(expired, false).dedupSeen).toBe(false);
    });

    // D756: an origin-authenticated readmission over a first admission that was not is admitted as new, whatever the
    // dedup row or the owner row says.
    it.each(
        [
            ['its own key', SEMANTIC_K1],
            ['another key', SEMANTIC_K2]
        ] as const
    )('is not a duplicate under %s when it is the origin-authenticated readmission', async (_, second) => {
        const receiver = await admitFirstCopy(SEMANTIC_K1);

        const read = await readInboundTestDecisionSurface(receiver.stores.admissionStore, toCopy(second));

        expect(read.observations.messageOwner).toMatchObject({ originAuthenticated: false });
        expect(computeALInboundPlanningObservations(read, true).dedupSeen).toBe(false);
    });
});

/** One durable receiver that admitted the first copy, unsigned, over RTC. */
async function admitFirstCopy(dedup: Dedup): Promise<InboundTestRuntime> {
    const receiver = createInboundTestRuntime({
        carrier: 'rtc',
        stores: createInboundTestStores({
            namespace: 'inbound-planner-snapshot',
            storage: 'memory',
            observer: createPassThroughIndexedDbOperationObserver(),
            retention: { msgOwnerTtlMs: MSG_OWNER_TTL_MS }
        }),
        effectWorkerId: 'inbound-planner-snapshot-worker'
    });
    await receiver.runtime.ready();
    expect((await receiver.runtime.admitIncomingMessage(toCopy(dedup), RTC_ARRIVAL)).right).toEqual({ kind: 'admitted' });
    return receiver;
}

function toCopy(dedup: Dedup): ALMessage {
    const message = createInboundTestMessage({ msgId: 'message-1', durability: 'local-inbox' });
    return { ...message, qos: { ...message.qos, dedup } };
}
