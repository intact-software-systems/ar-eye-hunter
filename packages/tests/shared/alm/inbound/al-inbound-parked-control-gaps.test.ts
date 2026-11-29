import { createTestALInboundControlAdmission } from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALMessageRejection } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALInboundAdmissionStore, type ALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime, ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { decodeALInboundWorkEntry, toALInboundWorkType } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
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
    // Pins gap 1: the slot is (sender, control msgId) and `retainIfAbsent` keeps the first row, yet the second
    // control is answered `pending-control`. The fix flips this to `it`.
    it.fails('refuses a differing control whose slot a parked control holds, keeping the parked one', async () => {
        const { stores, control, backend } = await createParkedAckFixture();
        loseNextWrite(backend);

        expect(await control.admit(toAck(2), RECEIVER_SOCKET)).toMatchObject({ kind: 'rejected' });
        expect(await readParkedControls(stores)).toEqual([toAck(1)]);
    });

    it('today answers the differing control pending-control and keeps only the parked one', async () => {
        const { stores, control, backend } = await createParkedAckFixture();
        loseNextWrite(backend);

        expect(await control.admit(toAck(2), RECEIVER_SOCKET)).toEqual({ kind: 'pending-control' });
        // Nothing of the second control is stored: the replay will admit the first.
        expect(await readParkedControls(stores)).toEqual([toAck(1)]);
    });
});

describe('a parked relayed ACK replayed after the WS server stops admitting it (gap 2)', () => {
    // Pins gap 2: the runtime reads `readRelayedAckRejection` (the server's current receipt audience) before it admits a
    // socket's ACK, but the parked control keeps only `msg` and `carrier`, and its replay re-runs the store admission
    // alone. The fix flips this to `it`.
    it.fails('does not commit the replay of an ACK the relay now refuses', async () => {
        const { acks } = await replayRelayedAckAfterRevocation();

        expect(acks).toEqual([]);
    });

    it('today commits that replay under the authorization its first admission read', async () => {
        const { acks, rejectionReads } = await replayRelayedAckAfterRevocation();

        expect(acks).toEqual(['receiver']);
        // Only the first admission asked the relay; the replay never did.
        expect(rejectionReads).toEqual(['admitted']);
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

interface RevokedReplay {
    /** Who the relay row's committed ACK history names. */
    readonly acks: readonly string[];
    /** What each `readRelayedAckRejection` call answered, in call order. */
    readonly rejectionReads: readonly ('admitted' | 'refused')[];
}

/**
 * The WS server's runtime admits `receiver`'s ACK to `sender` after `readRelayedAckRejection` admits it; its commit is
 * lost and the relay stops admitting `receiver` as it is lost, so only the replay runs after the revocation.
 */
async function replayRelayedAckAfterRevocation(): Promise<RevokedReplay> {
    const { backend, stores } = await createRelayStores();
    const rejectionReads: ('admitted' | 'refused')[] = [];
    let revoked = false;
    const refusal: ALMessageRejection = { code: 'unauthorized', message: 'receiver is no longer in the receipt audience' };
    const fixture = createInboundTestRuntime({
        stores,
        carrier: 'ws',
        effectWorkerId: 'server-worker',
        selfPeerId: 'server',
        readRelayedAckRejection: async () => {
            rejectionReads.push(revoked ? 'refused' : 'admitted');
            return revoked ? refusal : undefined;
        }
    });
    await fixture.runtime.ready();
    vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementationOnce(async () => {
        revoked = true;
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
    return { acks: stored.acks.map((ack) => ack.fromPeerId), rejectionReads };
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

/** The controls the lane's parked `admit-control` rows hold. */
async function readParkedControls(stores: ALInboundRuntimeStores): Promise<readonly ALMessage[]> {
    const page = await stores.workQueue.readWorkPage({
        typeId: toALInboundWorkType(stores.admissionStore.namespace, 'ws'),
        status: EntityStatus.NEW,
        maxToRead: 10,
        order: 'key',
        cursor: null
    });
    return page.entries.flatMap((entry) => {
        const { payload } = decodeALInboundWorkEntry(entry, stores.admissionStore.namespace);
        return payload.kind === 'admit-control' ? [payload.msg] : [];
    });
}
