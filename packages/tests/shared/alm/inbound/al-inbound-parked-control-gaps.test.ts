import { createTestALInboundControlAdmission } from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodeALNackPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALMessageRejection } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { ALAdmissionCorruptionError } from '@shared/alm/al-admission-decoder.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { isALIdentityConflictNack } from '@shared/alm/delivery/al-control-identity-conflict.ts';
import { createALInboundAdmissionStore, type ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime, ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { decodeALInboundWorkEntry, toALInboundWorkType } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createInboundTestRuntime, runInboundWorkDueNow } from '../inbound-runtime-test-fixture.ts';
import { readInboundTestAcknowledgements } from '../read-inbound-test-acknowledgements.ts';

import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';

/** `sender`'s message the WS server relays to `receiver`, whose ACK it owes `sender`. */
const message: ALMessage = {
    id: { v: 4, msgId: 'message', senderId: 'sender', ts: 1_800_000_000_000, traceId: 'trace-parked-control-gaps' },
    route: { topicId: 'chat', resourceId: 'resource', contextId: 'room' },
    payload: { typeId: 'chat', resource: '{"text":"hello"}' }
};
const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };
const RECEIVER_SOCKET: ALInboundMessageRuntime.Source = { kind: 'ws-client', peerId: 'receiver', authenticatedScope: SCOPE };

afterEach(() => vi.restoreAllMocks());

describe('a second, differing control for a parked control\'s slot (gap 1)', () => {
    it('refuses a differing control whose slot a parked control holds, keeping the parked one', async () => {
        const { stores, control, backend } = await createParkedAckFixture();
        const parkedRows = await readParkedRows(stores);
        loseNextWrite(backend);

        expect(await control.admit(toAck(2), RECEIVER_SOCKET)).toEqual({
            kind: 'rejected',
            reason: 'Another control holds the identity of control ack from receiver',
            senderNack: 'identity-conflict'
        });
        expect(await readParkedControls(stores)).toEqual([toAck(1)]);
        expect(await readParkedRows(stores)).toEqual(parkedRows);
    });

    it('answers a repeat of the parked control pending-control and writes nothing', async () => {
        const { stores, control, backend } = await createParkedAckFixture();
        const parkedRows = await readParkedRows(stores);
        loseNextWrite(backend);

        expect(await control.admit(toAck(1), RECEIVER_SOCKET)).toEqual({ kind: 'pending-control' });
        expect(await readParkedRows(stores)).toEqual(parkedRows);
    });

    it('answers a repeat that differs only in its per-copy transport fields pending-control and writes nothing', async () => {
        const { stores, control, backend } = await createParkedAckFixture();
        const parkedRows = await readParkedRows(stores);
        loseNextWrite(backend);

        expect(await control.admit(toRelayedCopy(toAck(1)), RECEIVER_SOCKET)).toEqual({ kind: 'pending-control' });
        expect(await readParkedRows(stores)).toEqual(parkedRows);
    });

    it('fails closed on a parked control slot whose row does not decode', async () => {
        const { stores, control, backend } = await createParkedAckFixture();
        const [parked] = await readParkedRows(stores);
        await stores.workQueue.enqueue({ ...parked!, resource: '{"namespace":"parked-control-gaps"}' });
        loseNextWrite(backend);

        await expect(control.admit(toAck(2), RECEIVER_SOCKET)).rejects.toBeInstanceOf(ALAdmissionCorruptionError);
    });
});

