import { Temporal } from '@js-temporal/polyfill';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { AL_RTC_OVERLAY_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import { newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { toALFrozenMulticastMessage } from '@shared/al-contracts/al-frozen-multicast-audience.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { decodeALInboundWorkEntry, toALInboundWorkType } from '@shared/alm/inbound/al-inbound-work-entry.ts';
import { ALInboundAcknowledgementEvidence } from '@shared/alm/inbound/control/al-inbound-acknowledgement-evidence.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import * as shared from '@shared/mod.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { EntityStatus } from '@shared/queuebox/ResourceEntry.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';

import { createAcceptedGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import { ALWorkBatchTestObserver } from './alm/work/al-work-batch-test-observer.ts';
import { NO_RTC_GRANTED_TOPICS } from './multicast/rtc-granted-topic-reader-fixtures.ts';
import { signPublication } from './multicast/rtc-publication-proof-fixtures.ts';
import { createRoomPublicationVerifier } from './multicast/rtc-publication-proof-verifier-fixtures.ts';
import { NO_RTC_TOPIC_SUBSCRIPTIONS } from './multicast/rtc-topic-subscription-reader-fixtures.ts';
import { createNativeRtcConnectionFixture, installNativeRtcRuntime } from './native-rtc-connection-fixture.ts';
import { RtcEndpointFixture } from './rtc-endpoint-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO, ROOM_PUBLICATION_KEY, UNAVAILABLE_PUBLICATION_CRYPTO } from './signature/publication-crypto-fixtures.ts';

import { toTestALAckPayload, verifyTestALReceiptControl } from '../al-control-test-payloads.ts';
import { UNGATED_TEST_PEER_ADMISSION } from './ungated-test-peer-admission.ts';

const ROOM_NOT_READ: shared.WebRtcRxStreamerService.RoomAuthority = { snapshot: undefined, acceptedLayout: undefined };

const roomRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'group-1' };

describe('WebRtcRxStreamerService channel receive pipeline', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each(['specific', 'wildcard'] as const)('marks a message rejected by the %s consumer NON_RETRYABLE', async (consumer) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const fixture = new RtcReceiveFixture();
        const rejected: string[] = [];
        const callback = {
            onMessage: async (message: shared.ALMessage) => {
                rejected.push(message.id.msgId);
                throw new NonRetryableException('Malformed application payload');
            }
        };
        if (consumer === 'specific') {
            fixture.service.onInboxMessageDo('tasks.job.v1', callback);
        }
        else {
            fixture.service.onAllInboxMessagesDo(callback);
        }
        const message = createUnicast({ acknowledge: false, exclusive: false });

        await fixture.receive(message, 'peer-1');

        const rejectedPage = await fixture.stores.workQueue.readWorkPage({
            typeId: toALInboundWorkType(fixture.stores.admissionStore.namespace, 'rtc'),
            status: EntityStatus.NON_RETRYABLE,
            maxToRead: 10,
            order: 'key',
            cursor: null
        });
        expect(rejectedPage.entries).toHaveLength(1);
        expect(rejectedPage.entries[0]).toMatchObject({ dequeueAudit: { attempts: 1, nextTs: undefined } });

        vi.setSystemTime(Date.now() + 60_000);
        await fixture.receive(message, 'peer-1');

        expect(rejected).toEqual([message.id.msgId]);
        expect(await fixture.stores.workQueue.getItem(rejectedPage.entries[0].key)).toMatchObject({
            status: EntityStatus.NON_RETRYABLE,
            dequeueAudit: { attempts: 1, nextTs: undefined }
        });
    });

    it('keeps accepted channel work unclaimed until a matching consumer registers', async () => {
        const fixture = new RtcReceiveFixture();
        const message = createUnicast({ acknowledge: false, exclusive: false });
        await fixture.receive(message, 'peer-1');
        const keys = await fixture.stores.workQueue.getAllKeys();
        expect(keys).toHaveLength(1);
        expect(await fixture.stores.workQueue.getItem(keys[0])).toMatchObject({ status: 'NEW', dequeueAudit: { attempts: 0 } });
        const delivered: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (incoming) => {
                delivered.push(incoming.id.msgId);
            }
        });

        await expect.poll(() => fixture.stores.workQueue.getItem(keys[0])).toMatchObject({ status: 'COMPLETED', dequeueAudit: { attempts: 1 } });
        expect(delivered).toEqual([message.id.msgId]);
    });

    // Unlike the WS inbox, whose state cache listens first, no consumer of every message stands before the app's own.
    it('hands the app a message it confirmed before a consumer of its type was registered, and hands it over once', async () => {
        const fixture = new RtcReceiveFixture();
        const message = createUnicast({ acknowledge: true, exclusive: false });
        fixture.service.onInboxMessageDo('another.type', { onMessage: async () => {} });
        await fixture.receive(message, 'peer-1');
        await expect.poll(async () => (await fixture.outboundTo('peer-1')).length).toBe(1);
        const delivered: string[] = [];

        fixture.service.onInboxMessageDo('tasks.job.v1', {
            onMessage: async (incoming) => {
                delivered.push(incoming.id.msgId);
            }
        });

        await expect.poll(() => delivered).toEqual([message.id.msgId]);
        await fixture.receive(message, 'peer-1');
        expect(delivered).toEqual([message.id.msgId]);
    });

    it('restarts owned delivery without requiring new channel ingress', async () => {
        const fixture = new RtcReceiveFixture();
        const message = createUnicast({ acknowledge: false, exclusive: false });
        await fixture.receive(message, 'peer-1');
        await fixture.service.dispose();
        const resumed = new RtcReceiveFixture(fixture.stores);
        const delivered: string[] = [];
        resumed.service.onInboxMessageDo('tasks.job.v1', {
            onMessage: async (incoming) => {
                delivered.push(incoming.id.msgId);
            }
        });

        await expect.poll(() => delivered).toEqual([message.id.msgId]);
        const keys = await fixture.stores.workQueue.getAllKeys();
        expect(await fixture.stores.workQueue.getItem(keys[0])).toMatchObject({ status: 'COMPLETED', dequeueAudit: { attempts: 1 } });
    });

    it.each([-1, 0, 1])('checks remaining consumer expiry after a handler returns at deadline %+i ms', async (offsetMs) => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const fixture = new RtcReceiveFixture();
        const expiresAtMs = Date.now() + 1_000;
        const delivered: string[] = [];
        fixture.service.onInboxMessageDo('tasks.job.v1', {
            onMessage: async () => {
                delivered.push('specific');
                await Promise.resolve();
                vi.setSystemTime(expiresAtMs + offsetMs);
            }
        });
        fixture.service.onAllInboxMessagesDo({
            onMessage: async () => {
                delivered.push('wildcard');
            }
        });
        const message = { ...createUnicast({ acknowledge: false, exclusive: false }), constraints: { expiresAtMs } };

        await fixture.receive(message, 'peer-1');

        await expect.poll(() => delivered).toEqual(offsetMs < 0 ? ['specific', 'wildcard'] : ['specific']);
    });

    it('retries an ordinary consumer failure and completes after the consumer succeeds', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const fixture = new RtcReceiveFixture();
        const attempts: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                attempts.push(message.id.msgId);
                if (attempts.length === 1) {
                    throw new Error('Application dependency temporarily unavailable');
                }
            }
        });
        const message = createUnicast({ acknowledge: false, exclusive: false });

        await fixture.receive(message, 'peer-1');

        const retryPage = await fixture.stores.workQueue.readWorkPage({
            typeId: toALInboundWorkType(fixture.stores.admissionStore.namespace, 'rtc'),
            status: EntityStatus.RETRY,
            maxToRead: 10,
            order: 'key',
            cursor: null
        });
        expect(retryPage.entries).toHaveLength(1);
        const retry = retryPage.entries[0];
        expect(retry.dequeueAudit.attempts).toBe(1);
        expect(retry.dequeueAudit.nextTs).toBeDefined();

        vi.setSystemTime(retry.dequeueAudit.nextTs!.epochMilliseconds);
        await fixture.receive(message, 'peer-1');

        await expect.poll(() => fixture.stores.workQueue.getItem(retry.key)).toMatchObject({
            status: EntityStatus.COMPLETED,
            dequeueAudit: { attempts: 2, nextTs: undefined }
        });
        expect(attempts).toEqual([message.id.msgId, message.id.msgId]);
    });

    it('does not publish admitted channel work after its owning streamer is disposed', async () => {
        const fixture = new RtcReceiveFixture();
        const delivered: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                delivered.push(message.id.msgId);
            }
        });
        const commit = fixture.stores.admissionStore.commitBundle.bind(fixture.stores.admissionStore);
        let disposing: Promise<void> | undefined;
        vi.spyOn(fixture.stores.admissionStore, 'commitBundle').mockImplementationOnce(async (bundle) => {
            const result = await commit(bundle);
            disposing = fixture.service.dispose();
            void disposing.catch(() => undefined);
            return result;
        });

        await fixture.receive(createUnicast({ acknowledge: false, exclusive: false }), 'peer-1');
        await disposing;

        expect(delivered).toEqual([]);
        expect(await fixture.outbound()).toEqual([]);
    });

    it('stops later consumers when disposed during a handler', async () => {
        const fixture = new RtcReceiveFixture();
        const started = Promise.withResolvers<void>();
        const resume = Promise.withResolvers<void>();
        onTestFinished(() => {
            resume.resolve();
        });
        const delivered: string[] = [];
        fixture.service.onInboxMessageDo('tasks.job.v1', {
            onMessage: async () => {
                started.resolve();
                await resume.promise;
            }
        });
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                delivered.push(message.id.msgId);
            }
        });
        const receiving = fixture.receive(createUnicast({ acknowledge: false, exclusive: false }), 'peer-1');
        await started.promise;

        const disposing = fixture.service.dispose();
        resume.resolve();
        await Promise.all([receiving, disposing]);

        expect(delivered).toEqual([]);
    });

    it('delivers a repeated channel message once and acknowledges its message identity', async () => {
        const fixture = new RtcReceiveFixture();
        const delivered: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                delivered.push(message.id.msgId);
            }
        });
        const message = createUnicast({ acknowledge: true, exclusive: false });

        await fixture.receive(message, 'peer-1');
        await fixture.receive(message, 'peer-1');

        await expect.poll(() => delivered).toEqual([message.id.msgId]);
        await expect.poll(async () => (await fixture.outbound()).map(shared.parseALControlMessage)).toContainEqual({
            type: 'ack',
            payload: expect.objectContaining({ ackedMsgId: message.id.msgId, toPeerId: 'peer-1', status: 'delivered' })
        });
    });

    it('requests current room authority when durable admission waits for a newer snapshot', async () => {
        const roomAuthorityRefresh = {
            readRoomAuthority: () => ROOM_NOT_READ,
            beforeInboundAdmission: () => undefined,
            afterInboundAdmission: vi.fn(async () => false),
            removePeer: vi.fn(),
            dispose: vi.fn()
        };
        const fixture = new RtcReceiveFixture(
            shared.createDefaultInMemoryALInboundRuntimeStores(),
            roomAuthorityRefresh
        );
        const message = createMulticast({
            seq: 1,
            acknowledgeSubtree: false,
            minSnapshotVersion: 2
        });

        await fixture.receive(message, 'peer-1');

        expect(roomAuthorityRefresh.afterInboundAdmission).toHaveBeenCalledWith({
            message,
            acceptance: {
                kind: 'not-admitted',
                reason: 'not-yet-in-sync: Awaiting the required room snapshot version',
                dropReasonCode: 'not-yet-in-sync'
            },
            fromPeerId: 'peer-1',
            authorityBefore: ROOM_NOT_READ
        });
    });

    it('disposes the owned room-authority refresh with the receive runtime', async () => {
        let disposed = false;
        const fixture = new RtcReceiveFixture(
            shared.createDefaultInMemoryALInboundRuntimeStores(),
            {
                readRoomAuthority: () => ROOM_NOT_READ,
                beforeInboundAdmission: () => undefined,
                afterInboundAdmission: async () => false,
                removePeer: () => {},
                dispose: () => {
                    disposed = true;
                }
            }
        );

        await fixture.service.dispose();

        expect(disposed).toBe(true);
    });

    it.each([true, false])('routes exclusive delivery to a specific consumer when registered=%s, otherwise the catch-all', async (specific) => {
        const fixture = new RtcReceiveFixture();
        const delivered: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async () => {
                delivered.push('catch-all');
            }
        });
        if (specific) {
            fixture.service.onInboxMessageDo('tasks.job.v1', {
                onMessage: async () => {
                    delivered.push('specific');
                }
            });
        }

        await fixture.receive(createUnicast({ acknowledge: false, exclusive: true }), 'peer-1');

        await expect.poll(() => delivered).toEqual([specific ? 'specific' : 'catch-all']);
    });

    it('receives an ordered gap through the channel, emits repair controls, then releases local delivery', async () => {
        const fixture = new RtcReceiveFixture();
        const delivered: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                delivered.push(message.id.msgId);
            }
        });
        const first = await signAsOrigin(createMulticast({ seq: 1, acknowledgeSubtree: false }));
        const second = await signAsOrigin(createMulticast({ seq: 2, acknowledgeSubtree: false }));

        await fixture.receive(second, 'peer-1');

        expect(delivered).toEqual([]);
        await expect.poll(async () =>
            (await fixture.outbound()).flatMap((message) => {
                const control = shared.parseALControlMessage(message);
                return control ? [control.type] : [];
            }).sort()
        ).toEqual(['nack', 'repair']);

        await fixture.receive(first, 'peer-1');

        await expect.poll(() => delivered).toEqual([first.id.msgId, second.id.msgId]);
        await expect.poll(async () => (await fixture.outbound()).map((message) => message.id.msgId))
            .toEqual(expect.arrayContaining([first.id.msgId, second.id.msgId]));
    });

    it('keeps child controls out of application delivery, relays each child ACK and ends with its own', async () => {
        const fixture = new RtcReceiveFixture();
        const delivered: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                delivered.push(message.id.msgId);
            }
        });
        const message = await signAsOrigin(createMulticast({ seq: 1, acknowledgeSubtree: true }));

        await fixture.receive(message, 'peer-1');
        await fixture.receive(
            shared.newALAckControlMessage(
                { v: 4, msgId: 'ack-peer-2', ts: Date.now(), senderId: 'peer-2', traceId: 'trace-webrtc-rx-policy' },
                toTestALAckPayload({
                    fromPeerId: 'peer-2',
                    toPeerId: 'self',
                    ackedMsgId: message.id.msgId,
                    originPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-2',
                    status: 'delivered',
                    observedAtEpochMs: Date.now(),
                    carrier: 'rtc'
                })
            ),
            'peer-2'
        );
        // A member that delivered confirms itself at once, before any child ACK it relays.
        await expect.poll(async () => readUpstreamAcks(await fixture.outboundTo('peer-1'))).toEqual([
            ['self', 'accepted'],
            ['peer-2', 'delivered']
        ]);

        await fixture.receive(
            shared.newALAckControlMessage(
                { v: 4, msgId: 'ack-peer-3', ts: Date.now(), senderId: 'peer-3', traceId: 'trace-webrtc-rx-policy' },
                toTestALAckPayload({
                    fromPeerId: 'peer-3',
                    toPeerId: 'self',
                    ackedMsgId: message.id.msgId,
                    originPeerId: 'peer-1',
                    logicalRecipientPeerId: 'peer-3',
                    status: 'delivered',
                    observedAtEpochMs: Date.now(),
                    carrier: 'rtc'
                })
            ),
            'peer-3'
        );

        expect(delivered).toEqual([message.id.msgId]);
        // The relay relays one ACK per recipient a child ACK named (D40), then ends its subtree with its own
        // terminal ACK: it is a group member that delivered the message locally.
        await expect.poll(async () => readUpstreamAcks(await fixture.outboundTo('peer-1')).length).toBe(4);
        const upstream = (await fixture.outboundTo('peer-1')).map(shared.parseALControlMessage)
            .filter((control) => control?.type === 'ack');
        // Each is its own durable work row, so they leave in any order.
        expect(upstream.map((control) => control?.payload)).toEqual(
            expect.arrayContaining([['self', 'accepted'], ['peer-2', 'delivered'], ['peer-3', 'delivered'], ['self', 'subtree-complete']].map((
                [recipient, status]
            ) => expect.objectContaining({
                status,
                fromPeerId: 'self',
                toPeerId: 'peer-1',
                ackedMsgId: message.id.msgId,
                originPeerId: 'peer-1',
                logicalRecipientPeerId: recipient
            })))
        );
    });
});

