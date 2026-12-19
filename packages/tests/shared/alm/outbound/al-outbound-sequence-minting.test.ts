import { Temporal } from '@js-temporal/polyfill';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALRoute,
    toALGroupTargetKey,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { DEFAULT_AL_REPOSITORY_TTL_MS, normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { ALOutboundAdmissionMutations } from '@shared/alm/outbound/admission/al-outbound-admission-mutations.ts';
import type { ALOutboundPlanner } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { decodeALOutboundOrderingHeadRow } from '@shared/alm/outbound/admission/decode-al-outbound-track-position-row.ts';
import { computeALOutboundSequenceMint } from '@shared/alm/outbound/admission/sequencing/compute-al-outbound-sequence-mint.ts';
import { toALOutboundMintingPlan } from '@shared/alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts';
import { toALOutboundCanonicalKey } from '@shared/alm/outbound/al-outbound-canonical-message.ts';
import type { ALOutboundDispatchPlan, ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';

import {
    createDefaultOutboundTestRuntime,
    createDefaultOutboundTestStores,
    createVolatileOutboundTestStores,
    loseOutboundCommitAttempts,
    OUTBOUND_TEST_SEND_PLANNER,
    readOutboundTestAdmission,
    runOutboundWorkTask,
    waitForOutboundWorkDrained,
    type OutboundTestStores
} from '../outbound-runtime-test-fixture.ts';
import type { OutboundTestPayload } from '../outbound-test-payload.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const ROUND_EVENT_TTL_MS = 60_000;

/** The WS server's own publication: one durable copy, and the track's next sequence for a key without one. */
const MINTING_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) => ({
    ...OUTBOUND_TEST_SEND_PLANNER(msg, authority),
    mintsSequence: true
});

/** A browser session's own sends: one copy on the lane its durability names, a volatile one here. */
const BROWSER_SESSION_ID = 'session-a';
const BROWSER_VOLATILE_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg) => ({
    msg,
    dropReasonCode: undefined,
    lane: 'volatile',
    preparedMessages: [{ peer: 'receiver' }]
});

/** The browser carriers' composition: the minting plan at a first admission, the stored policy on every later plan. */
const BROWSER_MINTING_PLANNER: ALOutboundPlanner<OutboundTestPayload> = (msg, authority) =>
    toALOutboundMintingPlan(
        BROWSER_VOLATILE_PLANNER(msg, authority),
        authority === undefined ? 'admission' : 'replan',
        BROWSER_SESSION_ID
    );

interface MintingRuntime {
    readonly runtime: ALOutboundMessageRuntime<OutboundTestPayload>;
    readonly sent: ALMessage[];
}

