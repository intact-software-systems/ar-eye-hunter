import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ALAudienceNarrowing } from '@shared/al-contracts/al-audience-narrowing.ts';
import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALPrincipalBroadcastMessage,
    type ALMessage,
    type ALTargets
} from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import { resolveALFrozenMulticastAudience } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { resolveALChannelSendDefaults } from '@shared/al-contracts/resolve-al-channel-send-defaults.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { computeRtcRoomSnapshotAdmission } from '@shared/multicast/room-authority/rtc-room-snapshot-admission.ts';
import {
    computeFrozenAudience,
    computeRtcFrozenAudienceRefusal,
    computeRtcLeaderRefusal,
    toRtcFrozenRoomMessage
} from '@shared/multicast/web-rtc-overlay-frozen-audience.ts';

import { advanceUntil } from '../advance-until.ts';
import {
    createOriginOverlay,
    createOriginPrincipalSnapshot,
    createOriginReceiverMulticast,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    enqueueAndDrain,
    ORIGIN_PRINCIPAL_REF,
    ORIGIN_ROOM,
    readSentTargets,
    signRoomNackPayload,
    toOriginDirectedSnapshot,
    toOriginFrozenTargets,
    toOriginGapNackPayload,
    toOriginTrackFrames,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';

import { toTestALNackPayload } from '../../al-control-test-payloads.ts';

function createFixture(
    input = { snapshot: createOriginSnapshot(['a', 'b', 'c'], 4), nextHopPeerIds: ['b', 'c'] }
): RtcOriginOverlayFixture {
    return createRtcOriginOverlayFixture(input);
}

describe('RTC frozen room audience', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('freezes the audience at admission and keeps expecting it after a later join and leave, the joiner only a hop', async () => {
        const fixture = createFixture();
        const message = createOriginReceiverMulticast('frozen');

        const admitted = await enqueueAndDrain(fixture.manager, message);

        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect(readSentTargets(fixture.channels.b!)).toEqual([toOriginFrozenTargets(['b', 'c'], 4)]);
        expect(readSentTargets(fixture.channels.c!)).toEqual([toOriginFrozenTargets(['b', 'c'], 4)]);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['b', 'c'] });

        fixture.groups.accept('room', createOriginSnapshot(['a', 'b', 'c', 'd'], 5));
        fixture.groups.accept('room', createOriginSnapshot(['a', 'b', 'd'], 6));
        fixture.overlays.accept('room', createOriginOverlay(['b', 'd']));
        fixture.ready.peerIds = ['b', 'd'];
        // Inside the receipt budget (2 000 ms x 4 windows): the live row still expects the frozen audience.
        await vi.advanceTimersByTimeAsync(6_000);

        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['b', 'c'] });
        // The joiner is a hop of the current tree, so the retry may pass through it, but only as the frozen copy.
        expect(fixture.channels.d!.sent.length).toBeGreaterThan(0);
        expect(new Set(readSentTargets(fixture.channels.d!).map((targets) => JSON.stringify(targets))))
            .toEqual(new Set([JSON.stringify(toOriginFrozenTargets(['b', 'c'], 4))]));

        // Past the budget the exhaustion commit ends the message and keeps the row as its final snapshot (D63).
        await vi.advanceTimersByTimeAsync(4_000);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['b', 'c'] });
        expect((await fixture.resources.admissionStore.readStoredMessage(message.id.msgId))?.ended).toBe(true);
    });

    it('re-admits the unfrozen original as the duplicate of its frozen canonical', async () => {
        const fixture = createFixture();
        const message = createOriginReceiverMulticast('resent');

        await enqueueAndDrain(fixture.manager, message);
        fixture.groups.accept('room', createOriginSnapshot(['a', 'b', 'c', 'd'], 5));
        const resent = await enqueueAndDrain(fixture.manager, message);

        expect(resent.verdict.kind).toBe('duplicate');
        expect(resent.message.targets).toEqual(toOriginFrozenTargets(['b', 'c'], 4));
    });

    it('keeps a hop receipt on the next hops the plan reaches', async () => {
        const fixture = createFixture();
        const message = { ...createOriginReceiverMulticast('hop'), qos: { ack: { algo: 'hop' } } } as const;

        await enqueueAndDrain(fixture.manager, message);

        expect(readSentTargets(fixture.channels.b!)).toEqual([toOriginFrozenTargets(['b', 'c'], 4)]);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'hop', expectedPeerIds: ['b', 'c'] });
    });

    it('settles a default notification send as rejected by the hop whose resync-required NACK it admits', async () => {
        const fixture = createFixture();
        const defaults = resolveALChannelSendDefaults({
            purpose: 'notification',
            durability: undefined,
            hasLogicalAudience: true
        });
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'chat', resourceId: 'default-relay-rejected', contextId: 'room' },
                groupRef: ORIGIN_ROOM,
                typeId: 'chat.message.v1',
                resource: { text: 'default' },
                options: {
                    reliability: defaults.reliability,
                    ack: defaults.ack,
                    ttlMs: defaults.ttlMs,
                    qos: { durability: { algo: defaults.durability } }
                }
            }
        );
        await enqueueAndDrain(fixture.manager, message);

        await fixture.manager.acceptControlMessage(newALNackControlMessage(
            { v: 4, msgId: 'nack-resync-from-b', senderId: 'b', ts: Date.now(), traceId: 'trace-web-rtc-overlay-frozen-audience' },
            await signRoomNackPayload(toTestALNackPayload({
                msgId: message.id.msgId,
                fromPeerId: 'b',
                logicalRecipientPeerId: 'b',
                toPeerId: 'a',
                reason: 'resync-required',
                observedAtEpochMs: Date.now()
            }))
        ));
        await vi.advanceTimersByTimeAsync(0);

        // The manager discards the admission verdict; only a committed resync-required NACK states relay-rejected.
        expect(fixture.settlements).toContainEqual(expect.objectContaining({
            kind: 'relay-rejected',
            msgId: message.id.msgId,
            relayRejection: { relay: 'peer', peerId: 'b', reason: 'resync-required' }
        }));
    });

    it('still leaves an explicit receipt-less send without a committed hop NACK (the carry stays for explicit ack none)', async () => {
        const fixture = createFixture();
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'a',
                route: { topicId: 'chat', resourceId: 'receipt-less', contextId: 'room' },
                groupRef: ORIGIN_ROOM,
                typeId: 'chat.message.v1',
                resource: { text: 'none' },
                options: { reliability: 'at-least-once', ack: 'none', ttlMs: 30_000 }
            }
        );
        await enqueueAndDrain(fixture.manager, message);

        await fixture.manager.acceptControlMessage(newALNackControlMessage(
            { v: 4, msgId: 'nack-resync-receipt-less', senderId: 'b', ts: Date.now(), traceId: 'trace-web-rtc-overlay-frozen-audience' },
            toTestALNackPayload({
                msgId: message.id.msgId,
                fromPeerId: 'b',
                logicalRecipientPeerId: 'b',
                toPeerId: 'a',
                reason: 'resync-required',
                observedAtEpochMs: Date.now()
            })
        ));
        await vi.advanceTimersByTimeAsync(0);

        expect(fixture.settlements).not.toContainEqual(expect.objectContaining({
            kind: 'relay-rejected',
            msgId: message.id.msgId
        }));
    });
});