describe('a retried copy of a message this peer already admitted', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('re-sends a leaf its own ACK without delivering the message twice', async () => {
        const fixture = new RtcReceiveFixture();
        const delivered: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                delivered.push(message.id.msgId);
            }
        });
        const message = toCopyForSelf(await signAsOrigin(createMulticast({ seq: 1, acknowledgeSubtree: true })), ['peer-2', 'peer-3']);

        await fixture.receive(message, 'peer-1');
        await fixture.receive(message, 'peer-1');

        expect(delivered).toEqual([message.id.msgId]);
        await expect.poll(async () => readUpstreamAcks(await fixture.outboundTo('peer-1'))).toEqual([
            ['self', 'delivered'],
            ['self', 'delivered']
        ]);
    });

    it('a streamer built with an available crypto signs a counted recipient\'s ACK', async () => {
        const fixture = new RtcReceiveFixture();
        fixture.service.onAllInboxMessagesDo({ onMessage: async () => {} });
        const message = toCopyForSelf(await signAsOrigin(createMulticast({ seq: 1, acknowledgeSubtree: true })), ['peer-2', 'peer-3']);

        await fixture.receive(message, 'peer-1');

        await expect.poll(async () => readUpstreamAcks(await fixture.outboundTo('peer-1'))).toEqual([['self', 'delivered']]);
        const [ack] = (await fixture.outboundTo('peer-1')).filter((outgoing) => shared.parseALControlMessage(outgoing)?.type === 'ack');
        expect(await verifyTestALReceiptControl(ROOM_PUBLICATION_CRYPTO, ack!)).toBe(true);
    });

    it('the multicast manager exposes no receipt signing', () => {
        const fixture = new RtcReceiveFixture();

        expect('signReceiptProof' in fixture.multicast).toBe(false);
    });

    it('forwards the copy only to the child hop whose subtree has not completed', async () => {
        const fixture = new RtcReceiveFixture();
        const delivered: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                delivered.push(message.id.msgId);
            }
        });
        const message = toCopyForSelf(await signAsOrigin(createMulticast({ seq: 1, acknowledgeSubtree: true })), []);
        await fixture.receive(message, 'peer-1');
        await fixture.receive(createChildAck(message, 'peer-2'), 'peer-2');

        await fixture.receive(message, 'peer-1');

        expect(delivered).toEqual([message.id.msgId]);
        await expect.poll(async () => readForwardedCopies(await fixture.outboundTo('peer-3'), message)).toBe(2);
        expect(readForwardedCopies(await fixture.outboundTo('peer-2'), message)).toBe(1);
        // Its own accepted ACK and the one it relayed for `peer-2` may be the ones the origin lost, so both go upward again.
        await expect.poll(async () => readUpstreamAcks(await fixture.outboundTo('peer-1')).toSorted()).toEqual([
            ['peer-2', 'delivered'],
            ['peer-2', 'delivered'],
            ['self', 'accepted'],
            ['self', 'accepted']
        ]);
    });

    it('writes no forward for a retried copy when no child hop is owed', async () => {
        const fixture = new RtcReceiveFixture();
        fixture.service.onAllInboxMessagesDo({ onMessage: async () => undefined });
        // The gap before seq 2 holds local delivery, so the row stays incomplete with every child complete.
        const message = toCopyForSelf(await signAsOrigin(createMulticast({ seq: 2, acknowledgeSubtree: true })), []);
        await fixture.receive(message, 'peer-1');
        await fixture.receive(createChildAck(message, 'peer-2'), 'peer-2');
        await fixture.receive(createChildAck(message, 'peer-3'), 'peer-3');

        await fixture.receive(message, 'peer-1');

        expect(await readRetriedForwardRows(fixture)).toEqual([]);
        expect(readForwardedCopies(await fixture.outboundTo('peer-3'), message)).toBe(1);
    });

    it('re-sends a relay whose subtree completed its terminal ACK', async () => {
        const fixture = new RtcReceiveFixture();
        fixture.service.onAllInboxMessagesDo({ onMessage: async () => undefined });
        const message = toCopyForSelf(await signAsOrigin(createMulticast({ seq: 1, acknowledgeSubtree: true })), []);
        await fixture.receive(message, 'peer-1');
        await fixture.receive(createChildAck(message, 'peer-2'), 'peer-2');
        await fixture.receive(createChildAck(message, 'peer-3'), 'peer-3');

        await fixture.receive(message, 'peer-1');

        // Every ACK it relayed goes upward again beside its terminal ACK: any of them may be the one the origin lost.
        await expect.poll(async () => readUpstreamAcks(await fixture.outboundTo('peer-1')).toSorted()).toEqual([
            ['peer-2', 'delivered'],
            ['peer-2', 'delivered'],
            ['peer-3', 'delivered'],
            ['peer-3', 'delivered'],
            ['self', 'accepted'],
            ['self', 'subtree-complete'],
            ['self', 'subtree-complete']
        ]);
    });

    it('ends the hop of a leaf outside the frozen audience with subtree-complete, never delivered', async () => {
        const fixture = new RtcReceiveFixture();
        const delivered: string[] = [];
        fixture.service.onAllInboxMessagesDo({
            onMessage: async (message) => {
                delivered.push(message.id.msgId);
            }
        });
        const message = toCopyForSelf(
            await signAsOrigin(toALFrozenMulticastMessage(createMulticast({ seq: 1, acknowledgeSubtree: true }), {
                recipientPeerIds: ['peer-2', 'peer-3'],
                snapshotVersion: 1
            })),
            ['peer-2', 'peer-3']
        );

        await fixture.receive(message, 'peer-1');
        await fixture.receive(message, 'peer-1');

        expect(delivered).toEqual([]);
        await expect.poll(async () => readUpstreamAcks(await fixture.outboundTo('peer-1'))).toEqual([
            ['self', 'subtree-complete'],
            ['self', 'subtree-complete']
        ]);
    });
});