describe('the identity-conflict NACK a refused control\'s sender is answered with', () => {
    it('answers the sender when this runtime refuses the control, and hands nothing over', async () => {
        const { stores } = await createRelayStores();
        const handedOver: string[] = [];
        const fixture = createRelayRuntime(stores, {
            onControlMessage: async (msg) => {
                handedOver.push(msg.id.msgId);
            }
        });
        await fixture.runtime.ready();
        vi.spyOn(stores.admissionStore, 'commitBundle').mockResolvedValue('conflict');

        expect((await fixture.runtime.admitIncomingMessage(toAck(1), RECEIVER_SOCKET)).right).toEqual({ kind: 'pending-admission' });
        expect((await fixture.runtime.admitIncomingMessage(toAck(2), RECEIVER_SOCKET)).right).toEqual({ kind: 'control', handled: false });

        expect(handedOver).toEqual([]);
        expect(fixture.controlSends.flat().map(toSentNack)).toEqual([IDENTITY_CONFLICT_NACK]);
    });

    it('answers the sender when the outbound owner refuses the control it was handed', async () => {
        const fixture = createRelayRuntime((await createRelayStores()).stores, {
            onControlMessage: async () => ({ kind: 'rejected', reason: 'held', senderNack: 'identity-conflict' })
        });
        await fixture.runtime.ready();

        expect((await fixture.runtime.admitIncomingMessage(toServerMessageAck(), RECEIVER_SOCKET)).right).toEqual({
            kind: 'control',
            handled: false
        });
        expect(fixture.controlSends.flat().map(toSentNack)).toEqual([IDENTITY_CONFLICT_NACK]);
    });
});

describe('a parked control the outbound owner refuses on its replay', () => {
    it('answers the sender with the identity-conflict NACK and completes its row', async () => {
        const replay = await replayRefusedParkedAck({ failsNack: false });

        expect(replay.nacks.map(toSentNack)).toEqual([IDENTITY_CONFLICT_NACK]);
        expect(replay.droppedNacks).toBe(0);
        expect(await readParkedControls(replay.stores)).toEqual([]);
    });

    it('completes its row when the NACK\'s hand-off fails, counting the NACK as dropped', async () => {
        const replay = await replayRefusedParkedAck({ failsNack: true });

        expect(replay.nacks.map(toSentNack)).toEqual([IDENTITY_CONFLICT_NACK]);
        expect(replay.droppedNacks).toBe(1);
        expect(await readParkedControls(replay.stores)).toEqual([]);
    });
});

describe('an identity-conflict NACK whose hand-off fails', () => {
    it('keeps this runtime\'s refusal and counts the NACK as dropped', async () => {
        const { stores } = await createRelayStores();
        const parkLosses = new ALInboundParkLosses();
        const fixture = createRelayRuntime(stores, { failControlSend: isALIdentityConflictNack, parkLosses });
        await fixture.runtime.ready();
        vi.spyOn(stores.admissionStore, 'commitBundle').mockResolvedValue('conflict');
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);

        expect((await fixture.runtime.admitIncomingMessage(toAck(1), RECEIVER_SOCKET)).right).toEqual({ kind: 'pending-admission' });
        expect((await fixture.runtime.admitIncomingMessage(toAck(2), RECEIVER_SOCKET)).right).toEqual({ kind: 'control', handled: false });

        expect(fixture.controlSends.flat().map(toSentNack)).toEqual([IDENTITY_CONFLICT_NACK]);
        expect(parkLosses.getDroppedIdentityConflictNacks()).toBe(1);
    });

    it('keeps the outbound owner\'s refusal and counts the NACK as dropped', async () => {
        const parkLosses = new ALInboundParkLosses();
        const fixture = createRelayRuntime((await createRelayStores()).stores, {
            onControlMessage: async () => ({ kind: 'rejected', reason: 'held', senderNack: 'identity-conflict' }),
            failControlSend: isALIdentityConflictNack,
            parkLosses
        });
        await fixture.runtime.ready();
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);

        expect((await fixture.runtime.admitIncomingMessage(toServerMessageAck(), RECEIVER_SOCKET)).right).toEqual({
            kind: 'control',
            handled: false
        });
        expect(parkLosses.getDroppedIdentityConflictNacks()).toBe(1);
    });
});