describe('the origin receipt of a frozen room multicast', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('freezes only the sessions the room authority admits, never an expired lease or a removed member', async () => {
        const fixture = createFixture({ snapshot: createSnapshotWithRefusedSessions(), nextHopPeerIds: ['b', 'c'] });
        const message = createOriginReceiverMulticast('authorized');

        await enqueueAndDrain(fixture.manager, message);

        expect(readSentTargets(fixture.channels.b!)).toEqual([toOriginFrozenTargets(['b', 'c'], 4)]);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['b', 'c'] });
    });

    it.each(
        [
            { ack: 'receiver', expectedPeerIds: ['b', 'c'] },
            { ack: 'hop', expectedPeerIds: ['b'] }
        ] as const
    )('expects $expectedPeerIds under $ack when the tree reaches c only through b', async ({ ack, expectedPeerIds }) => {
        const fixture = createFixture({ snapshot: createOriginSnapshot(['a', 'b', 'c'], 4), nextHopPeerIds: ['b'] });
        const message = { ...createOriginReceiverMulticast(`tree-${ack}`), qos: { ack: { algo: ack } } } as const;

        await enqueueAndDrain(fixture.manager, message);

        expect(readSentTargets(fixture.channels.b!)).toEqual([toOriginFrozenTargets(['b', 'c'], 4)]);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: ack, expectedPeerIds });
    });

    it('keeps expecting the whole frozen audience after a recipient asks for a targeted repair', async () => {
        const fixture = createFixture();
        const [message, revealing] = toOriginTrackFrames(
            { ...createOriginReceiverMulticast('nack-repair'), qos: { repair: { algo: 'retransmit' } } } as const
        );
        await enqueueAndDrain(fixture.manager, message);
        await enqueueAndDrain(fixture.manager, revealing);

        await fixture.manager.acceptControlMessage(newALNackControlMessage(
            { v: 4, msgId: 'nack-from-b', senderId: 'b', ts: Date.now(), traceId: 'trace-web-rtc-overlay-frozen-audience' },
            await signRoomNackPayload(toOriginGapNackPayload(revealing, 'b'))
        ));
        await vi.advanceTimersByTimeAsync(100);

        expect(fixture.channels.b!.sent.map((sent) => sent.id.msgId)).toEqual([message.id.msgId, revealing.id.msgId, message.id.msgId]);
        const copies = fixture.channels.b!.sent.filter((sent) => sent.id.msgId === message.id.msgId);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['b', 'c'] });
        // The repair copy is the copy of the repaired dispatch, so `b` still sees its sibling as visited.
        expect(copies[1]!.diagnostics).toEqual(copies[0]!.diagnostics);
    });

    it.each([
        { label: 'a changed payload', change: { payload: { typeId: 'chat.message.v1', resource: '{"text":"changed"}' } } },
        { label: 'another frozen audience', change: { targets: toOriginFrozenTargets(['b'], 4) } }
    ])('refuses a re-admission that brings $label against the frozen canonical', async ({ change }) => {
        const fixture = createFixture();
        const message = createOriginReceiverMulticast('canonical');
        await enqueueAndDrain(fixture.manager, message);

        const changed = await enqueueAndDrain(fixture.manager, { ...message, ...change });

        expect(changed.verdict).toMatchObject({ kind: 'failed' });
        expect(changed.reason).toContain('Stored AL admission');
    });
});