async function readRetriedForwardRows(fixture: RtcReceiveFixture): Promise<readonly string[]> {
    const entries = await Promise.all(
        (await fixture.stores.workQueue.getAllKeys()).map((key) => fixture.stores.workQueue.getItem(key))
    );
    const workType = toALInboundWorkType(fixture.stores.admissionStore.namespace, 'rtc');
    return entries.flatMap((entry) => {
        if (entry === undefined || entry.typeId !== workType) {
            return [];
        }
        const effect = decodeALInboundWorkEntry(entry, fixture.stores.admissionStore.namespace);
        return effect.payload.kind === 'forward-message' && effect.payload.retryPeerIds !== undefined
            ? [effect.effectId]
            : [];
    });
}

/** The copy an upstream peer addresses to this one; the visited peers are hops it must not forward to. */
function toCopyForSelf(message: shared.ALMessage, visitedPeerIds: readonly string[]): shared.ALMessage {
    return {
        ...message,
        forwarding: { ...message.forwarding, nextHopPeerIds: ['self'] },
        diagnostics: { ...message.diagnostics, visitedPeerIds }
    };
}

function createChildAck(message: shared.ALMessage, childPeerId: string): shared.ALMessage {
    return shared.newALAckControlMessage(
        { v: 4, msgId: `ack-${childPeerId}`, ts: Date.now(), senderId: childPeerId, traceId: 'trace-webrtc-rx-policy' },
        toTestALAckPayload({
            fromPeerId: childPeerId,
            toPeerId: 'self',
            ackedMsgId: message.id.msgId,
            originPeerId: message.id.senderId,
            logicalRecipientPeerId: childPeerId,
            status: 'delivered',
            observedAtEpochMs: Date.now(),
            carrier: 'rtc'
        })
    );
}

