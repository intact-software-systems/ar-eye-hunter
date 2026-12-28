import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createTestALInboundControlAdmission } from '@shared-test/shared/create-test-al-inbound-work-port.ts';
import { decodeALAcks, toALAckMessages } from '@shared/al-contracts/al-ack-bundle.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    newALNackControlMessage,
    type ALAckPayload,
    type ALAckStatus,
    type ALPendingAckSnapshot
} from '@shared/al-contracts/al-control.ts';
import { AL_MESSAGE_RESOURCE_LIMITS } from '@shared/al-contracts/al-message-resource-limits.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import {
    computeALInboundWorkEntry,
    decodeALInboundWorkEntry,
    toALInboundWorkType
} from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { computeALInboundControlAdmission } from '@shared/alm/inbound/control/compute-al-inbound-control-admission.ts';
import {
    readALInboundMessageAuthorization,
    toALInboundReceiver
} from '@shared/alm/inbound/read-al-inbound-message-authorization.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import * as signingInput from '@shared/signature/to-classified-signing-input.ts';

import { toTestALAckPayload, toTestALNackPayload, toTestSignatureProof } from '../../../al-control-test-payloads.ts';
import { readInboundTestAcknowledgements } from '../read-inbound-test-acknowledgements.ts';

import '../../../setup-browser-indexeddb.ts';

const NAMESPACE = 'inbound';
const CHILD: ALInboundMessageRuntime.Source = { kind: 'rtc-peer', peerId: 'child' };
const COUNTED = ['child', 'b', 'c', 'd', 'e'];
const MESSAGE: ALMessage = {
    id: { v: 4, msgId: 'message', senderId: 'origin', ts: 1_800_000_000_000, traceId: 'trace-ack-bundle' },
    route: { topicId: 'chat', resourceId: 'resource', contextId: 'room' },
    payload: { typeId: 'chat', resource: '{"text":"hello"}' }
};

afterEach(() => vi.restoreAllMocks());

/** One ACK of a frame from `child`, about a recipient below it unless `fields` say otherwise. */
function toAck(logicalRecipientPeerId: string, fields: Partial<ALAckPayload> = {}): ALAckPayload {
    return toTestALAckPayload({
        ackedMsgId: MESSAGE.id.msgId,
        originPeerId: MESSAGE.id.senderId,
        fromPeerId: 'child',
        toPeerId: 'relay',
        logicalRecipientPeerId,
        proof: toTestSignatureProof(1 + COUNTED.indexOf(logicalRecipientPeerId)),
        ...fields
    });
}

let frameCount = 0;

/** The one frame that carries `acks`. */
function toFrame(acks: readonly ALAckPayload[]): ALMessage {
    frameCount += 1;
    const frames = toALAckMessages({
        id: { v: 4, msgId: `frame-${frameCount}`, senderId: 'child', ts: 1, traceId: MESSAGE.id.traceId },
        acks
    });
    expect(frames).toHaveLength(1);
    return frames[0]!;
}

function createBackend(kind: 'memory' | 'indexed-db') {
    return kind === 'memory'
        ? new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now)
        : new IndexedDbAdmissionBackend({
            schemaId: AL_ADMISSION_SCHEMA_ID,
            onStorageReset: () => {},
            dbName: `ack-bundle-${crypto.randomUUID()}`,
            storeName: 'entries',
            nowMs: Date.now,
            workNowMs: Date.now,
            newWriteToken: crypto.randomUUID.bind(crypto),
            observer: createPassThroughIndexedDbOperationObserver()
        });
}