describe('the RTC room bound on a frozen audience (R-S2c-ii-13)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each(['none', 'hop', 'receiver'] as const)(
        'refuses a %s send to a room of 300 sessions as unsupported, naming the bound and sending nothing',
        async (ack) => {
            const fixture = createFixture({ snapshot: createOriginSnapshot(toRoomSessionIds(300), 4), nextHopPeerIds: ['b', 'c'] });
            const message = { ...createOriginReceiverMulticast(`oversize-${ack}`), qos: { ack: { algo: ack } } } as const;

            const admitted = await enqueueAndDrain(fixture.manager, message);

            expect(admitted.verdict).toEqual({
                kind: 'refused',
                reason: 'unsupported',
                detail: 'RTC room multicast audience of 299 recipients exceeds the RTC room limit of 256'
            });
            expect(fixture.channels.b!.sent).toEqual([]);
            expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
                .toBeUndefined();
        }
    );

    it('settles a send held without a room snapshot rejected at its dequeue when its room exceeds the RTC room limit', async () => {
        const fixture = createFixture();
        fixture.groups.delete('room');
        const message: ALMessage = { ...createOriginReceiverMulticast('held-oversize'), qos: { durability: { algo: 'local-outbox' } } };
        const held = await fixture.manager.enqueueLegIfAbsent(message, 'hold');
        await vi.advanceTimersByTimeAsync(0);

        fixture.groups.accept('room', createOriginSnapshot(toRoomSessionIds(300), 4));
        await vi.advanceTimersByTimeAsync(5_000);

        expect(held.verdict).toMatchObject({ kind: 'admitted', queuedAttempts: 0 });
        expect(fixture.channels.b!.sent).toEqual([]);
        expect(fixture.settlements.filter((settlement) => settlement.kind === 'admission')).toEqual([
            expect.objectContaining({
                kind: 'admission',
                msgId: message.id.msgId,
                verdict: {
                    kind: 'refused',
                    reason: 'unsupported',
                    detail: 'RTC room multicast audience of 299 recipients exceeds the RTC room limit of 256'
                }
            })
        ]);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toBeUndefined();
    });

    it.each(['none', 'hop', 'receiver'] as const)('still admits a %s send to a room of 257 sessions', async (ack) => {
        const fixture = createFixture({ snapshot: createOriginSnapshot(toRoomSessionIds(257), 4), nextHopPeerIds: ['b', 'c'] });
        const message = { ...createOriginReceiverMulticast(`at-bound-${ack}`), qos: { ack: { algo: ack } } } as const;

        const admitted = await enqueueAndDrain(fixture.manager, message);

        expect(admitted.verdict).toMatchObject({ kind: 'admitted' });
        expect(fixture.channels.b!.sent).toHaveLength(1);
        expect(fixture.channels.b!.sent[0]!.targets).toMatchObject({ recipientPeerIds: expect.any(Array) });
        expect((fixture.channels.b!.sent[0]!.targets as { recipientPeerIds: readonly string[]; }).recipientPeerIds)
            .toHaveLength(256);
    });
});