function readUpstreamAcks(outbound: readonly shared.ALMessage[]): readonly (readonly [string, string])[] {
    return outbound.flatMap((outgoing) => {
        const control = shared.parseALControlMessage(outgoing);
        return control?.type === 'ack'
            ? [[control.payload.logicalRecipientPeerId, control.payload.status] as const]
            : [];
    });
}

function readForwardedCopies(outbound: readonly shared.ALMessage[], message: shared.ALMessage): number {
    return outbound.filter((outgoing) => outgoing.id.msgId === message.id.msgId).length;
}

class RtcReceiveFixture {
    readonly service: shared.WebRtcRxStreamerService;
    readonly stores: shared.ALInboundRuntimeStores;
    private readonly nativeRuntime = installNativeRtcRuntime();
    private readonly connection;
    readonly multicast: shared.WebRtcOverlayMulticastManager;
    private readonly groups = new shared.LatestRepository<string, GroupSnapshot>();
    private readonly overlays = new shared.LatestRepository<string, shared.OverlayInfo>();
    private readonly ready: Promise<void[]>;
    private readonly inboundBatches = new ALWorkBatchTestObserver();
    private readonly openings: Promise<void>[] = [];

    constructor(
        stores = shared.createDefaultInMemoryALInboundRuntimeStores(),
        roomAuthorityRefresh?: shared.WebRtcRxStreamerService.Input['roomAuthorityRefresh']
    ) {
        onTestFinished(() => this.nativeRuntime.dispose());
        onTestFinished(() => this.groups.dispose());
        onTestFinished(() => this.overlays.dispose());
        this.stores = stores;
        this.connection = createNativeRtcConnectionFixture(
            {
                sessionId: 'self',
                token: 'test-token',
                iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 60_000 },
                dataChannelName: 'test',
                rtcSignalingTopicId: 'rtc-signaling'
            },
            this.nativeRuntime,
            { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
        );
        onTestFinished(() => this.connection.dispose());
        this.observeRoomAuthority();
        this.multicast = new shared.WebRtcOverlayMulticastManager({
            quotaNow: Date.now,
            timers: createDefaultTimers(),
            creationNow: Temporal.Now.instant,
            connectionService: this.connection.service,
            groupCache: this.groups,
            overlayCache: this.overlays,
            layoutTransitionsCache: new shared.LatestRepository(),
            plannedOverlayCache: new shared.LatestRepository(),
            replacedLayoutOverlapMs: 15_000,
            multicasterFactory: (overlayId) => new shared.WebRtcOverlayMulticastService(overlayId, this.connection.service),
            qosProvider: toALCarrierQosInputProvider(AL_RTC_OVERLAY_CAPABILITIES, undefined),
            outboundDiagnostics: undefined,
            outboundSettlements: undefined,
            outboundRuntime: createDefaultALOutboundRuntimeResources({ decodePrepared: decodeALOutboundTransportMessage }),
            circuitBreaker: shared.toCircuitBreaker(),
            rateLimiter: shared.toRateLimiter(),
            faultPort: createPassThroughTransportFaultPort(),
            dequeueResilience: createDefaultALOutboundDequeueResilience(),
            grantedTopics: NO_RTC_GRANTED_TOPICS,
            // The manager is keyless: the session's receipt signing reaches its inbound runtime from the streamer alone.
            publicationCrypto: UNAVAILABLE_PUBLICATION_CRYPTO,
            // It still verifies the receipted room sends it receives (D756) against the keys its room names.
            publicationVerifier: createRoomPublicationVerifier(this.groups),
            topicSubscriptions: NO_RTC_TOPIC_SUBSCRIPTIONS,
            selfPrincipalId: this.connection.service.input.sessionId
        });
        onTestFinished(() => this.multicast.dispose());
        const inboundDiagnostics: ALInboundRuntimeDiagnosticsSink = Object.assign(() => {}, {
            acknowledgementCapture: { evidence: ALInboundAcknowledgementEvidence, batchObservations: this.inboundBatches.batchObservations }
        });
        this.service = shared.createDefaultWebRtcRxStreamerService({
            onOrderingSkip: () => {},
            multicast: this.multicast,
            publicationCrypto: ROOM_PUBLICATION_CRYPTO,
            sessionId: 'self',
            inboundStores: stores,
            inboundDiagnostics,
            roomAuthorityRefresh
        });
        onTestFinished(async () => {
            const outcomes = await Promise.allSettled([this.service.dispose(), ...this.openings]);
            const failure = outcomes.find((outcome) => outcome.status === 'rejected');
            if (failure?.status === 'rejected') {
                throw failure.reason;
            }
        });
        this.service.setRttReportingPeerIds([]);
        this.startPeers();
        this.ready = Promise.all(this.openings);
        void this.ready.catch(() => undefined);
    }