describe('outbound sequence minting', () => {
    it('mints 1, 2, 3 on one track and starts another key or another epoch at 1', async () => {
        const { runtime } = createMintingRuntime(createDefaultOutboundTestStores());

        expect(await enqueueMintedSeq(runtime, createRoundEvent('a-1', { orderingKey: 'game-1', epoch: 1 }))).toBe(1);
        expect(await enqueueMintedSeq(runtime, createRoundEvent('a-2', { orderingKey: 'game-1', epoch: 1 }))).toBe(2);
        expect(await enqueueMintedSeq(runtime, createRoundEvent('a-3', { orderingKey: 'game-1', epoch: 1 }))).toBe(3);
        expect(await enqueueMintedSeq(runtime, createRoundEvent('b-1', { orderingKey: 'game-2', epoch: 1 }))).toBe(1);
        expect(await enqueueMintedSeq(runtime, createRoundEvent('c-1', { orderingKey: 'game-1', epoch: 2 }))).toBe(1);
    });

    it('mints 1 again on a track whose head expired', async () => {
        const clock = mockClock();
        const { runtime } = createMintingRuntime(createDefaultOutboundTestStores());
        expect(await enqueueMintedSeq(runtime, createRoundEvent('first-1', { orderingKey: 'game-1', epoch: 1 }))).toBe(1);
        expect(await enqueueMintedSeq(runtime, createRoundEvent('first-2', { orderingKey: 'game-1', epoch: 1 }))).toBe(2);

        clock.nowMs += DEFAULT_AL_REPOSITORY_TTL_MS + ROUND_EVENT_TTL_MS + 1;

        expect(await enqueueMintedSeq(runtime, createRoundEvent('after-expiry', { orderingKey: 'game-1', epoch: 1 }))).toBe(1);
    });

    it('keeps the sequence of an admitted message when the same message is admitted again', async () => {
        const { runtime } = createMintingRuntime(createDefaultOutboundTestStores());
        const message = createRoundEvent('again', { orderingKey: 'game-1', epoch: 1 });

        expect(await enqueueMintedSeq(runtime, message)).toBe(1);
        const repeated = await runtime.enqueueIfAbsent(message);

        expect(repeated.verdict.kind).toBe('duplicate');
        expect(repeated.message.ordering?.seq).toBe(1);
        expect(await enqueueMintedSeq(runtime, createRoundEvent('next', { orderingKey: 'game-1', epoch: 1 }))).toBe(2);
    });

    it('stores, indexes and sends the minted message', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime, sent } = createMintingRuntime(stores);
        const message = createRoundEvent('stored', { orderingKey: 'game-1', epoch: 3 });

        await runtime.enqueueIfAbsent(message);
        await runOutboundWorkTask(runtime);
        const stored = await stores.admissionStore.readSentMessage(message.id.msgId);

        expect(stored?.msg.ordering).toEqual({ orderingKey: 'game-1', epoch: 3, seq: 1 });
        expect((await stores.admissionStore.readSentMessageByOrdering(toALOrderingTrackKey(stored!.msg)!, 1))?.msgId)
            .toBe(message.id.msgId);
        expect(sent.map((frame) => frame.ordering)).toEqual([{ orderingKey: 'game-1', epoch: 3, seq: 1 }]);
    });

    it('continues the track where the store stands when a new runtime opens it', async () => {
        const stores = createDefaultOutboundTestStores();
        const first = createMintingRuntime(stores).runtime;
        for (const name of ['before-1', 'before-2', 'before-3']) {
            await enqueueMintedSeq(first, createRoundEvent(name, { orderingKey: 'game-1', epoch: 1 }));
        }
        await first.dispose();

        const restarted = createMintingRuntime(stores).runtime;

        expect(await enqueueMintedSeq(restarted, createRoundEvent('after', { orderingKey: 'game-1', epoch: 1 }))).toBe(4);
    });

    it('a conflicting mint never reuses a sequence: the replay of its pending admission mints the next one', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime, sent } = createMintingRuntime(stores);
        const late = createRoundEvent('late', { orderingKey: 'game-1', epoch: 1 });
        const early = createRoundEvent('early', { orderingKey: 'game-1', epoch: 1 });
        // The earlier frame of the track commits before the first attempt, and another commit of the message before
        // each later one, so every attempt loses a fence it took and the admission retains its request.
        loseOutboundCommitAttempts(stores.admissionStore, async (commit) => {
            const bundle = await readOutboundTestAdmission({
                store: stores.admissionStore,
                message: early,
                creationNow: () => Temporal.Now.instant(),
                clock: { nowMs: () => Date.now() },
                planner: MINTING_PLANNER
            });
            expect(await commit(bundle)).toBe('committed');
        });

        const result = await runtime.enqueueIfAbsent(late);

        expect(result.verdict.kind).toBe('pending');
        expect(result.message.ordering?.seq).toBeUndefined();
        expect(await stores.admissionStore.readSentMessage(late.id.msgId)).toBeUndefined();
        expect((await readCanonicalMessage(stores, late)).ordering).toEqual({ orderingKey: 'game-1', epoch: 1 });

        await runOutboundWorkTask(runtime);
        await waitForOutboundWorkDrained(stores);

        expect((await stores.admissionStore.readSentMessage(early.id.msgId))?.msg.ordering?.seq).toBe(1);
        expect((await stores.admissionStore.readSentMessage(late.id.msgId))?.msg.ordering?.seq).toBe(2);
        expect((await readCanonicalMessage(stores, late)).ordering?.seq).toBe(2);
        expect(sent.map((frame) => [frame.id.msgId, frame.ordering?.seq]))
            .toEqual(expect.arrayContaining([[early.id.msgId, 1], [late.id.msgId, 2]]));
        expect(sent).toHaveLength(2);
    });

    it('answers a second admission of a still-pending minting message with the request, not a sequence', async () => {
        const stores = createDefaultOutboundTestStores();
        const { runtime } = createMintingRuntime(stores);
        const late = createRoundEvent('late', { orderingKey: 'game-1', epoch: 1 });
        const early = createRoundEvent('early', { orderingKey: 'game-1', epoch: 1 });
        // The earlier frame of the track commits before the first attempt, and another commit of the message before
        // each later one, so every attempt loses a fence it took and the admission retains its request.
        loseOutboundCommitAttempts(stores.admissionStore, async (commit) => {
            const bundle = await readOutboundTestAdmission({
                store: stores.admissionStore,
                message: early,
                creationNow: () => Temporal.Now.instant(),
                clock: { nowMs: () => Date.now() },
                planner: MINTING_PLANNER
            });
            expect(await commit(bundle)).toBe('committed');
        });
        expect((await runtime.enqueueIfAbsent(late)).verdict.kind).toBe('pending');

        const again = await runtime.enqueueIfAbsent(late);

        expect(again.verdict.kind).toBe('pending');
        expect(again.message.ordering?.seq).toBeUndefined();
        expect(again.entries).toHaveLength(1);
        expect(decodePersistedALMessage(again.entries[0]!.resource).ordering).toEqual({ orderingKey: 'game-1', epoch: 1 });
    });

    it('mints nothing for a plan that does not ask for a sequence', async () => {
        const stores = createDefaultOutboundTestStores();
        const runtime = createDefaultOutboundTestRuntime({
            stores,
            planOutgoingMessage: OUTBOUND_TEST_SEND_PLANNER,
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const message = createRoundEvent('keyed-unsequenced', { orderingKey: 'game-1', epoch: 1 });

        const result = await runtime.enqueueIfAbsent(message);

        expect(result.verdict.kind).toBe('admitted');
        expect(result.message.ordering?.seq).toBeUndefined();
        expect((await stores.admissionStore.readSentMessage(message.id.msgId))?.msg.ordering?.seq).toBeUndefined();
    });
});