describe('a parked relayed ACK replayed after the WS server stops admitting it (gap 2)', () => {
    it('does not commit the replay of an ACK the relay now refuses, hands nothing over and completes its row', async () => {
        const replay = await replayParkedRelayedAck({ revokes: true });

        expect(replay.acks).toEqual([]);
        // The replay asked the relay again, in the scope the acknowledged message was admitted in.
        expect(replay.rejectionReads).toEqual([['admitted', SCOPE], ['refused', SCOPE]]);
        expect(replay.replayOutcomes).toEqual([
            ['pending', 'pending-admission'],
            ['unauthorized', 'unauthorized']
        ]);
        expect(replay.handedOver).toEqual([]);
        expect(await readParkedControls(replay.stores)).toEqual([]);
    });

    it('commits the replay of an ACK the relay still admits', async () => {
        const replay = await replayParkedRelayedAck({ revokes: false });

        expect(replay.acks).toEqual(['receiver']);
        expect(replay.rejectionReads).toEqual([['admitted', SCOPE], ['admitted', SCOPE]]);
        expect(replay.handedOver).toEqual(['ack']);
        expect(await readParkedControls(replay.stores)).toEqual([]);
    });
});

interface ParkedAckFixture {
    readonly backend: InMemoryAdmissionBackend;
    readonly stores: ALInboundRuntimeStores;
    readonly control: ReturnType<typeof createTestALInboundControlAdmission>;
}

/** The relay row of `message`, and `receiver`'s first ACK (observed at 1) parked by a lost commit. */
async function createParkedAckFixture(): Promise<ParkedAckFixture> {
    const { backend, stores } = await createRelayStores();
    const control = createTestALInboundControlAdmission({
        ...stores,
        carrier: 'ws',
        nowMs: Date.now,
        newControlId: () => 'generated-control'
    });
    loseNextWrite(backend);
    expect(await control.admit(toAck(1), RECEIVER_SOCKET)).toEqual({ kind: 'pending-control' });
    return { backend, stores, control };
}

function loseNextWrite(backend: InMemoryAdmissionBackend): void {
    vi.spyOn(backend, 'write').mockImplementationOnce(() => {
        throw new ALAdmissionBackendConflictError('simulated concurrent commit');
    });
}

interface ParkedAckReplay {
    readonly stores: ALInboundRuntimeStores;
    /** Who the relay row's committed ACK history names. */
    readonly acks: readonly string[];
    /** What each `readRelayedAckRejection` call answered, and the sender scope it was asked in, in call order. */
    readonly rejectionReads: readonly (readonly ['admitted' | 'refused', StateScope])[];
    /** The `admission-outcome` events stated for the ACK: its first admission, then a refused replay's. */
    readonly replayOutcomes: readonly (readonly [string, string])[];
    /** The controls handed over to the outbound owner. */
    readonly handedOver: readonly string[];
}

/**
 * The WS server's runtime admits `receiver`'s ACK to `sender` after `readRelayedAckRejection` admits it; its commit is
 * lost and, when `revokes`, the relay stops admitting `receiver` as it is lost, so only the replay runs after that.
 */
async function replayParkedRelayedAck(input: Readonly<{ revokes: boolean; }>): Promise<ParkedAckReplay> {
    const { backend, stores } = await createRelayStores();
    const rejectionReads: (readonly ['admitted' | 'refused', StateScope])[] = [];
    const handedOver: string[] = [];
    let revoked = false;
    const refusal: ALMessageRejection = { code: 'unauthorized', message: 'receiver is no longer in the receipt audience' };
    const fixture = createRelayRuntime(stores, {
        readRelayedAckRejection: async (_ack, _identity, senderScope) => {
            rejectionReads.push([revoked ? 'refused' : 'admitted', senderScope]);
            return revoked ? refusal : undefined;
        },
        onControlMessage: async (msg) => {
            handedOver.push(msg.id.msgId);
        }
    });
    await fixture.runtime.ready();
    vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementationOnce(async () => {
        revoked = input.revokes;
        return 'conflict';
    });

    expect((await fixture.runtime.admitIncomingMessage(toAck(1), RECEIVER_SOCKET)).right).toEqual({ kind: 'pending-admission' });
    await runInboundWorkDueNow(fixture);

    const stored = await readInboundTestAcknowledgements({
        backend,
        namespace: stores.admissionStore.namespace,
        msgId: message.id.msgId,
        senderId: message.id.senderId
    });
    return {
        stores,
        acks: stored.acks.map((ack) => ack.fromPeerId),
        rejectionReads,
        replayOutcomes: fixture.diagnostics.flatMap((event) =>
            event.kind === 'admission-outcome' && event.msgId === 'ack' ? [[event.outcome, event.reason] as const] : []
        ),
        handedOver
    };
}