    private startPeers(): void {
        for (const peerId of ['peer-1', 'peer-2', 'peer-3']) {
            this.connection.service.ensurePeerConnectionStarted(peerId, true);
            this.service.addPeer(this.connection.service.readPeer(peerId)!);
            const opening = this.connection.nativePeer(peerId).channels[0].open();
            void opening.catch(() => undefined);
            this.openings.push(opening);
        }
    }

    private observeRoomAuthority(): void {
        const snapshot = createAcceptedGroupSnapshotFixture(['self', 'peer-1', 'peer-2', 'peer-3']);
        this.groups.accept('group-1', {
            ...snapshot,
            activeSessions: snapshot.activeSessions.map((session) => ({
                ...session,
                expiresAtEpochMs: Date.now() + 60_000,
                publicationKey: ROOM_PUBLICATION_KEY
            }))
        });
        this.overlays.accept('group-1', {
            sourceGroupStateCausalRevision: snapshot.causalRevision,
            provenance: 'server',
            state: 'active',
            overlayId: 'group-1',
            groupRef: roomRef,
            topology: 'tree',
            name: 'test',
            createdByClientId: 'owner',
            createdAtEpochMs: 1,
            nextHopSessionIds: ['peer-2', 'peer-3'],
            nextHopsBySessionId: undefined,
            degreeLimit: 2,
            overlayVersion: 1,
            updatedAtEpochMs: 1
        });
    }