describe('the browser minting plan', () => {
    const base: ALOutboundDispatchPlan<OutboundTestPayload> = {
        msg: createRoomSend('base', {}),
        dropReasonCode: undefined,
        lane: 'volatile',
        preparedMessages: []
    };

    it.each([
        { name: 'a key alone', ordering: { orderingKey: 'chat' } },
        { name: 'a key beside an application sequence', ordering: { orderingKey: 'chat', seq: 7 } }
    ])('owns and charges the track of an own room send naming $name on the durable lane at its admission', ({ ordering }) => {
        const plan = { ...base, msg: createRoomSend('keyed', ordering) };

        expect(toALOutboundMintingPlan(plan, 'admission', BROWSER_SESSION_ID)).toEqual({
            ...plan,
            chargesOrderedTrackRate: true,
            mintsSequence: true,
            lane: 'durable'
        });
    });

    it('charges an own ordered world broadcast to its track at its admission without minting', () => {
        const plan = { ...base, msg: createWorldBroadcast('world-keyed') };

        expect(toALOutboundMintingPlan(plan, 'admission', BROWSER_SESSION_ID)).toEqual({
            ...plan,
            chargesOrderedTrackRate: true
        });
    });

    it.each(['replan', 'dequeue'] as const)('leaves a plan at stage %s as it is', (stage) => {
        const plan = { ...base, msg: createRoomSend('keyed', { orderingKey: 'chat' }) };

        expect(toALOutboundMintingPlan(plan, stage, BROWSER_SESSION_ID)).toBe(plan);
    });

    it('admits a hand-over on the durable lane beside the carrier\'s own sequences, minting nothing', () => {
        const plan = { ...base, msg: createRoomSend('keyed', { orderingKey: 'chat', seq: 4 }) };

        expect(toALOutboundMintingPlan(plan, 'hand-over', BROWSER_SESSION_ID)).toEqual({ ...plan, lane: 'durable' });
    });

    it('leaves a handed-over world broadcast as it is, charging nothing', () => {
        const plan = { ...base, msg: createWorldBroadcast('world-keyed') };

        expect(toALOutboundMintingPlan(plan, 'hand-over', BROWSER_SESSION_ID)).toBe(plan);
    });

    it.each([
        { name: 'a room send', msg: createRoomSend('control-keyed', { orderingKey: 'chat' }) },
        { name: 'a world broadcast', msg: createWorldBroadcast('control-keyed') }
    ])('never charges a control that names a key on $name', ({ msg }) => {
        const control = { ...msg, payload: { typeId: AL_CONTROL_ACK_TYPE_ID, resource: '{}' } };

        expect(toALOutboundMintingPlan({ ...base, msg: control }, 'admission', BROWSER_SESSION_ID).chargesOrderedTrackRate)
            .toBeUndefined();
    });

    it('leaves an unkeyed send, a relayed frame and a dropping plan as they are', () => {
        const plans = [
            base,
            { ...base, msg: { ...createRoomSend('relayed', { orderingKey: 'chat' }), id: { ...base.msg.id, senderId: 'b' } } },
            { ...base, msg: createRoomSend('dropped', { orderingKey: 'chat' }), dropReasonCode: 'no-route' as const }
        ];

        for (const plan of plans) {
            expect(toALOutboundMintingPlan(plan, 'admission', BROWSER_SESSION_ID)).toBe(plan);
        }
    });
});