interface RefusedParkedAckReplay {
    readonly stores: ALInboundRuntimeStores;
    /** The identity-conflict NACKs the runtime handed to its carrier. */
    readonly nacks: readonly ALMessage[];
    readonly droppedNacks: number;
}

/** `receiver`'s ACK parks on a lost commit; its replay commits, and the outbound owner it is handed to refuses it. */
async function replayRefusedParkedAck(input: Readonly<{ failsNack: boolean; }>): Promise<RefusedParkedAckReplay> {
    const { stores } = await createRelayStores();
    const parkLosses = new ALInboundParkLosses();
    const fixture = createRelayRuntime(stores, {
        onControlMessage: async () => ({ kind: 'rejected', reason: 'held', senderNack: 'identity-conflict' }),
        failControlSend: (msg) => input.failsNack && isALIdentityConflictNack(msg),
        parkLosses
    });
    await fixture.runtime.ready();
    vi.spyOn(stores.admissionStore, 'commitBundle').mockResolvedValueOnce('conflict');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect((await fixture.runtime.admitIncomingMessage(toAck(1), RECEIVER_SOCKET)).right).toEqual({ kind: 'pending-admission' });
    await runInboundWorkDueNow(fixture);

    return {
        stores,
        nacks: fixture.controlSends.flat().filter(isALIdentityConflictNack),
        droppedNacks: parkLosses.getDroppedIdentityConflictNacks()
    };
}

/** The NACK `receiver` is owed for its ACK `ack`: from the server, speaking for the server, about the ACK's own id. */
const IDENTITY_CONFLICT_NACK = {
    envelope: { senderId: 'server', toPeerId: 'receiver' },
    msgId: 'ack',
    fromPeerId: 'server',
    toPeerId: 'receiver',
    logicalRecipientPeerId: 'server',
    originPeerId: 'receiver',
    reason: 'identity-conflict'
};

function toSentNack(msg: ALMessage): typeof IDENTITY_CONFLICT_NACK {
    const nack = decodeALNackPayload(JSON.parse(msg.payload.resource));
    return {
        envelope: { senderId: msg.id.senderId, toPeerId: msg.targets?.mode === 'unicast' ? msg.targets.toPeerId : '' },
        msgId: nack.msgId,
        fromPeerId: nack.fromPeerId,
        toPeerId: nack.toPeerId,
        logicalRecipientPeerId: nack.logicalRecipientPeerId,
        originPeerId: nack.originPeerId,
        reason: nack.reason
    };
}

/** The WS server's runtime over a relay's stores: it admits every ACK a session relays for its origin. */
function createRelayRuntime(
    stores: ALInboundRuntimeStores,
    input: Pick<Parameters<typeof createInboundTestRuntime>[0], 'onControlMessage' | 'readRelayedAckRejection' | 'failControlSend' | 'parkLosses'>
): ReturnType<typeof createInboundTestRuntime> {
    return createInboundTestRuntime({
        stores,
        failControlSend: input.failControlSend,
        parkLosses: input.parkLosses,
        carrier: 'ws',
        effectWorkerId: 'server-worker',
        selfPeerId: 'server',
        readRelayedAckRejection: input.readRelayedAckRejection ?? (async () => undefined),
        onControlMessage: input.onControlMessage
    });
}