    async receive(message: shared.ALMessage, peerId: string): Promise<void> {
        await this.ready;
        await this.connection.nativePeer(peerId).channels[0].receive(JSON.stringify(message));
        await this.inboundBatches.waitForPublishedBatches();
    }

    async outboundTo(peerId: string): Promise<shared.ALMessage[]> {
        return this.connection.nativePeer(peerId).channels[0].sent.map((frame) => decodePersistedALMessage(String(frame)));
    }

    async outbound(): Promise<shared.ALMessage[]> {
        return this.connection.service.knownPeerIds().flatMap((peerId) =>
            this.connection.nativePeer(peerId).channels[0].sent.map((frame) => decodePersistedALMessage(String(frame)))
        );
    }
}

interface UnicastFixtureInput {
    readonly acknowledge: boolean;
    readonly exclusive: boolean;
}

function createUnicast(input: UnicastFixtureInput): shared.ALMessage {
    return shared.newALUnicastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'peer-1',
        route: { topicId: 'tasks', resourceId: 'job', contextId: 'queue' },
        toPeerId: 'self',
        typeId: 'tasks.job.v1',
        resource: { text: 'hello' },
        options: {
            qos: {
                ack: { algo: input.acknowledge ? 'hop' : 'none' },
                ownership: { algo: input.exclusive ? 'exclusive' : 'shared' }
            }
        }
    });
}