/** The origin `a`, its two next hops, and filler sessions up to `count`. */
function toRoomSessionIds(count: number): readonly string[] {
    return ['a', 'b', 'c', ...Array.from({ length: count - 3 }, (_, index) => `s${index}`)];
}

describe('computeFrozenAudience', () => {
    it('names the authorized sessions except the origin, at the snapshot version the authority was read at', () => {
        const admission = toOriginAdmission(createSnapshotWithRefusedSessions(), createOriginReceiverMulticast('pure'));

        expect(computeFrozenAudience({ admission, selfPeerId: 'a', narrowing: undefined, leader: undefined, subscribeHolders: null }))
            .toEqual({ recipientPeerIds: ['b', 'c'], snapshotVersion: admission.snapshotVersion });
        expect(admission.snapshotVersion).toBe(4);
    });

    it.each<{ label: string; narrowing: ALAudienceNarrowing; recipientPeerIds: readonly string[]; }>([
        { label: 'a principal', narrowing: { kind: 'principal', principalId: 'principal-1' }, recipientPeerIds: ['b', 'd'] },
        { label: 'a list', narrowing: { kind: 'list', recipientPeerIds: ['a', 'c', 'z'] }, recipientPeerIds: ['c'] }
    ])('narrows the authorized sessions except the origin to $label', ({ narrowing, recipientPeerIds }) => {
        const admission = toOriginAdmission(createOriginPrincipalSnapshot(), createOriginReceiverMulticast('narrowed'));

        expect(computeFrozenAudience({ admission, selfPeerId: 'a', narrowing, leader: undefined, subscribeHolders: null }))
            .toEqual({ recipientPeerIds, snapshotVersion: 4 });
    });

    it.each<{ label: string; subscribeHolders: ReadonlySet<string> | null; recipientPeerIds: readonly string[]; }>([
        { label: 'no holder set (any send but a granted one)', subscribeHolders: null, recipientPeerIds: ['b', 'c', 'd'] },
        { label: 'the subscribe holders of a granted send', subscribeHolders: new Set(['a', 'c', 'z']), recipientPeerIds: ['c'] },
        { label: 'an empty holder set (a granted send nobody may subscribe to)', subscribeHolders: new Set(), recipientPeerIds: [] }
    ])('freezes the origin\'s room audience narrowed by $label', ({ subscribeHolders, recipientPeerIds }) => {
        const admission = toOriginAdmission(createOriginSnapshot(['a', 'b', 'c', 'd'], 4), createOriginReceiverMulticast('granted'));

        expect(computeFrozenAudience({ admission, selfPeerId: 'a', narrowing: undefined, leader: undefined, subscribeHolders }))
            .toEqual({ recipientPeerIds, snapshotVersion: 4 });
    });

    it('freezes a granted group-leader send to its leader only while it holds subscribe, else to none, which its refusal names no-leader', () => {
        const message: ALMessage = {
            ...createOriginReceiverMulticast('leader'),
            delivery: { ...createOriginReceiverMulticast('leader').delivery!, ack: 'group-leader' }
        };
        const admission = toOriginAdmission(toOriginDirectedSnapshot(createOriginSnapshot(['a', 'b', 'c'], 4), 'c', Date.now()), message);
        const toFrozen = (subscribeHolders: ReadonlySet<string>) => toRtcFrozenRoomMessage(message, admission, { selfPeerId: 'a', subscribeHolders });

        const subscribedLeader = toFrozen(new Set(['b', 'c']));
        const unsubscribedLeader = toFrozen(new Set(['b']));

        expect(resolveALFrozenMulticastAudience(subscribedLeader.targets)?.recipientPeerIds).toEqual(['c']);
        expect(computeRtcLeaderRefusal(subscribedLeader, message).right).toBe(subscribedLeader);
        expect(resolveALFrozenMulticastAudience(unsubscribedLeader.targets)?.recipientPeerIds).toEqual([]);
        expect(computeRtcLeaderRefusal(unsubscribedLeader, message).left).toMatchObject({ dropReasonCode: 'no-leader' });
    });
});