describe('a browser room send that asks its outbound for a sequence', () => {
    it('is admitted durable, and its minted track continues where the store stands after a reload', async () => {
        const stores = createDefaultOutboundTestStores();
        const page = createBrowserMintingRuntime(stores);
        const first = await page.enqueueIfAbsent(createRoomSend('before-1', { orderingKey: 'chat' }));
        await page.enqueueIfAbsent(createRoomSend('before-2', { orderingKey: 'chat' }));
        await page.dispose();

        const reloaded = createBrowserMintingRuntime(stores);
        const after = await reloaded.enqueueIfAbsent(createRoomSend('after', { orderingKey: 'chat' }));

        expect(first.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(first.message.ordering?.seq).toBe(1);
        expect(after.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(after.message.ordering?.seq).toBe(3);
    });

    it('refuses an application sequence at or below the head as unsupported, and moves the head to one above it', async () => {
        const runtime = createBrowserMintingRuntime(createDefaultOutboundTestStores());
        await runtime.enqueueIfAbsent(createRoomSend('minted-1', { orderingKey: 'chat' }));
        await runtime.enqueueIfAbsent(createRoomSend('minted-2', { orderingKey: 'chat' }));

        const repeated = await runtime.enqueueIfAbsent(createRoomSend('stated-2', { orderingKey: 'chat', seq: 2 }));
        const below = await runtime.enqueueIfAbsent(createRoomSend('stated-1', { orderingKey: 'chat', seq: 1 }));
        const forced = await runtime.enqueueIfAbsent(createRoomSend('stated-300', { orderingKey: 'chat', seq: 300 }));
        const next = await runtime.enqueueIfAbsent(createRoomSend('minted-301', { orderingKey: 'chat' }));

        expect(repeated.verdict).toMatchObject({ kind: 'refused', reason: 'unsupported' });
        expect(below.verdict).toMatchObject({ kind: 'refused', reason: 'unsupported' });
        expect(forced.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(forced.message.ordering?.seq).toBe(300);
        expect(next.message.ordering?.seq).toBe(301);
    });

    it('keeps the head and each sent position for the repository TTL, past a shorter sent-row TTL', () => {
        const nowMs = 1_700_000_000_000;
        const mutations = new ALOutboundAdmissionMutations({
            namespace: 'outbound-test',
            orderingHeadNamespace: 'outbound-test',
            supersedenceNamespace: 'outbound-test',
            canonicalScope: 'outbound-test',
            retention: normalizeALRuntimeStoreRetention({ sentMessageTtlMs: 60_000 }),
            supersedenceTrackTtlMs: 60_000,
            durability: 'durable'
        });

        const writes = mutations.computeStateWrites([
            {
                kind: 'set-ordering-head',
                trackKey: 'chat:session-a:0',
                seq: 3,
                storedAtReceiver: false,
                observed: { seq: 2, storedAtReceiver: false },
                expireAtTimestamp: nowMs + 1_000
            },
            {
                kind: 'set-sent-position',
                namespace: 'pair',
                trackKey: 'chat:session-a:0',
                recipientPeerId: 'b',
                seq: 3,
                expireAtTimestamp: nowMs + 1_000
            }
        ], nowMs);

        expect(writes.map((write) => write.expireAtTimestamp)).toEqual([
            nowMs + DEFAULT_AL_REPOSITORY_TTL_MS,
            nowMs + DEFAULT_AL_REPOSITORY_TTL_MS
        ]);
    });
});

describe('a room conversation\'s stored or unstored setting', () => {
    // Two room channels of one room with different durability send stating a sequence and no key: the browser gives
    // both the room's key, so both land on one track.
    const ROOM_KEY = toALGroupTargetKey(ROOM);

    it.each(
        [
            { first: 'unstored', fixed: undefined, other: 'local-inbox' },
            { first: 'stored', fixed: 'local-inbox', other: undefined }
        ] as const
    )('refuses a room send that is not $first like the track\'s first, keeping the head', async (shape) => {
        const runtime = createBrowserMintingRuntime(createDefaultOutboundTestStores());

        const first = await runtime.enqueueIfAbsent(createRoomSend('first', { orderingKey: ROOM_KEY, seq: 1 }, shape.fixed));
        const mixed = await runtime.enqueueIfAbsent(createRoomSend('mixed', { orderingKey: ROOM_KEY, seq: 2 }, shape.other));
        const minted = await runtime.enqueueIfAbsent(createRoomSend('minted', { orderingKey: ROOM_KEY }, shape.other));
        const same = await runtime.enqueueIfAbsent(createRoomSend('same', { orderingKey: ROOM_KEY }, shape.fixed));

        expect(first.verdict).toMatchObject({ kind: 'admitted' });
        expect(mixed.verdict).toMatchObject({ kind: 'refused', reason: 'unsupported' });
        expect(mixed.verdict.kind === 'refused' && mixed.verdict.detail).toContain(
            `Ordering track ${ROOM_KEY}:${BROWSER_SESSION_ID}:0 carries ${shape.first}`
        );
        expect(minted.verdict).toMatchObject({ kind: 'refused', reason: 'unsupported' });
        expect(same.verdict).toMatchObject({ kind: 'admitted' });
        expect(same.message.ordering?.seq).toBe(2);
    });

    it('lets another epoch, or a track whose head expired, take the other setting', async () => {
        const clock = mockClock();
        const runtime = createBrowserMintingRuntime(createDefaultOutboundTestStores());
        await runtime.enqueueIfAbsent(createRoomSend('unstored', { orderingKey: 'chat' }));

        const epoch = await runtime.enqueueIfAbsent(createRoomSend('epoch', { orderingKey: 'chat', epoch: 1 }, 'local-inbox'));
        clock.nowMs += DEFAULT_AL_REPOSITORY_TTL_MS + ROUND_EVENT_TTL_MS + 1;
        const expired = await runtime.enqueueIfAbsent(createRoomSend('expired', { orderingKey: 'chat' }, 'local-inbox'));

        expect(epoch.verdict).toMatchObject({ kind: 'admitted' });
        expect(expired.verdict).toMatchObject({ kind: 'admitted' });
        expect(expired.message.ordering?.seq).toBe(1);
    });

    it('fixes the setting on a head written before it was recorded at that head\'s next mint', () => {
        const plan: ALOutboundDispatchPlan<OutboundTestPayload> = {
            msg: createRoomSend('after-upgrade', { orderingKey: 'chat' }, 'local-inbox'),
            dropReasonCode: undefined,
            lane: 'durable',
            preparedMessages: [],
            mintsSequence: true
        };
        const unrecorded = decodeALOutboundOrderingHeadRow({ seq: 4 });

        const minted = computeALOutboundSequenceMint({
            plan,
            trackKey: 'chat:session-a:0',
            head: unrecorded,
            roomFloor: undefined,
            sharesHead: false,
            nowMs: Date.now()
        });

        expect(unrecorded).toEqual({ seq: 4 });
        expect(minted.plan.dropReasonCode).toBeUndefined();
        expect(minted.orderingHead).toMatchObject({ seq: 5, storedAtReceiver: true, observed: { seq: 4 } });
    });

    it('writes the setting into the head row the mint already writes, guarded by the row it read', () => {
        const nowMs = 1_700_000_000_000;
        const mutations = new ALOutboundAdmissionMutations({
            namespace: 'outbound-test',
            orderingHeadNamespace: 'outbound-test',
            supersedenceNamespace: 'outbound-test',
            canonicalScope: 'outbound-test',
            retention: normalizeALRuntimeStoreRetention(),
            supersedenceTrackTtlMs: 60_000,
            durability: 'durable'
        });

        const writes = mutations.computeStateWrites([{
            kind: 'set-ordering-head',
            trackKey: 'chat:session-a:0',
            seq: 3,
            storedAtReceiver: false,
            observed: { seq: 2, storedAtReceiver: false },
            expireAtTimestamp: nowMs + 1_000
        }], nowMs);

        expect(writes.map(({ value, guard }) => ({ value, guard }))).toEqual([{
            value: { seq: 3, storedAtReceiver: false },
            guard: { kind: 'ordering-head', expected: { seq: 2, storedAtReceiver: false } }
        }]);
    });
});

describe('the room-wide sent position a mint moves', () => {
    const plan: ALOutboundDispatchPlan<OutboundTestPayload> = {
        msg: createRoomSend('room-position', { orderingKey: 'chat' }),
        dropReasonCode: undefined,
        lane: 'durable',
        preparedMessages: [],
        mintsSequence: true
    };

    const nowMs = Date.now();
    const observed = {
        pendingReportSeqs: [{ seq: 2, expiresAtMs: nowMs }, { seq: 4, expiresAtMs: nowMs + 60_000 }]
    };
    const expiresAtMs = plan.msg.constraints!.expiresAtMs!;

    it.each([
        {
            label: 'a send recording no recipient, which waits for its report and drops the expired wait',
            sharesHead: true,
            records: false,
            moved: {
                observed,
                value: { pendingReportSeqs: [{ seq: 4, expiresAtMs: nowMs + 60_000 }, { seq: 5, expiresAtMs }] }
            }
        },
        { label: 'a send recording its recipients', sharesHead: true, records: true, moved: undefined },
        { label: 'a pair\'s own head', sharesHead: false, records: false, moved: undefined }
    ])('is moved for $label', ({ sharesHead, records, moved }) => {
        const minted = computeALOutboundSequenceMint({
            plan: { ...plan, ...(records ? { recordsSentPositions: ['b'] } : {}) },
            trackKey: 'chat',
            head: { seq: 4 },
            roomFloor: observed,
            sharesHead,
            nowMs
        });

        expect(minted.orderingHead).toEqual({
            trackKey: 'chat',
            seq: 5,
            storedAtReceiver: false,
            observed: { seq: 4 },
            roomSentFloor: moved
        });
    });
});

function createWorldBroadcast(name: string): ALMessage {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: BROWSER_SESSION_ID,
            route: newALRoute('app.chat', 'world', name),
            scope: 'world',
            typeId: 'app.chat.v1',
            resource: {},
            options: { ordering: { orderingKey: 'chat', seq: 1 } }
        }
    );
}

/** A browser room send; absent `durability`, the channel's default, `volatile`. */
function createRoomSend(
    name: string,
    ordering: Readonly<{ orderingKey?: string; seq?: number; epoch?: number; }>,
    durability?: 'local-inbox'
): ALMessage {
    const { epoch, ...options } = ordering;
    const msg = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: BROWSER_SESSION_ID,
            route: newALRoute('room.chat', ROOM.groupId, name),
            groupRef: ROOM,
            typeId: 'room.chat.v1',
            resource: { name },
            options: {
                ttlMs: ROUND_EVENT_TTL_MS,
                ...options,
                ...(durability === undefined ? {} : { qos: { durability: { algo: durability } } })
            }
        }
    );
    return epoch === undefined || msg.ordering === undefined ? msg : { ...msg, ordering: { ...msg.ordering, epoch } };
}