/** A relay's stores holding `message`'s row: an ACK owed by `receiver`, to be relayed to `sender`. */
async function createRelayStores(): Promise<{ backend: InMemoryAdmissionBackend; stores: ALInboundRuntimeStores; }> {
    const state = createInMemoryALAdmissionState();
    const backend = new InMemoryAdmissionBackend(state, Date.now);
    const admissionStore = createALInboundAdmissionStore({
        nowMs: Date.now,
        namespace: 'parked-control-gaps',
        backend,
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    await seedRelayRow(admissionStore);
    return { backend, stores: { admissionStore, workQueue: state.workQueue } };
}

async function seedRelayRow(admissionStore: ALInboundAdmissionStore): Promise<void> {
    const source: ALInboundMessageRuntime.Source = { kind: 'ws-client', peerId: 'sender', authenticatedScope: SCOPE };
    const nowMs = Date.now();
    const expireAtTimestamp = nowMs + 60_000;
    const read = await admissionStore.readIncomingMessage({
        selfPeerId: 'server',
        orderingObserver: 'addressed',
        msg: message,
        source,
        nowMs,
        prePlan: planALMessageHandling(message, { selfPeerId: 'server', nowMs })
    });
    const { msgId, senderId } = message.id;
    expect(
        await admissionStore.commitBundle({
            admissionExpiresAtMs: null,
            senderId,
            observations: read.observations,
            mutations: [{
                kind: 'set-msg-owner',
                value: { msgId, senderId, source, supersedenceKey: null, deliveredLocally: true, originAuthenticated: false },
                expireAtTimestamp
            }, {
                kind: 'set-control-pending',
                msgId,
                senderId,
                value: {
                    kind: 'pending',
                    value: {
                        toPeerId: 'sender',
                        status: 'subtree-complete',
                        localReady: true,
                        expectedFromPeerIds: ['receiver'],
                        ackedFromPeerIds: [],
                        outsideAudiencePeerIds: [],
                        expireAtTimestamp,
                        carrier: 'ws'
                    }
                },
                expireAtTimestamp
            }, {
                kind: 'set-control-owners',
                msgId,
                value: { ambiguous: false, values: [{ peerId: 'receiver', senderId }] },
                expireAtTimestamp
            }],
            durableEffects: []
        })
    ).toBe('committed');
}

/** `receiver`'s ACK of `message` to its origin under one control identity; only its observation time differs. */
function toAck(observedAtEpochMs: number): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: 'ack', ts: 1, senderId: 'receiver', traceId: 'trace-parked-control-gaps' },
        toTestALAckPayload({
            ackedMsgId: message.id.msgId,
            originPeerId: message.id.senderId,
            logicalRecipientPeerId: 'receiver',
            fromPeerId: 'receiver',
            toPeerId: message.id.senderId,
            status: 'delivered',
            observedAtEpochMs,
            carrier: 'ws'
        })
    );
}

/** The same control as a relay or the cluster outbox carries it: only its per-copy transport fields differ. */
function toRelayedCopy(control: ALMessage): ALMessage {
    return {
        ...control,
        forwarding: { overlayId: 'overlay-2', nextHopPeerIds: ['server'] },
        constraints: { ...control.constraints, ttlHops: 3, expiresAtMs: Date.now() + 30_000 },
        diagnostics: { visitedPeerIds: ['relay'] }
    };
}

/** An ACK of the server's own message: no relay row admits it, so it goes to the outbound owner. */
function toServerMessageAck(): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: 'ack', ts: 1, senderId: 'receiver', traceId: 'trace-parked-control-gaps' },
        toTestALAckPayload({
            ackedMsgId: 'server-message',
            originPeerId: 'server',
            logicalRecipientPeerId: 'receiver',
            fromPeerId: 'receiver',
            toPeerId: 'server',
            status: 'delivered',
            observedAtEpochMs: 1,
            carrier: 'ws'
        })
    );
}

/** The lane's waiting work rows, as the queue holds them. */
async function readParkedRows(stores: ALInboundRuntimeStores): Promise<readonly ResourceEntry[]> {
    const page = await stores.workQueue.readWorkPage({
        typeId: toALInboundWorkType(stores.admissionStore.namespace, 'ws'),
        status: EntityStatus.NEW,
        maxToRead: 10,
        order: 'key',
        cursor: null
    });
    return page.entries;
}

/** The controls the lane's parked `admit-control` rows hold. */
async function readParkedControls(stores: ALInboundRuntimeStores): Promise<readonly ALMessage[]> {
    return (await readParkedRows(stores)).flatMap((entry) => {
        const { payload } = decodeALInboundWorkEntry(entry, stores.admissionStore.namespace);
        return payload.kind === 'admit-control' ? [payload.msg] : [];
    });
}