/** A receipted room send as its origin `peer-1` signs it, expiry bound, with the key the room names for it (D756). */
async function signAsOrigin(message: shared.ALMessage): Promise<shared.ALMessage> {
    return await signPublication(ROOM_PUBLICATION_CRYPTO, {
        ...message,
        constraints: { ...message.constraints, expiresAtMs: message.id.ts + 30_000 }
    });
}

interface MulticastFixtureInput {
    readonly seq: number;
    readonly acknowledgeSubtree: boolean;
    readonly minSnapshotVersion?: number;
}

function createMulticast(input: MulticastFixtureInput): shared.ALMessage {
    const message = shared.newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: {
                topicId: 'chat',
                resourceId: `message-${input.seq}`,
                contextId: 'group-1'
            },
            groupRef: roomRef,
            typeId: 'chat.message.v1',
            resource: { text: `message ${input.seq}` },
            options: {
                seq: input.seq,
                reliability: 'at-least-once',
                ack: input.acknowledgeSubtree ? 'all-logical-recipients' : 'none',
                minSnapshotVersion: input.minSnapshotVersion
            }
        }
    );
    return toALFrozenMulticastMessage(message, { recipientPeerIds: ['self', 'peer-2', 'peer-3'], snapshotVersion: 1 });
}

const endpoints: RtcEndpointFixture[] = [];

