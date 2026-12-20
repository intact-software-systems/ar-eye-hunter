import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isALServerControlMessage } from '@shared/al-contracts/al-control-type-ids.ts';
import {
    newALAckControlMessage,
    newALNackControlMessage,
    parseALControlMessage,
    type ALPeerControlMessage
} from '@shared/al-contracts/al-control.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { toALOutboundOriginMessageKey } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import { createALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import { decodeALOutboundSentMessage } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import { computeALOutboundControlAdmission, type ALControlAdmissionRead } from '@shared/alm/outbound/compute-al-outbound-control-admission.ts';
import { validateALOutboundControlAdmission } from '@shared/alm/outbound/validate-al-outbound-control-admission.ts';

import { createOutboundMessage, readOutboundTestAdmission } from './outbound-runtime-test-fixture.ts';
import { decodeOutboundTestPayload } from './outbound-test-payload.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from './to-test-al-outbound-control-admission.ts';

describe('outbound control version candidate', () => {
    afterEach(() => vi.restoreAllMocks());

    it('computes the fence on its message alone from frozen observations, and validates the candidate', async () => {
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            canonicalScope: 'control-values',
            decodePrepared: decodeOutboundTestPayload,
            backend,
            namespace: 'control-values',
            retention: normalizeALRuntimeStoreRetention(),
            supersedenceTrackTtlMs: 60_000
        });
        const message = createOutboundMessage('control-version');
        await store.commitBundle(
            await readOutboundTestAdmission({ store: store, message: message, creationNow: () => Temporal.Now.instant(), clock: { nowMs: () => Date.now() } })
        );
        const sent = await backend.read(`control-values:sent:${message.id.msgId}`, (value) => decodeALOutboundSentMessage(value, message.id.msgId));
        if (!sent) {
            throw new Error('Expected admitted compact sent fact');
        }
        const control = newALNackControlMessage(
            { v: 4, msgId: 'nack', senderId: 'peer-1', ts: 1_000, traceId: 'trace-outbound-control-version-candidate' },
            toTestALNackPayload({
                msgId: message.id.msgId,
                fromPeerId: 'peer-1',
                logicalRecipientPeerId: 'peer-1',
                toPeerId: 'self',
                reason: 'not-yet-in-sync',
                observedAtEpochMs: 1_000
            })
        );
        const read = freezeValues<ALControlAdmissionRead>({
            parsed: parsePeerControl(control),
            source: 'peer',
            carrier: 'ws',
            notYetInSyncRetry: undefined,
            recipientProof: 'carrier-authenticated',
            hopPeerIds: undefined,
            targetMsgId: message.id.msgId,
            nowMs: 1_000,
            owner: 'self',
            messageVersion: Object.freeze({ msgId: message.id.msgId, version: 7 }),
            sent: Object.freeze(sent),
            unreceiptedRepairAudience: undefined,
            isRoomRepairedRelayedGapNack: false,
            relayPeerId: undefined,
            history: { kind: 'nacks', values: [] },
            acknowledgements: []
        });
        const retention = normalizeALRuntimeStoreRetention();
        const candidate = computeALOutboundControlAdmission(read, retention);
        expect(candidate).toEqual(computeALOutboundControlAdmission(read, retention));
        expect(candidate.messageFence).toEqual({
            originPeerId: 'self',
            msgId: message.id.msgId,
            expectedVersion: 7,
            expiresAtMs: sent.reference.expiresAtMs
        });
        expect(validateALOutboundControlAdmission(candidate)).toEqual([]);
    });

    it('refuses an acknowledgement past its message deadline even while its receipt is still retained', async () => {
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            canonicalScope: 'control-deadline',
            decodePrepared: decodeOutboundTestPayload,
            backend,
            namespace: 'control-deadline',
            retention: normalizeALRuntimeStoreRetention(),
            supersedenceTrackTtlMs: 60_000
        });
        const message = createOutboundMessage('control-deadline');
        await store.commitBundle(
            await readOutboundTestAdmission({ store: store, message: message, creationNow: () => Temporal.Now.instant(), clock: { nowMs: () => Date.now() } })
        );
        const sent = await backend.read(`control-deadline:sent:${message.id.msgId}`, (value) => decodeALOutboundSentMessage(value, message.id.msgId));
        if (!sent) {
            throw new Error('Expected admitted compact sent fact');
        }
        const ack = newALAckControlMessage(
            { v: 4, msgId: 'ack', senderId: 'peer-1', ts: 1_000, traceId: 'trace-outbound-control-version-candidate' },
            toTestALAckPayload({
                ackedMsgId: message.id.msgId,
                originPeerId: 'self',
                logicalRecipientPeerId: 'peer-1',
                fromPeerId: 'peer-1',
                toPeerId: 'self',
                status: 'accepted',
                observedAtEpochMs: 1_000,
                carrier: 'ws'
            })
        );
        const readAt = (nowMs: number): ALControlAdmissionRead => ({
            parsed: parsePeerControl(ack),
            source: 'peer',
            carrier: 'ws',
            notYetInSyncRetry: undefined,
            recipientProof: 'carrier-authenticated',
            hopPeerIds: undefined,
            targetMsgId: message.id.msgId,
            nowMs,
            owner: 'self',
            messageVersion: { msgId: message.id.msgId, version: 1 },
            sent,
            unreceiptedRepairAudience: undefined,
            isRoomRepairedRelayedGapNack: false,
            relayPeerId: undefined,
            pending: {
                msgId: message.id.msgId,
                mode: 'hop',
                expectedPeerIds: ['peer-1'],
                ackedPeerIds: [],
                outsideAudiencePeerIds: [],
                refusedPeers: [],
                timeoutMs: 2_000,
                maxAttempts: 3,
                attempts: 3,
                deadlineAtMs: nowMs - 1,
                firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
            },
            history: { kind: 'acks', values: [] },
            acknowledgements: []
        });
        const retention = normalizeALRuntimeStoreRetention();
        const deadlineMs = sent.reference.expiresAtMs;

        expect(validateALOutboundControlAdmission(computeALOutboundControlAdmission(readAt(deadlineMs - 1), retention))).toEqual([]);
        expect(validateALOutboundControlAdmission(computeALOutboundControlAdmission(readAt(deadlineMs), retention))).toEqual([
            { code: 'unauthorized', message: 'AL acknowledgement arrived after its message deadline', class: 'refusal' }
        ]);
    });

    it('rejects a changed message version before installing control history and accepts a fresh observation', async () => {
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
        const namespace = 'control-version-test';
        const store = createALOutboundAdmissionStore({
            nowMs: Date.now,
            decodePrepared: decodeOutboundTestPayload,
            backend,
            namespace,
            canonicalScope: namespace,
            retention: normalizeALRuntimeStoreRetention(),
            supersedenceTrackTtlMs: 60_000
        });
        const controlAdmission = createTestALOutboundControlAdmission({
            admissionStore: store,
            workQueue: backend.workQueue,
            nowMs: Date.now,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' }
        });
        // A message on a track: its admission writes the sender version the control must leave as it was.
        const message: ALMessage = { ...createOutboundMessage('control-version-race'), ordering: { orderingKey: 'conversation', epoch: 1, seq: 1 } };
        await store.commitBundle(
            await readOutboundTestAdmission({ store: store, message: message, creationNow: () => Temporal.Now.instant(), clock: { nowMs: () => Date.now() } })
        );
        const control = newALNackControlMessage(
            {
                v: 4,
                msgId: 'nack-race',
                senderId: 'peer-1',
                ts: Date.now(),
                traceId: 'trace-outbound-control-version-candidate'
            },
            toTestALNackPayload({
                msgId: message.id.msgId,
                fromPeerId: 'peer-1',
                logicalRecipientPeerId: 'peer-1',
                toPeerId: 'self',
                reason: 'not-yet-in-sync',
                observedAtEpochMs: Date.now()
            })
        );
        const write = backend.write.bind(backend);
        let injected = false;
        vi.spyOn(backend, 'write').mockImplementationOnce(async (apply) => {
            await write(async (tx) => {
                await tx.set(
                    toALOutboundOriginMessageKey({ row: 'msg-version', namespace, originPeerId: 'self', msgId: message.id.msgId }),
                    { msgId: message.id.msgId, version: 2 },
                    Date.now() + 60_000
                );
            });
            injected = true;
            return await write(apply);
        });
        // The changed version is a conflict that writes nothing; the next in-call attempt reads it afresh and commits.
        const historyBeforeWrite: boolean[] = [];
        vi.spyOn(backend, 'write').mockImplementation(async (apply, deadline) => {
            historyBeforeWrite.push(await backend.read(`${namespace}:control:nacks:${message.id.msgId}`, (value) => value) !== undefined);
            return await write(apply, deadline);
        });
        expect(await controlAdmission.admit(toTestALOutboundControlAdmission(control, 'peer', undefined))).toEqual({ kind: 'committed' });
        expect(injected).toBe(true);
        // Before the attempt that committed, the lost one had written no NACK history.
        expect(historyBeforeWrite).toEqual([false]);
        expect(
            await backend.read(toALOutboundOriginMessageKey({ row: 'msg-version', namespace, originPeerId: 'self', msgId: message.id.msgId }), (value) => value)
        )
            .toEqual({ msgId: message.id.msgId, version: 3 });
        expect(await backend.read(`${namespace}:version:self`, (value) => value)).toEqual({ senderId: 'self', version: 1 });
    });
});