function toOriginAdmission(snapshot: GroupSnapshot, message: ALMessage) {
    const admission = computeRtcRoomSnapshotAdmission({
        message,
        snapshot,
        overlay: createOriginOverlay(['b', 'c']),
        selfPeerId: 'a',
        fromPeerId: undefined,
        recipientPeerId: undefined,
        ingressHopVerdict: 'judged',
        layoutChanges: { transitions: [], replacedLayoutOverlapMs: 15_000, planned: null },
        nowMs: Date.now()
    });
    if (admission.kind !== 'authorized') {
        throw new Error('The origin must be authorized in its own room');
    }
    return admission;
}

describe('the RTC leg of a principal, listed or exclusions-only room send', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('freezes a principal broadcast in its room as the principal\'s other sessions, the multicast every copy and the receipt carry', async () => {
        const fixture = createFixture({ snapshot: createOriginPrincipalSnapshot(), nextHopPeerIds: ['b', 'c'] });
        const message = createAudienceBroadcast('principal');

        const admitted = await enqueueLegAndDrain(fixture, message);

        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect(admitted.message.targets).toEqual(toAudienceFrozenTargets(['b', 'd']));
        expect(readSentTargets(fixture.channels.b!)).toEqual([toAudienceFrozenTargets(['b', 'd'])]);
        expect(readSentTargets(fixture.channels.c!)).toEqual([toAudienceFrozenTargets(['b', 'd'])]);
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['b', 'd'] });
    });

    it('freezes a listed room broadcast as the listed sessions the room holds, less the excepted ones', async () => {
        const fixture = createFixture({ snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 4), nextHopPeerIds: ['b', 'c'] });
        const message = createAudienceBroadcast('list');

        const admitted = await enqueueLegAndDrain(fixture, message);

        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect(admitted.message.targets).toEqual(toAudienceFrozenTargets(['c']));
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['c'] });
    });

    it.each(['receiver', 'none'] as const)(
        'freezes a %s room broadcast naming only its exclusions as the room\'s other sessions less the excepted ones, signed',
        async (ack) => {
            const fixture = createFixture({ snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 4), nextHopPeerIds: ['b', 'c'] });
            const message = toAck(createAudienceBroadcast('exclusions'), ack);

            const admitted = await enqueueLegAndDrain(fixture, message);

            expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
            expect(admitted.message.targets).toEqual(toAudienceFrozenTargets(['b', 'c']));
            expect(readSentTargets(fixture.channels.b!)).toEqual([toAudienceFrozenTargets(['b', 'c'])]);
            expect(fixture.channels.b!.sent[0]!.proof).toEqual(admitted.message.proof);
            expect(admitted.message.proof).toBeDefined();
        }
    );

    it.each(
        [
            { audience: 'room', recipientPeerIds: ['b', 'c', 'd'] },
            { audience: 'principal', recipientPeerIds: ['b', 'd'] },
            { audience: 'list', recipientPeerIds: ['c'] },
            { audience: 'exclusions', recipientPeerIds: ['b', 'c'] }
        ] as const
    )(
        'holds a durable $audience send admitted before its room snapshot and freezes it to $recipientPeerIds when the snapshot arrives',
        async ({ audience, recipientPeerIds }) => {
            const fixture = createFixture({ snapshot: createOriginPrincipalSnapshot(), nextHopPeerIds: ['b', 'c'] });
            fixture.groups.delete('room');
            const message = createAudienceBroadcast(audience, ORIGIN_ROOM, 'local-outbox');

            const admitted = await enqueueLegAndDrain(fixture, message);
            await vi.advanceTimersByTimeAsync(200);

            expect(admitted.verdict).toEqual({ kind: 'admitted', durable: true, queuedAttempts: 0 });
            expect([...fixture.channels.b!.sent, ...fixture.channels.c!.sent]).toEqual([]);

            fixture.groups.accept('room', createOriginPrincipalSnapshot());
            // The freezing dequeue signs this receiver send with real WebCrypto (D758), which fake time alone does not run.
            await advanceUntil(() => fixture.channels.b!.sent.length > 0);

            expect(readSentTargets(fixture.channels.b!)).toEqual([toAudienceFrozenTargets(recipientPeerIds)]);
            expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
                .toMatchObject({ mode: 'receiver', expectedPeerIds: recipientPeerIds });
        }
    );

    it('answers a replay of the held row after its freeze as the duplicate of the frozen row that replaced it', async () => {
        const fixture = createFixture({ snapshot: createOriginPrincipalSnapshot(), nextHopPeerIds: ['b', 'c'] });
        fixture.groups.delete('room');
        const admitted = await enqueueLegAndDrain(fixture, createAudienceBroadcast('list', ORIGIN_ROOM, 'local-outbox'));
        const held = await fixture.resources.workQueue.getItem(admitted.entries[0]!.key);
        fixture.groups.accept('room', createOriginPrincipalSnapshot());
        // The freezing dequeue signs this receiver send with real WebCrypto (D758), which fake time alone does not run:
        // wait until its commit replaced the held row before reading the canonical row.
        const readCanonical = async () => await fixture.resources.workQueue.getItem(admitted.entries[0]!.key);
        await advanceUntil(async () => isFrozenRow(await readCanonical()));
        const canonical = await readCanonical();

        const replayed = await enqueueLegAndDrain(fixture, JSON.parse(held!.resource));

        expect(replayed.verdict.kind).toBe('duplicate');
        expect(replayed.message.targets).toEqual(toAudienceFrozenTargets(['c']));
        expect(replayed.entries).toEqual([canonical]);
    });

    it.each(['principal', 'list', 'exclusions'] as const)(
        'hands a frozen %s broadcast past the RTC room limit over with the targets its sender gave',
        (audience) => {
            const original = createAudienceBroadcast(audience);
            const recipientPeerIds = Array.from(
                { length: AL_MESSAGE_RESOURCE_LIMITS.collectionEntries + 1 },
                (_, index) => `s${index}`
            );
            const frozen: ALMessage = {
                ...original,
                targets: { mode: 'multicast', groupRef: ORIGIN_ROOM, recipientPeerIds, snapshotVersion: 4 }
            };

            const refusal = computeRtcFrozenAudienceRefusal(frozen, original);

            expect(refusal.left?.dropReasonCode).toBe('unsupported');
            expect(refusal.left?.msg.targets).toEqual(original.targets);
        }
    );

    it('refuses a principal broadcast whose principal holds 258 sessions in the room as unsupported, handing back the targets its sender gave', async () => {
        const snapshot = createOriginSnapshot(toRoomSessionIds(258), 4);
        const fixture = createFixture({
            snapshot: {
                ...snapshot,
                activeSessions: snapshot.activeSessions.map((session) => ({ ...session, principalId: ORIGIN_PRINCIPAL_REF.principalId })),
                members: [...snapshot.members, { ...snapshot.members[0]!, principalId: ORIGIN_PRINCIPAL_REF.principalId }]
            },
            nextHopPeerIds: ['b', 'c']
        });
        const message = createAudienceBroadcast('principal');

        const admitted = await enqueueLegAndDrain(fixture, message);

        expect(admitted.verdict).toEqual({
            kind: 'refused',
            reason: 'unsupported',
            detail: 'RTC room multicast audience of 257 recipients exceeds the RTC room limit of 256'
        });
        expect(admitted.message.targets).toEqual(message.targets);
        expect(fixture.channels.b!.sent).toEqual([]);
    });

    it.each(['receiver', 'none'] as const)(
        'refuses a %s room broadcast naming only its exclusions in a room of 300 as unsupported, handing back the targets its sender gave',
        async (ack) => {
            const fixture = createFixture({ snapshot: createOriginSnapshot(toRoomSessionIds(300), 4), nextHopPeerIds: ['b', 'c'] });
            const message = toAck(createAudienceBroadcast('exclusions'), ack);

            const admitted = await enqueueLegAndDrain(fixture, message);

            expect(admitted.verdict).toEqual({
                kind: 'refused',
                reason: 'unsupported',
                detail: 'RTC room multicast audience of 299 recipients exceeds the RTC room limit of 256'
            });
            expect(admitted.message.targets).toEqual(message.targets);
            expect(fixture.channels.b!.sent).toEqual([]);
        }
    );

    it.each(['world', 'all', 'principal'] as const)(
        'refuses a %s broadcast that names no room as unsupported, sending nothing',
        async (scope) => {
            const fixture = createFixture();
            const message = createRoomlessBroadcast(scope);

            const admitted = await enqueueLegAndDrain(fixture, message);

            expect(admitted.verdict).toEqual({
                kind: 'refused',
                reason: 'unsupported',
                detail: `RTC carries room audiences only: a ${scope} broadcast is unsupported`
            });
            expect(fixture.channels.b!.sent).toEqual([]);
        }
    );
});