/** A relay that delivered `MESSAGE` itself and waits for `child`, which speaks for the recipients below it too. */
async function createRelay(kind: 'memory' | 'indexed-db') {
    const backend = createBackend(kind);
    const { workQueue } = backend;
    const admissionStore = createALInboundAdmissionStore({
        nowMs: Date.now,
        namespace: NAMESPACE,
        backend,
        orderingTrackTtlMs: 60_000,
        supersedenceTrackTtlMs: 60_000,
        retention: normalizeALRuntimeStoreRetention(),
        maxOrderingTracks: undefined,
        maxDeliveredMarkers: undefined
    });
    const nowMs = Date.now();
    const source = { kind: 'rtc-peer', peerId: 'origin' } as const;
    const { observations } = await admissionStore.readIncomingMessage({
        selfPeerId: 'relay',
        orderingObserver: 'addressed',
        msg: MESSAGE,
        source,
        nowMs,
        prePlan: planALMessageHandling(MESSAGE, { selfPeerId: 'relay', nowMs })
    });
    const { msgId, senderId } = MESSAGE.id;
    const expireAtTimestamp = nowMs + 60_000;
    const pending: ALPendingAckSnapshot = {
        toPeerId: 'parent',
        status: 'subtree-complete',
        localReady: true,
        expectedFromPeerIds: ['child'],
        ackedFromPeerIds: [],
        upwardAudiencePeerIds: COUNTED,
        outsideAudiencePeerIds: [],
        expireAtTimestamp,
        carrier: 'rtc'
    };
    expect(
        await admissionStore.commitBundle({
            admissionExpiresAtMs: null,
            senderId,
            observations,
            mutations: [
                {
                    kind: 'set-msg-owner',
                    value: { msgId, senderId, source, supersedenceKey: null, deliveredLocally: true },
                    expireAtTimestamp
                },
                { kind: 'set-control-pending', msgId, senderId, value: { kind: 'pending', value: pending }, expireAtTimestamp },
                {
                    kind: 'set-control-owners',
                    msgId,
                    value: { ambiguous: false, values: [{ peerId: 'child', senderId }] },
                    expireAtTimestamp
                }
            ],
            durableEffects: []
        })
    ).toBe('committed');
    const write = backend.write.bind(backend);
    let controlCount = 0;
    const control = createTestALInboundControlAdmission({
        carrier: 'rtc',
        admissionStore,
        workQueue,
        nowMs: Date.now,
        newControlId: () => `control-${controlCount += 1}`
    });
    const readRows = async () => {
        const page = await workQueue.readWorkPage({
            typeId: toALInboundWorkType(NAMESPACE, 'rtc'),
            status: EntityStatus.NEW,
            maxToRead: 100,
            order: 'key',
            cursor: null
        });
        return page.entries.map((entry) => decodeALInboundWorkEntry(entry, NAMESPACE).payload);
    };
    return {
        backend,
        write,
        control,
        readRows,
        readState: () => readInboundTestAcknowledgements({ backend, namespace: NAMESPACE, msgId, senderId }),
        /** What waits to go up: the statements passed on for the child, and how often the relay ends its own hop. */
        readUpward: async () => {
            const acks = (await readRows()).flatMap((row) => row.kind === 'send-control' ? decodeALAcks(row.msg).right ?? [] : []);
            return {
                forwarded: acks.filter((ack) => ack.logicalRecipientPeerId !== 'relay').map(toStatement).toSorted(),
                own: acks.filter((ack) => ack.logicalRecipientPeerId === 'relay').length
            };
        }
    };
}

function toStatement({ logicalRecipientPeerId, status, observedAtEpochMs, proof }: ALAckPayload): string {
    return [logicalRecipientPeerId, status, observedAtEpochMs, proof?.signature].join(' ');
}