describe('the recipient proof verdict as a read fact (S8-R5)', () => {
    it('a refused proof is an unauthorized issue beside the others', async () => {
        const read = await createNackRead('proof-refused');
        if (read.parsed.type !== 'nack') {
            throw new Error('Expected a NACK read');
        }
        // A NACK already admitted once is the other issue the refused proof sits beside.
        const refused: ALControlAdmissionRead = {
            ...read,
            history: { kind: 'nacks', values: [read.parsed.payload] },
            recipientProof: { kind: 'unknown-key', claimedRecipientPeerId: 'peer-1', channelPeerId: 'peer-1' }
        };
        const candidate = computeALOutboundControlAdmission(refused, normalizeALRuntimeStoreRetention());

        expect(validateALOutboundControlAdmission(candidate)).toEqual([
            { code: 'unauthorized', message: 'AL control was already admitted', class: 'duplicate' },
            { code: 'unauthorized', message: 'AL control proof is refused: unknown-key', class: 'refusal' }
        ]);
    });

    it('carrier-authenticated and verified add nothing', async () => {
        const read = await createNackRead('proof-accepted');
        const retention = normalizeALRuntimeStoreRetention();

        for (const recipientProof of ['carrier-authenticated', 'verified'] as const) {
            expect(validateALOutboundControlAdmission(computeALOutboundControlAdmission({ ...read, recipientProof }, retention)))
                .toEqual([]);
        }
    });
});