const AUDIENCE_FLOORS = { minSnapshotVersion: 4, rosterVersion: 4 } as const;

/** The frozen multicast of an audience send keeps the roster fence its sender stamped. */
function toAudienceFrozenTargets(recipientPeerIds: readonly string[]): ALTargets {
    return { ...toOriginFrozenTargets(recipientPeerIds, 4), ...AUDIENCE_FLOORS };
}

function createAudienceBroadcast(
    audience: 'room' | 'principal' | 'list' | 'exclusions',
    groupRef = ORIGIN_ROOM,
    durability: 'volatile' | 'local-outbox' = 'volatile'
): ALMessage {
    const route = { topicId: 'chat', resourceId: `narrowed-${audience}`, contextId: groupRef.groupId };
    const options = {
        ack: 'all-logical-recipients',
        reliability: 'at-least-once',
        ttlMs: 30_000,
        qos: { durability: { algo: durability } },
        ...AUDIENCE_FLOORS
    } as const;
    if (audience === 'room') {
        return newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route,
            groupRef,
            typeId: 'chat.message.v1',
            resource: {},
            options
        });
    }
    if (audience === 'exclusions') {
        return newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route,
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: {},
            options: { ...options, groupRef, exceptPeerIds: ['d'] }
        });
    }
    return audience === 'principal'
        ? newALPrincipalBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route,
            target: { groupRef, principalRef: ORIGIN_PRINCIPAL_REF },
            typeId: 'chat.message.v1',
            resource: {},
            options
        })
        : newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route,
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: {},
            options: {
                ...options,
                groupRef,
                recipientPeerIds: ['c', 'd', 'z'],
                exceptPeerIds: ['d']
            }
        });
}

