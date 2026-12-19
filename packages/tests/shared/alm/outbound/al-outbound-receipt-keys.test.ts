// @vitest-environment happy-dom
import { Temporal } from '@js-temporal/polyfill';
import 'fake-indexeddb/auto';

import {
    describe,
    expect,
    it
} from 'vitest';

import { createTestALOutboundControlAdmission } from '@shared-test/shared/create-test-al-outbound-work-port.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALAckControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALOutboundPendingAckSnapshot } from '@shared/alm/al-runtime-state-snapshots.ts';
import {
    createDefaultIndexedDbALOutboundRuntimeStores,
    createDefaultInMemoryALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import type { ALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type {
    ALOutboundRuntimeStores,
    ALOutboundSettlementFact
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';

import { readOutboundTestAdmission } from '../outbound-runtime-test-fixture.ts';

import { toTestALAckPayload } from '../../../al-control-test-payloads.ts';
import { toTestALOutboundControlAdmission } from '../to-test-al-outbound-control-admission.ts';

interface ReceiptTestObligation {
    readonly mode: ALOutboundPendingAckSnapshot['mode'];
    readonly expectedPeerIds: readonly string[];
}

const ORIGIN = 'origin';
const RELAY = 'relay';
const MSG_ID = 'message';
const ALREADY_COUNTED = 'confirms a peer the receipt already counted';

let indexedDbCount = 0;

const BACKENDS: readonly (readonly [string, () => ALOutboundRuntimeStores<ALOutboundTransportMessage>])[] = [
    ['memory', () =>
        createDefaultInMemoryALOutboundRuntimeStores({
            namespace: 'receipt-keys',
            decodePrepared: decodeALOutboundTransportMessage
        })],
    ['IndexedDB', () => {
        indexedDbCount += 1;
        return createDefaultIndexedDbALOutboundRuntimeStores({
            dbName: `rallar-alm-receipt-keys-${indexedDbCount}`,
            namespace: 'receipt-keys',
            decodePrepared: decodeALOutboundTransportMessage
        });
    }]
];

describe.each(BACKENDS)('outbound receipt keys over %s', (_name, createStores) => {
    it('admits two recipients\' ACKs through one relay, completes the receipt and refuses a repeat', async () => {
        const stores = createStores();
        const settlements: ALOutboundSettlementFact[] = [];
        await seedObligation(stores.admissionStore, { mode: 'receiver', expectedPeerIds: ['r1', 'r2'] });
        const control = createTestALOutboundControlAdmission({
            ...stores,
            nowMs: Date.now,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' },
            settlements: (fact) => settlements.push(fact)
        });

        expect(await control.admit(toTestALOutboundControlAdmission(createRelayAck('r1', 'ack-r1'), 'peer', undefined))).toEqual({ kind: 'committed' });
        expect(await control.admit(toTestALOutboundControlAdmission(createRelayAck('r2', 'ack-r2'), 'peer', undefined))).toEqual({ kind: 'committed' });

        expect(await stores.admissionStore.readReceiptState({ originPeerId: ORIGIN, msgId: MSG_ID }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['r1', 'r2'], ackedPeerIds: ['r1', 'r2'] });
        expect(settlements.at(-1)).toMatchObject({
            kind: 'acknowledgement',
            msgId: MSG_ID,
            mode: 'receiver',
            // The relay forwards ACKs it speaks for others: they confirm recipients, never the relay as a hop.
            confirmedHopPeerIds: [],
            unconfirmedHopPeerIds: [],
            confirmedRecipientPeerIds: ['r1', 'r2'],
            unconfirmedRecipientPeerIds: [],
            refusedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            complete: true
        });

        expect(await control.admit(toTestALOutboundControlAdmission(createRelayAck('r1', 'ack-r1-repeat'), 'peer', undefined))).toEqual({
            kind: 'duplicate',
            reason: 'AL control was already admitted; AL acknowledgement confirms a peer the receipt already counted'
        });
    });

    it('refuses a receiver-mode ACK whose logical recipient is outside the audience, as a typed rejection', async () => {
        const stores = createStores();
        await seedObligation(stores.admissionStore, { mode: 'receiver', expectedPeerIds: ['r1', 'r2'] });
        const control = createTestALOutboundControlAdmission({ ...stores, nowMs: Date.now, carrier: 'ws', recipientAuthentication: { kind: 'carrier' } });

        // A hop ACK names the hop itself; under `receiver` it is never a logical confirmation.
        const hop = await control.admit(toTestALOutboundControlAdmission(createRelayAck(RELAY, 'ack-hop'), 'peer', undefined));

        expect(hop).toEqual({
            kind: 'rejected',
            reason: expect.stringContaining('confirms no peer of the pending outbound receipt')
        });
        expect(await stores.admissionStore.readReceiptState({ originPeerId: ORIGIN, msgId: MSG_ID }))
            .toMatchObject({ ackedPeerIds: [] });
    });

    it('counts a hop once under `hop`, however many recipients its ACKs name', async () => {
        const stores = createStores();
        const settlements: ALOutboundSettlementFact[] = [];
        await seedObligation(stores.admissionStore, { mode: 'hop', expectedPeerIds: [RELAY] });
        const control = createTestALOutboundControlAdmission({
            ...stores,
            nowMs: Date.now,
            carrier: 'ws',
            recipientAuthentication: { kind: 'carrier' },
            settlements: (fact) => settlements.push(fact)
        });

        expect(await control.admit(toTestALOutboundControlAdmission(createRelayAck('r1', 'ack-r1'), 'peer', undefined))).toEqual({ kind: 'committed' });
        // Not a duplicate control (another recipient), but it repeats the hop already counted: refused without a write.
        expect(await control.admit(toTestALOutboundControlAdmission(createRelayAck('r2', 'ack-r2'), 'peer', undefined))).toEqual({
            kind: 'duplicate',
            reason: expect.stringContaining(ALREADY_COUNTED)
        });

        expect(settlements).toEqual([
            expect.objectContaining({ mode: 'hop', confirmedHopPeerIds: [RELAY], complete: true })
        ]);
        expect(await stores.admissionStore.readReceiptState({ originPeerId: ORIGIN, msgId: MSG_ID }))
            .toMatchObject({ mode: 'hop', ackedPeerIds: [RELAY] });
    });

    it('refuses an ACK for an already-confirmed logical recipient under `receiver`, however it travelled', async () => {
        const stores = createStores();
        await seedObligation(stores.admissionStore, { mode: 'receiver', expectedPeerIds: ['r1', 'r2'] });
        const control = createTestALOutboundControlAdmission({ ...stores, nowMs: Date.now, carrier: 'ws', recipientAuthentication: { kind: 'carrier' } });

        expect(await control.admit(toTestALOutboundControlAdmission(createRelayAck('r1', 'ack-r1'), 'peer', undefined))).toEqual({ kind: 'committed' });
        // Another relay's ACK for `r1` is not a duplicate by key, but it repeats `r1`, already counted.
        expect(await control.admit(toTestALOutboundControlAdmission(createRelayAck('r1', 'ack-r1-other-relay', 'other-relay'), 'peer', undefined))).toEqual({
            kind: 'duplicate',
            reason: expect.stringContaining(ALREADY_COUNTED)
        });
        expect(await control.admit(toTestALOutboundControlAdmission(createRelayAck('r2', 'ack-r2'), 'peer', undefined))).toEqual({ kind: 'committed' });
    });

    it('keeps two origins\' pending rows for one msgId apart in one namespace', async () => {
        const stores = createStores();
        for (const [originPeerId, expectedPeerIds] of [['origin-a', ['a1']], ['origin-b', ['b1', 'b2']]] as const) {
            expect(
                await stores.admissionStore.commitBundle({
                    senderId: originPeerId,
                    fencesSender: true,
                    message: { originPeerId, msgId: MSG_ID, expectedVersion: undefined, expiresAtMs: undefined },
                    mutations: [{
                        kind: 'set-pending-ack',
                        originPeerId,
                        snapshot: toPendingSnapshot({ mode: 'receiver', expectedPeerIds }, Date.now()),
                        expireAtTimestamp: Date.now() + 30_000
                    }],
                    durableEffects: [],
                    endedTimeoutEffectIds: [],
                    endedSends: []
                })
            ).toBe('committed');
        }

        expect(await stores.admissionStore.readReceiptState({ originPeerId: 'origin-a', msgId: MSG_ID }))
            .toMatchObject({ expectedPeerIds: ['a1'] });
        expect(await stores.admissionStore.readReceiptState({ originPeerId: 'origin-b', msgId: MSG_ID }))
            .toMatchObject({ expectedPeerIds: ['b1', 'b2'] });
    });
});

async function seedObligation(
    admissionStore: ALOutboundAdmissionStore<ALOutboundTransportMessage>,
    obligation: ReceiptTestObligation
): Promise<void> {
    await admissionStore.ready();
    const msg: ALMessage = {
        id: { v: 4, msgId: MSG_ID, senderId: ORIGIN, ts: 1, traceId: 'trace-al-outbound-receipt-keys' },
        route: { topicId: 'command', resourceId: 'resource', contextId: 'context' },
        payload: { typeId: 'command.v1', resource: '{}' },
        targets: { mode: 'multicast', groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' } },
        constraints: { expiresAtMs: Date.now() + 30_000 }
    };
    const admission = await readOutboundTestAdmission({
        store: admissionStore,
        message: msg,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() }
    });
    expect(
        await admissionStore.commitBundle({
            ...admission,
            mutations: [
                ...admission.mutations,
                {
                    kind: 'set-pending-ack',
                    originPeerId: ORIGIN,
                    snapshot: toPendingSnapshot(obligation, Date.now()),
                    expireAtTimestamp: Date.now() + 30_000
                }
            ],
            durableEffects: []
        })
    ).toBe('committed');
}

function toPendingSnapshot(obligation: ReceiptTestObligation, observedAtMs: number): ALOutboundPendingAckSnapshot {
    return {
        msgId: MSG_ID,
        mode: obligation.mode,
        expectedPeerIds: obligation.expectedPeerIds,
        ackedPeerIds: [],
        outsideAudiencePeerIds: [],
        refusedPeers: [],
        timeoutMs: 2_000,
        maxAttempts: 3,
        attempts: 0,
        deadlineAtMs: observedAtMs + 2_000,
        firstAttempt: { attemptIdentity: 'initial', phase: 'immediate' }
    };
}

/** The relay forwards each recipient's own ACK, readdressed from itself. */
function createRelayAck(logicalRecipientPeerId: string, controlMsgId: string, relayPeerId: string = RELAY): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: controlMsgId, senderId: relayPeerId, ts: Date.now(), traceId: 'trace-al-outbound-receipt-keys' },
        toTestALAckPayload({
            ackedMsgId: MSG_ID,
            fromPeerId: relayPeerId,
            toPeerId: ORIGIN,
            originPeerId: ORIGIN,
            logicalRecipientPeerId,
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: Date.now()
        })
    );
}