afterEach(async () => {
    const outcomes = await Promise.allSettled(endpoints.splice(0).map((endpoint) => endpoint.close()));
    vi.restoreAllMocks();
    const failure = outcomes.find((outcome) => outcome.status === 'rejected');
    if (failure?.status === 'rejected') {
        throw toError(failure.reason);
    }
});

describe('RTC receiver consumer dispatch', () => {
    it('delivers exclusive messages only to the matching consumer', async () => {
        const { sender, receiver } = createConnectedEndpoints();
        const receivedByType: string[] = [];
        receiver.streamer.onInboxMessageDo('tasks.job.v1', {
            onMessage: async (message) => {
                receivedByType.push(message.id.msgId);
            }
        });
        const message = exclusiveMessage();

        await sender.sendAndWaitForDelivery(message);
        await sender.sendAndWaitForDelivery(message);

        expect(receivedByType).toEqual([message.id.msgId]);
        expect(receiver.delivered).toEqual([]);
    });

    it('delivers exclusive messages to the wildcard consumer when no type consumer exists', async () => {
        const { sender, receiver } = createConnectedEndpoints();
        const message = exclusiveMessage();

        await sender.sendAndWaitForDelivery(message);

        expect(receiver.delivered.map((entry) => entry.id.msgId)).toEqual([message.id.msgId]);
    });

    it('delivers shared messages to type and wildcard consumers and sends a correlated receiver ACK', async () => {
        const { sender, receiver } = createConnectedEndpoints();
        const receivedByType: string[] = [];
        receiver.streamer.onInboxMessageDo('chat.message.v1', {
            onMessage: async (message) => {
                receivedByType.push(message.id.msgId);
            }
        });
        const message = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: {
                    topicId: 'chat',
                    resourceId: 'message',
                    contextId: 'conversation'
                },
                toPeerId: 'receiver',
                typeId: 'chat.message.v1',
                resource: { text: 'hello' },
                options: {
                    qos: { ack: { algo: 'hop', opts: { timeoutMs: 1000 } }, durability: { algo: 'volatile' } }
                }
            }
        );

        await sender.sendAndWaitForDelivery(message);

        await expect.poll(() => receivedByType).toEqual([message.id.msgId]);
        expect(receiver.delivered.map((entry) => entry.id.msgId)).toEqual([message.id.msgId]);
        await expect.poll(() => receiver.sent.filter((entry) => entry.payload.typeId === AL_CONTROL_ACK_TYPE_ID))
            .toHaveLength(1);
        const acknowledgements = receiver.sent.filter((entry) => entry.payload.typeId === AL_CONTROL_ACK_TYPE_ID);
        expect(JSON.parse(acknowledgements[0].payload.resource)).toMatchObject({
            fromPeerId: 'receiver',
            toPeerId: 'sender',
            ackedMsgId: message.id.msgId,
            originPeerId: 'sender',
            logicalRecipientPeerId: 'receiver',
            status: 'delivered'
        });
    });
});

interface ConnectedEndpoints {
    readonly sender: RtcEndpointFixture;
    readonly receiver: RtcEndpointFixture;
}

function createConnectedEndpoints(): ConnectedEndpoints {
    const sender = new RtcEndpointFixture('sender', 'receiver');
    endpoints.push(sender);
    const receiver = new RtcEndpointFixture('receiver', 'sender');
    endpoints.push(receiver);
    sender.connect(receiver);
    receiver.connect(sender);
    return { sender, receiver };
}

function exclusiveMessage() {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: {
                topicId: 'tasks',
                resourceId: 'job',
                contextId: 'queue'
            },
            toPeerId: 'receiver',
            typeId: 'tasks.job.v1',
            resource: { text: 'claim me' },
            options: {
                qos: { ownership: { algo: 'exclusive' }, durability: { algo: 'volatile' } }
            }
        }
    );
}