describe.each(['memory', 'indexed-db'] as const)('the ACKs of one frame in one step (%s)', (kind) => {
    it('writes them, the row they complete and all that goes up in one commit, the ACKs passed on in one work row', async () => {
        const relay = await createRelay(kind);
        const writes = vi.spyOn(relay.backend, 'write');

        const admitted = await relay.control.admit(toFrame([toAck('b'), toAck('c'), toAck('child', { status: 'subtree-complete' })]), CHILD);

        expect(admitted).toMatchObject({ kind: 'committed', acceptance: { completedPendingAcks: [{ msgId: 'message' }] } });
        expect(writes).toHaveBeenCalledTimes(1);
        expect(await relay.readRows()).toHaveLength(2);
        expect(await relay.readUpward()).toEqual({
            forwarded: [toAck('b'), toAck('c'), toAck('child', { status: 'subtree-complete' })].map(toStatement).toSorted(),
            own: 1
        });
    });

    it('refuses an ACK it already admitted and one for a recipient that answered it is not subscribed, and takes the others', async () => {
        const relay = await createRelay(kind);
        const outside = newALNackControlMessage(
            { v: 4, msgId: 'outside', senderId: 'child', ts: 1, traceId: MESSAGE.id.traceId },
            toTestALNackPayload({
                msgId: MESSAGE.id.msgId,
                originPeerId: MESSAGE.id.senderId,
                fromPeerId: 'child',
                toPeerId: 'relay',
                logicalRecipientPeerId: 'd',
                reason: 'not-subscribed'
            })
        );
        await relay.control.admit(toFrame([toAck('b')]), CHILD);
        expect((await relay.control.admit(outside, CHILD)).kind).toBe('committed');

        // Two absent proofs are one statement whatever the content, so this one contradicts the NACK.
        const admitted = await relay.control.admit(toFrame([toAck('b'), toAck('d', { proof: null }), toAck('c')]), CHILD);

        expect(admitted.kind).toBe('committed');
        expect((await relay.readState()).acks).toEqual([toAck('b'), toAck('c')]);
        expect((await relay.readUpward()).forwarded).toEqual([toAck('b'), toAck('c')].map(toStatement).toSorted());
    });

    it('answers a repeated frame as repeated ACKs: refused, with nothing written', async () => {
        const relay = await createRelay(kind);
        const acks = [toAck('b'), toAck('c')];
        await relay.control.admit(toFrame(acks), CHILD);
        const [state, upward] = [await relay.readState(), await relay.readUpward()];
        const writes = vi.spyOn(relay.backend, 'write');

        expect(await relay.control.admit(toFrame(acks), CHILD)).toEqual({
            kind: 'rejected',
            reason: 'Inbound acknowledgement was already admitted; Inbound acknowledgement was already admitted'
        });
        expect(writes).not.toHaveBeenCalled();
        expect([await relay.readState(), await relay.readUpward()]).toEqual([state, upward]);
    });

    it('counts none and passes none on when the write breaks off at its end, and takes all when they come again', async () => {
        const relay = await createRelay(kind);
        const frame = toFrame([toAck('b'), toAck('c')]);
        vi.spyOn(relay.backend, 'write').mockImplementationOnce((run, expiresAtMs) =>
            relay.write(async (transaction) => {
                await run(transaction);
                throw new Error('The page ends here');
            }, expiresAtMs)
        );

        await expect(relay.control.admit(frame, CHILD)).rejects.toThrow('The page ends here');
        expect((await relay.readState()).acks).toEqual([]);
        expect(await relay.readRows()).toEqual([]);

        expect((await relay.control.admit(frame, CHILD)).kind).toBe('committed');
        expect((await relay.readState()).acks.map(toStatement)).toEqual([toAck('b'), toAck('c')].map(toStatement));
        expect((await relay.readUpward()).forwarded).toHaveLength(2);
    });

    it('keeps the whole frame when another writer moved its rows, and judges all of it again', async () => {
        const relay = await createRelay(kind);
        vi.spyOn(relay.backend, 'write').mockImplementationOnce(async (run, expiresAtMs) => {
            expect((await relay.control.admit(toFrame([toAck('b')]), CHILD)).kind).toBe('committed');
            return await relay.write(run, expiresAtMs);
        });

        expect(await relay.control.admit(toFrame([toAck('b'), toAck('c'), toAck('d')]), CHILD)).toEqual({ kind: 'pending-control' });
        expect((await relay.readUpward()).forwarded).toEqual([toStatement(toAck('b'))]);
        const parked = (await relay.readRows()).find((row) => row.kind === 'admit-control');
        const replayed = await relay.control.replay(parked as Extract<typeof parked, { kind: 'admit-control'; }>);

        expect(replayed).toMatchObject({ outcome: { status: 'completed' }, wroteWork: true });
        expect((await relay.readState()).acks.map(({ logicalRecipientPeerId }) => logicalRecipientPeerId)).toEqual(['b', 'c', 'd']);
        expect((await relay.readUpward()).forwarded).toEqual(['b', 'c', 'd'].map((peerId) => toStatement(toAck(peerId))));
    });

    it('leaves the rows and passes on what the same ACKs leave and pass on when each comes alone', async () => {
        const random = createSeededRandom(kind === 'memory' ? 11 : 12);
        const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
        const statuses: readonly ALAckStatus[] = ['accepted', 'delivered', 'subtree-complete', 'subtree-complete-not-subscribed'];
        for (let round = 0; round < (kind === 'memory' ? 60 : 8); round += 1) {
            const acks = Array.from({ length: 12 }, () =>
                toAck(pick([...COUNTED, 'stranger']), {
                    status: pick(statuses),
                    observedAtEpochMs: pick([1, 2]),
                    proof: pick([null, toTestSignatureProof(1), toTestSignatureProof(2)])
                }));
            const [alone, joined] = [await createRelay(kind), await createRelay(kind)];

            for (const ack of acks) {
                await alone.control.admit(toFrame([ack]), CHILD);
            }
            for (let at = 0; at < acks.length;) {
                const size = 1 + Math.floor(random() * 5);
                await joined.control.admit(toFrame(acks.slice(at, at + size)), CHILD);
                at += size;
            }

            const toComparable = ({ pendingAck, acks: stored }: Awaited<ReturnType<typeof alone.readState>>) => ({
                pendingAck: { ...pendingAck, expireAtTimestamp: undefined },
                stored
            });
            expect(toComparable(await joined.readState())).toEqual(toComparable(await alone.readState()));
            expect(await joined.readUpward()).toEqual(await alone.readUpward());
        }
    });
});