/** The send asking `ack` instead: `none` asks no receipt and is carried best-effort. */
function toAck(message: ALMessage, ack: 'receiver' | 'none'): ALMessage {
    return ack === 'receiver' ? message : { ...message, delivery: { reliability: 'best-effort', ack: 'none' } };
}

function createRoomlessBroadcast(scope: 'world' | 'all' | 'principal'): ALMessage {
    const route = { topicId: 'chat', resourceId: `roomless-${scope}`, contextId: 'app' };
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route,
        scope: 'world',
        typeId: 'chat.message.v1',
        resource: {},
        options: { ttlMs: 30_000 }
    });
    return scope === 'principal'
        ? { ...message, targets: { mode: 'broadcast', scope, principalRef: ORIGIN_PRINCIPAL_REF } }
        : { ...message, targets: { mode: 'broadcast', scope } };
}

async function enqueueLegAndDrain(fixture: RtcOriginOverlayFixture, message: ALMessage) {
    const result = await fixture.manager.enqueueLegIfAbsent(message, 'hold');
    await vi.advanceTimersByTimeAsync(0);
    return result;
}

/** Sessions a snapshot still lists but the room authority refuses: `x` has an expired lease, `y` was removed. */
function createSnapshotWithRefusedSessions(): GroupSnapshot {
    const snapshot = createOriginSnapshot(['a', 'b', 'c', 'x', 'y'], 4);
    return {
        ...snapshot,
        activeSessions: snapshot.activeSessions.map((session) => session.sessionId === 'x' ? { ...session, expiresAtEpochMs: Date.now() } : session),
        members: snapshot.members.map((member) => member.principalId === 'y' ? toRemovedMember(member) : member)
    };
}