/** A page's carrier runtime: its durable pair outlives the page, its memory pair does not. */
function createBrowserMintingRuntime(stores: OutboundTestStores): ALOutboundMessageRuntime<OutboundTestPayload> {
    return createDefaultOutboundTestRuntime({
        stores,
        volatileStores: createVolatileOutboundTestStores(),
        planOutgoingMessage: BROWSER_MINTING_PLANNER,
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
}

function createRoundEvent(name: string, ordering: Readonly<{ orderingKey: string; epoch: number; }>): ALMessage {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: newALRoute('room.app.event', ROOM.groupId, name),
            scope: 'room',
            typeId: 'app.event.v1',
            resource: { name },
            options: { groupRef: ROOM, ttlMs: ROUND_EVENT_TTL_MS, ordering }
        }
    );
}

function createMintingRuntime(stores: OutboundTestStores): MintingRuntime {
    const sent: ALMessage[] = [];
    const runtime = createDefaultOutboundTestRuntime({
        stores,
        planOutgoingMessage: MINTING_PLANNER,
        sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
            sent.push(lifecycle.canonicalMessage);
            return { status: 'sent', submissionAttempted: true };
        }
    });
    return { runtime, sent };
}

async function enqueueMintedSeq(
    runtime: ALOutboundMessageRuntime<OutboundTestPayload>,
    message: ALMessage
): Promise<number | undefined> {
    const result = await runtime.enqueueIfAbsent(message);
    expect(result.verdict.kind).toBe('admitted');
    return result.message.ordering?.seq;
}

/** A clock that moves only when the test moves it, for every reader of the current time. */
function mockClock(): { nowMs: number; } {
    const clock = { nowMs: Date.now() };
    vi.spyOn(Date, 'now').mockImplementation(() => clock.nowMs);
    vi.spyOn(Temporal.Now, 'instant').mockImplementation(() => Temporal.Instant.fromEpochMilliseconds(clock.nowMs));
    onTestFinished(() => {
        vi.restoreAllMocks();
    });
    return clock;
}

/** The canonical row the outbound keeps for a message: a retained admission's before its replay, the admitted one after. */
async function readCanonicalMessage(stores: OutboundTestStores, message: ALMessage): Promise<ALMessage> {
    const entry = await stores.workQueue.getItem(toALOutboundCanonicalKey(stores.admissionStore.canonicalScope, message));
    if (entry === undefined) {
        throw new Error(`Expected a canonical row for ${message.id.msgId}`);
    }
    return decodePersistedALMessage(entry.resource);
}