describe('the ACKs of one frame in one step', () => {
    it('keeps a message\'s list of statements within its cap', async () => {
        const relay = await createRelay('memory');
        const cap = AL_MESSAGE_RESOURCE_LIMITS.collectionEntries;
        for (let at = 0; at < cap + 20; at += 20) {
            const frame = toFrame(Array.from({ length: 20 }, (_, index) => toAck(`r${at + index}`, { proof: null })));
            expect((await relay.control.admit(frame, CHILD)).kind).toBe('committed');
        }

        const { acks } = await relay.readState();
        expect(acks).toHaveLength(cap);
        expect(acks.at(-1)!.logicalRecipientPeerId).toBe(`r${Math.ceil((cap + 20) / 20) * 20 - 1}`);
    });

    it('encodes what each statement signed once, however many of a frame are compared', async () => {
        const relay = await createRelay('memory');
        const proof = toTestSignatureProof(1);
        const encode = vi.spyOn(signingInput, 'toClassifiedSigningInput');

        await relay.control.admit(
            toFrame(Array.from({ length: 40 }, (_, index) => toAck('b', { proof, observedAtEpochMs: 1 + index }))),
            CHILD
        );

        expect(encode.mock.calls.length).toBeLessThanOrEqual(40);
        expect((await relay.readState()).acks).toHaveLength(40);
    });

    it('is refused as a whole when it is malformed, at its arrival and in a stored row', async () => {
        const frame = toFrame([toAck('b'), toAck('c')]);
        const damaged = { ...frame, payload: { ...frame.payload, resource: '{"confirmations":[]}' } };
        const { left } = await readALInboundMessageAuthorization(damaged, CHILD, toALInboundReceiver('relay', undefined, undefined));
        const toRow = (msg: ALMessage) =>
            computeALInboundWorkEntry({
                namespace: NAMESPACE,
                effectId: 'send',
                payload: { kind: 'send-control', msg },
                observedAtMs: Date.now(),
                expireAtTimestamp: Date.now() + 1_000,
                carrier: 'rtc',
                signsForRecipient: false
            }).entry;

        expect(left?.code).toBe('malformed');
        expect(decodeALInboundWorkEntry(toRow(frame), NAMESPACE).payload).toEqual({ kind: 'send-control', msg: frame });
        expect(() => decodeALInboundWorkEntry(toRow(damaged), NAMESPACE)).toThrow();
    });

    it('is not for a WebSocket: neither the server nor a client of it speaks in bundles', async () => {
        const receiver = toALInboundReceiver('relay', undefined, undefined);
        const frame = toFrame([toAck('b'), toAck('c')]);
        const scope = { applicationId: 'app', workspaceId: 'workspace' };
        const judge = async (source: ALInboundMessageRuntime.Source) => (await readALInboundMessageAuthorization(frame, source, receiver)).left?.code;

        expect(await judge({ kind: 'trusted-server' })).toBe('unsupported');
        expect(await judge({ kind: 'ws-client', peerId: 'child', authenticatedScope: scope })).toBe('unsupported');
        expect(await judge(CHILD)).toBeUndefined();
        expect(await judge({ kind: 'rtc-peer', peerId: 'other' })).toBe('unauthorized');
    });

    it('goes up in a message each where the relay\'s parent is reached over the WebSocket', async () => {
        const relay = await createRelay('memory');
        const { pendingAck } = await relay.readState();
        const { upwardEffects } = computeALInboundControlAdmission({
            namespace: NAMESPACE,
            arrived: [toAck('b'), toAck('c')],
            controlOwners: { ambiguous: false, values: [{ peerId: 'child', senderId: 'origin' }] },
            owner: { msgId: 'message', senderId: 'origin', source: { kind: 'trusted-server' }, supersedenceKey: null, deliveredLocally: true },
            pending: pendingAck,
            acks: [],
            nacks: [],
            nowMs: Date.now(),
            controlMsgId: 'control',
            traceId: MESSAGE.id.traceId
        }, normalizeALRuntimeStoreRetention());

        expect(upwardEffects.map(({ payload }) => payload.kind === 'send-control' && payload.msg.payload.typeId))
            .toEqual(['al.control.ack.v3', 'al.control.ack.v3']);
        expect(new Set(upwardEffects.map(({ effectId }) => effectId)).size).toBe(2);
    });
});