function toRemovedMember(member: GroupMember): GroupMember {
    return { ...member, status: 'removed', left: null, removed: member.updated, banned: null };
}

describe('the sent positions an RTC origin records for its frozen audience', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('records nothing when the origin re-plans a stored keyed frame', () => {
        const fixture = createFixture();
        const stored = toKeyedFrame({ ...createOriginReceiverMulticast('stored'), targets: toOriginFrozenTargets(['b', 'c'], 4) });

        // The stage planner is the manager's own; element access reaches it without widening its type.
        expect(fixture.manager['planOutgoingMessage'](stored, 'replan').recordsSentPositions).toBeUndefined();
        expect(fixture.manager['planOutgoingMessage'](stored, 'admission').recordsSentPositions).toEqual(['b', 'c']);
    });

    it('stamps a keyed receiver members-topic multicast with its record, which its proof signs and every frozen recipient carries', async () => {
        const fixture = createFixture();

        const admitted = await enqueueLegAndDrain(fixture, toKeyedFrame(createOriginReceiverMulticast('members-keyed')));

        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect(admitted.message.ordering).toEqual({ orderingKey: 'chat', epoch: 1, seq: 1, priorSeqByRecipient: {} });
        expect(admitted.message.proof).toBeDefined();
        expect([...fixture.channels.b!.sent, ...fixture.channels.c!.sent].map((sent) => [sent.ordering, sent.proof])).toEqual([
            [admitted.message.ordering, admitted.message.proof],
            [admitted.message.ordering, admitted.message.proof]
        ]);
    });

    it('mints the next sequence of an own room send that names its key alone, from its durable lane, and records it', async () => {
        const fixture = createFixture();

        const first = await enqueueLegAndDrain(fixture, toMintingFrame(createOriginReceiverMulticast('minted-1')));
        const second = await enqueueLegAndDrain(fixture, toMintingFrame(createOriginReceiverMulticast('minted-2')));

        expect(first.verdict, first.reason).toMatchObject({ kind: 'admitted', durable: true });
        expect(second.verdict, second.reason).toMatchObject({ kind: 'admitted', durable: true });
        expect([first.message.ordering, second.message.ordering]).toEqual([
            { orderingKey: 'chat', seq: 1, priorSeqByRecipient: {} },
            { orderingKey: 'chat', seq: 2, priorSeqByRecipient: {} }
        ]);
        expect(fixture.channels.b!.sent.map((sent) => sent.ordering?.seq)).toEqual([1, 2]);
    });
});

function toMintingFrame(message: ALMessage): ALMessage {
    return { ...message, ordering: { orderingKey: 'chat' } };
}

function toKeyedFrame(message: ALMessage): ALMessage {
    return { ...message, ordering: { orderingKey: 'chat', epoch: 1, seq: 1 } };
}

/** Whether an outbox row holds a frozen room multicast. */
function isFrozenRow(entry: { readonly resource: string; } | null | undefined): boolean {
    return entry !== undefined && entry !== null && (JSON.parse(entry.resource) as ALMessage).targets?.mode === 'multicast';
}