/** A peer's not-yet-in-sync NACK about a message the owner `self` admitted, read as its first control. */
async function createNackRead(namespace: string): Promise<ALControlAdmissionRead> {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
    const store = createALOutboundAdmissionStore({
        nowMs: Date.now,
        canonicalScope: namespace,
        decodePrepared: decodeOutboundTestPayload,
        backend,
        namespace,
        retention: normalizeALRuntimeStoreRetention(),
        supersedenceTrackTtlMs: 60_000
    });
    const message = createOutboundMessage(namespace);
    await store.commitBundle(
        await readOutboundTestAdmission({ store, message, creationNow: () => Temporal.Now.instant(), clock: { nowMs: () => Date.now() } })
    );
    const sent = await backend.read(`${namespace}:sent:${message.id.msgId}`, (value) => decodeALOutboundSentMessage(value, message.id.msgId));
    const control = newALNackControlMessage(
        { v: 4, msgId: 'nack', senderId: 'peer-1', ts: 1_000, traceId: 'trace-outbound-control-version-candidate' },
        toTestALNackPayload({
            msgId: message.id.msgId,
            fromPeerId: 'peer-1',
            toPeerId: 'self',
            reason: 'not-yet-in-sync',
            observedAtEpochMs: 1_000
        })
    );
    return {
        parsed: parsePeerControl(control),
        source: 'peer',
        carrier: 'ws',
        notYetInSyncRetry: undefined,
        hopPeerIds: undefined,
        targetMsgId: message.id.msgId,
        nowMs: 1_000,
        owner: 'self',
        messageVersion: { msgId: message.id.msgId, version: 7 },
        sent,
        unreceiptedRepairAudience: undefined,
        isRoomRepairedRelayedGapNack: false,
        relayPeerId: undefined,
        history: { kind: 'nacks', values: [] },
        acknowledgements: [],
        recipientProof: 'carrier-authenticated'
    };
}

function freezeValues<T>(value: T): T {
    if (typeof value === 'object' && value !== null) {
        for (const child of Object.values(value)) {
            freezeValues(child);
        }
        Object.freeze(value);
    }
    return value;
}

function parsePeerControl(control: ALMessage): ALPeerControlMessage {
    const parsed = parseALControlMessage(control);
    if (parsed === undefined || isALServerControlMessage(parsed)) {
        throw new Error('Expected a peer control message');
    }
    return parsed;
}
