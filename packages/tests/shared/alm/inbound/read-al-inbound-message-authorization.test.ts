import {
    describe,
    expect,
    it
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    newALAckControlMessage,
    newALNackControlMessage,
    newALServerControlMessage
} from '@shared/al-contracts/al-control.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { readALInboundMessageAuthorization, toALInboundReceiver } from '@shared/alm/inbound/read-al-inbound-message-authorization.ts';
import type { StateScope } from '@shared/api/state-types.ts';

import { toTestALAckPayload, toTestALNackPayload } from '../../../al-control-test-payloads.ts';

const SERVER = toALInboundReceiver(
    'server',
    (ack) =>
        Promise.resolve(
            ack.originPeerId === 'origin' ? undefined : { code: 'unauthorized', message: 'AL acknowledgement names no receipt this server aggregates' }
        ),
    undefined
);

describe('inbound control addressing', () => {
    it.each(
        [
            ['forged origin', createReceiverAcknowledgement('origin'), toWsClientSource('attacker'), 'AL origin does not match the authenticated peer'],
            ['local ACK', createReceiverAcknowledgement('server'), toWsClientSource('recipient'), undefined],
            [
                'nonlocal RTC ACK',
                createReceiverAcknowledgement('origin'),
                { kind: 'rtc-peer', peerId: 'recipient' },
                'Direct RTC envelope is addressed to another recipient'
            ]
        ] as const
    )('preserves the %s decision without reading relay authority', async (_name, message, source, rejection) => {
        const relayObservations: string[] = [];
        const receiver = toALInboundReceiver('server', (ack) => {
            relayObservations.push(ack.ackedMsgId);
            return Promise.resolve({ code: 'unauthorized', message: 'Unrelated relay refusal' });
        }, undefined);

        const authorization = await readALInboundMessageAuthorization(message, source, receiver);

        expect(authorization.left).toEqual(rejection === undefined ? undefined : { code: 'unauthorized', message: rejection });
        expect(authorization.right).toEqual(rejection === undefined ? message : undefined);
        expect(relayObservations).toEqual([]);
    });

    it('admits a none-kept NACK from the server alone at the origin, and lets the server judge one by its room', async () => {
        const report = newALNackControlMessage(
            { v: 4, msgId: 'report', ts: 1, senderId: 'recipient', traceId: 'trace-none-kept-ingress' },
            toTestALNackPayload({
                msgId: 'refused-value',
                fromPeerId: 'recipient',
                toPeerId: 'origin',
                reason: 'none-kept',
                refusedChannel: {
                    groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
                    topicId: 'room.live',
                    typeId: 'pose',
                    origins: [{ peerId: 'origin', lateByMs: 110 }]
                }
            })
        );
        const origin = toALInboundReceiver('origin', undefined, undefined);

        const answers = await Promise.all([
            readALInboundMessageAuthorization(report, { kind: 'trusted-server' }, origin),
            readALInboundMessageAuthorization(report, { kind: 'rtc-peer', peerId: 'recipient' }, origin),
            readALInboundMessageAuthorization(report, toWsClientSource('recipient'), SERVER)
        ]);

        expect(answers.map((answer) => answer.left?.message)).toEqual([
            undefined,
            'A none-kept NACK reaches its origin over WS alone, where the server judges it by the room it names',
            undefined
        ]);
    });

    it('supplies the original decoded control identity and the scope its WS sender authenticated in', async () => {
        const message = createReceiverAcknowledgement('stranger');
        const calls: Array<readonly [ALMessage['id'], StateScope]> = [];
        const receiver = toALInboundReceiver('server', (_ack, controlIdentity, senderScope) => {
            calls.push([controlIdentity, senderScope]);
            return Promise.resolve({ code: 'unauthorized', message: 'closed relay refusal' });
        }, undefined);
        expect((await readALInboundMessageAuthorization(message, toWsClientSource('recipient'), receiver)).left).toEqual({
            code: 'unauthorized',
            message: 'closed relay refusal'
        });
        expect(calls).toEqual([[
            { v: 4, msgId: 'ack-1', senderId: 'recipient', ts: 1, traceId: 'trace-read-al-inbound-message-authorization' },
            { applicationId: 'app', workspaceId: 'workspace' }
        ]]);
    });

    it('waits for the receiver\'s answer about a relayed acknowledgement', async () => {
        // Receivers that answer after a timer turn: a caller that took the pending promise for the verdict would refuse
        // the admitted ACK (a promise is truthy) and admit nothing it was told to refuse.
        const ackToOrigin = createReceiverAcknowledgement('origin');
        const wsClientSource = toWsClientSource('recipient');
        const refusal = { code: 'unauthorized', message: 'refused later' } as const;
        const later = <T>(value: T) => () => new Promise<T>((resolve) => setTimeout(() => resolve(value), 0));
        const refusing = toALInboundReceiver('server', later(refusal), undefined);
        const admitting = toALInboundReceiver('server', later(undefined), undefined);
        expect((await readALInboundMessageAuthorization(ackToOrigin, wsClientSource, refusing)).left).toEqual(refusal);
        expect((await readALInboundMessageAuthorization(ackToOrigin, wsClientSource, admitting)).right).toEqual(ackToOrigin);
    });

    it('admits a receiver ACK addressed to an origin the WS server relays for', async () => {
        const authorization = await readALInboundMessageAuthorization(createReceiverAcknowledgement('origin'), toWsClientSource('recipient'), SERVER);

        expect(authorization.left).toBeUndefined();
    });

    it('answers a receiver ACK the server cannot count with the relay rejection', async () => {
        const authorization = await readALInboundMessageAuthorization(createReceiverAcknowledgement('stranger'), toWsClientSource('recipient'), SERVER);

        expect(authorization.left).toEqual({ code: 'unauthorized', message: 'AL acknowledgement names no receipt this server aggregates' });
    });

    it.each(['server', 'origin'])('refuses a WS session ACK to %s that speaks for another recipient', async (toPeerId) => {
        const forged = newALAckControlMessage(
            { v: 4, msgId: 'ack-forged', senderId: 'recipient', ts: 1, traceId: 'trace-read-al-inbound-message-authorization' },
            toTestALAckPayload({
                ackedMsgId: 'message-1',
                fromPeerId: 'recipient',
                toPeerId,
                originPeerId: toPeerId,
                logicalRecipientPeerId: 'another-recipient',
                carrier: 'ws',
                status: 'delivered',
                observedAtEpochMs: 1
            })
        );

        const relayObservations: string[] = [];
        const receiver = toALInboundReceiver('server', (ack) => {
            relayObservations.push(ack.ackedMsgId);
            return Promise.resolve({ code: 'unauthorized', message: 'Unrelated relay refusal' });
        }, undefined);

        expect((await readALInboundMessageAuthorization(forged, toWsClientSource('recipient'), receiver)).left).toEqual({
            code: 'unauthorized',
            message: 'AL acknowledgement from a WS session speaks for another recipient than its sender'
        });
        expect(relayObservations).toEqual([]);
    });

    // I1: a WS session never relays, so a `not-subscribed` NACK it sends can only remove itself from an audience.
    it.each(['server', 'origin'])('refuses a WS session NACK to %s that speaks for another recipient', async (toPeerId) => {
        const forged = newALNackControlMessage(
            { v: 4, msgId: 'nack-forged', senderId: 'recipient', ts: 1, traceId: 'trace-read-al-inbound-message-authorization' },
            toTestALNackPayload({
                msgId: 'message-1',
                fromPeerId: 'recipient',
                logicalRecipientPeerId: 'another-recipient',
                toPeerId,
                reason: 'not-subscribed',
                observedAtEpochMs: 1
            })
        );

        expect((await readALInboundMessageAuthorization(forged, toWsClientSource('recipient'), SERVER)).left).toEqual({
            code: 'unauthorized',
            message: 'AL NACK from a WS session speaks for another recipient than its sender'
        });
    });

    it('refuses a nonlocal NACK and an ACK without relay authority', async () => {
        const nack = createGapNack('recipient');

        expect((await readALInboundMessageAuthorization(nack, toWsClientSource('recipient'), SERVER)).left?.code).toBe('unauthorized');
        expect(
            (await readALInboundMessageAuthorization(
                createReceiverAcknowledgement('origin'),
                toWsClientSource('recipient'),
                toALInboundReceiver('server', undefined, undefined)
            ))
                .left?.code
        )
            .toBe('unauthorized');
    });

    describe('a session NACK addressed to the origin of a track the server relays (P2)', () => {
        /** The server relays `origin`'s `message-1` to the audience it admitted: `recipient` alone. */
        const RELAYING_SERVER = toALInboundReceiver('server', undefined, (request, requesterPeerId) =>
            Promise.resolve(
                request.msgId === 'message-1' && request.toPeerId === 'origin' && requesterPeerId === 'recipient'
                    ? undefined
                    : { code: 'unauthorized', message: 'AL repair request names no relayed message admitted to its sender' }
            ));

        it('admits the gap NACK of a session inside the admitted audience', async () => {
            const nack = createGapNack('recipient');

            expect((await readALInboundMessageAuthorization(nack, toWsClientSource('recipient'), RELAYING_SERVER)).right).toBe(nack);
        });

        it('refuses the gap NACK of a session outside the admitted audience', async () => {
            expect((await readALInboundMessageAuthorization(createGapNack('outsider'), toWsClientSource('outsider'), RELAYING_SERVER)).left)
                .toEqual({ code: 'unauthorized', message: 'AL repair request names no relayed message admitted to its sender' });
        });

        it('admits no NACK addressed to another peer from a source that is not a WS session', async () => {
            const asked: string[] = [];
            const receiver = toALInboundReceiver('server', undefined, (request) => {
                asked.push(request.msgId);
                return Promise.resolve(undefined);
            });

            const authorization = await readALInboundMessageAuthorization(createGapNack('recipient'), { kind: 'trusted-server' }, receiver);

            expect(authorization.left).toEqual({ code: 'unauthorized', message: 'Control is addressed to another local receiver' });
            expect(asked).toEqual([]);
        });
    });

    it.each(
        [
            ['receipt', 'ws-client'],
            ['receipt', 'rtc-peer'],
            ['ordering-report', 'ws-client'],
            ['ordering-report', 'rtc-peer']
        ] as const
    )('refuses a %s from a %s source as a typed rejection', async (type, kind) => {
        const source: ALInboundMessageRuntime.Source = kind === 'ws-client' ? toWsClientSource('server') : { kind, peerId: 'server' };

        const authorization = await readALInboundMessageAuthorization(createServerControl(type), source, toALInboundReceiver('origin', undefined, undefined));

        expect(authorization.left).toEqual({ code: 'unauthorized', message: `AL ${type} control comes only from the trusted server` });
    });

    it.each(['receipt', 'ordering-report'] as const)('accepts a %s addressed to this origin from the trusted server', async (type) => {
        const control = createServerControl(type);

        const authorization = await readALInboundMessageAuthorization(control, { kind: 'trusted-server' }, toALInboundReceiver('origin', undefined, undefined));

        expect(authorization.right).toBe(control);
    });

    // #1005 leaves a room send's origin to its proof, so an RTC relay may pass a room send under another sender. A
    // server control dressed as a frozen room send is still no room member's to relay: it is refused, never admitted.
    it.each(['receipt', 'ordering-report'] as const)('refuses a %s an RTC relay passes as a frozen room send', async (type) => {
        const room = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
        const control: ALMessage = {
            ...createServerControl(type),
            targets: { mode: 'multicast', groupRef: room, recipientPeerIds: ['origin'], snapshotVersion: 3 }
        };

        const authorization = await readALInboundMessageAuthorization(
            control,
            { kind: 'rtc-peer', peerId: 'relay' },
            toALInboundReceiver('origin', undefined, undefined)
        );

        expect(authorization.right).toBeUndefined();
        expect(authorization.left?.code).toBe('malformed');
    });
});

describe('inbound frozen room audience', () => {
    const room = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
    const multicast: ALMessage = {
        id: { v: 4, msgId: 'room-message', senderId: 'origin', ts: 1, traceId: 'trace-read-al-inbound-message-authorization' },
        route: { topicId: 'chat', resourceId: 'resource', contextId: 'room' },
        targets: { mode: 'multicast', groupRef: room },
        payload: { typeId: 'chat', resource: '{}' }
    };
    const frozen: ALMessage = {
        ...multicast,
        targets: { mode: 'multicast', groupRef: room, recipientPeerIds: ['receiver'], snapshotVersion: 4 }
    };
    const receiver = toALInboundReceiver('receiver', undefined, undefined);

    it('refuses an RTC peer copy of a room multicast whose origin froze no audience', async () => {
        expect((await readALInboundMessageAuthorization(multicast, { kind: 'rtc-peer', peerId: 'relay' }, receiver)).left).toEqual({
            code: 'malformed',
            message: 'RTC room multicast carries no frozen audience'
        });
    });

    it('admits a frozen RTC copy, and an unfrozen one from a WS session the server freezes at admission', async () => {
        expect((await readALInboundMessageAuthorization(frozen, { kind: 'rtc-peer', peerId: 'relay' }, receiver)).left).toBeUndefined();
        expect((await readALInboundMessageAuthorization(multicast, toWsClientSource('origin'), SERVER)).left).toBeUndefined();
    });
});

/**
 * Q6: an RTC copy that is no room send -- neither a room multicast nor a broadcast naming its room -- names its channel
 * peer as its sender, as a unicast does; a room send's origin is proven by the proof RTC requires of it instead. The
 * shapes between the two, a copy on a room topic that names no room and a room broadcast without its room, are bound to
 * the channel peer too, so no RTC copy is neither proven nor bound.
 */
describe('the sender of an RTC copy that is no room send', () => {
    const receiver = toALInboundReceiver('receiver', undefined, undefined);
    const shapes: ReadonlyArray<readonly [string, string, ALMessage['targets']]> = [
        ['world broadcast', 'chat', { mode: 'broadcast', scope: 'world' }],
        ['all broadcast', 'chat', { mode: 'broadcast', scope: 'all' }],
        ['untargeted message', 'chat', undefined],
        ['untargeted message on a room topic', 'room.chat', undefined],
        ['world broadcast on a room topic', 'room.chat', { mode: 'broadcast', scope: 'world' }],
        ['all broadcast on a room topic', 'room.chat', { mode: 'broadcast', scope: 'all' }],
        ['room broadcast naming no room', 'room.chat', { mode: 'broadcast', scope: 'room' }],
        ['principal broadcast naming no room', 'chat', { mode: 'broadcast', scope: 'principal' }]
    ];

    it.each(shapes)('refuses a %s whose sender is not its channel peer', async (_name, topicId, targets) => {
        const authorization = await readALInboundMessageAuthorization(
            createNonRoomMessage(topicId, targets),
            { kind: 'rtc-peer', peerId: 'member' },
            receiver
        );

        expect(authorization.left).toEqual({ code: 'unauthorized', message: 'AL origin does not match the authenticated peer' });
    });

    it.each(shapes)('admits a %s its channel peer sends as its own', async (_name, topicId, targets) => {
        const message = createNonRoomMessage(topicId, targets);

        expect((await readALInboundMessageAuthorization(message, { kind: 'rtc-peer', peerId: 'origin' }, receiver)).right).toBe(message);
    });

    it('leaves the origin of a room send to its proof: a room broadcast naming its room passes another peer', async () => {
        const room = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
        const message = createNonRoomMessage('room.chat', { mode: 'broadcast', scope: 'room', groupRef: room });

        expect((await readALInboundMessageAuthorization(message, { kind: 'rtc-peer', peerId: 'relay' }, receiver)).right).toBe(message);
    });
});

function createNonRoomMessage(topicId: string, targets: ALMessage['targets']): ALMessage {
    return {
        id: { v: 4, msgId: 'non-room', senderId: 'origin', ts: 1, traceId: 'trace-read-al-inbound-message-authorization' },
        route: { topicId, resourceId: 'resource', contextId: 'world' },
        ...(targets === undefined ? {} : { targets }),
        payload: { typeId: 'chat', resource: '{}' }
    };
}

function toWsClientSource(peerId: string): ALInboundMessageRuntime.Source {
    return { kind: 'ws-client', peerId, authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' } };
}

function createReceiverAcknowledgement(originPeerId: string): ALMessage {
    return newALAckControlMessage(
        { v: 4, msgId: 'ack-1', senderId: 'recipient', ts: 1, traceId: 'trace-read-al-inbound-message-authorization' },
        toTestALAckPayload({
            ackedMsgId: 'message-1',
            fromPeerId: 'recipient',
            toPeerId: originPeerId,
            originPeerId,
            logicalRecipientPeerId: 'recipient',
            carrier: 'ws',
            status: 'delivered',
            observedAtEpochMs: 1
        })
    );
}

function createGapNack(fromPeerId: string): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `nack-${fromPeerId}`, senderId: fromPeerId, ts: 1, traceId: 'trace-read-al-inbound-message-authorization' },
        toTestALNackPayload({
            msgId: 'message-1',
            fromPeerId,
            logicalRecipientPeerId: fromPeerId,
            toPeerId: 'origin',
            reason: 'gap',
            observedAtEpochMs: 1,
            orderingKey: 'game-1:origin:1',
            expectedSeq: 2,
            missingRanges: [{ from: 2, to: 2 }]
        })
    );
}

function createServerControl(type: 'receipt' | 'ordering-report'): ALMessage {
    const id = { v: 4, msgId: `${type}-1`, senderId: 'server', ts: 1, traceId: 'trace-read-al-inbound-message-authorization' } as const;
    if (type === 'ordering-report') {
        return newALServerControlMessage(id, {
            type,
            payload: {
                msgId: 'message-1',
                originPeerId: 'origin',
                orderingKey: 'game-1',
                seq: 2,
                audiencePeerIds: ['recipient', 'left-out'],
                droppedPeerIds: ['left-out'],
                observedAtEpochMs: 1
            }
        });
    }
    return newALServerControlMessage(id, {
        type,
        payload: {
            msgId: 'message-1',
            originPeerId: 'origin',
            expectedRecipientPeerIds: ['recipient'],
            confirmedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: [],
            snapshotVersion: 3,
            phase: 'admitted',
            observedAtEpochMs: 1
        }
    });
}
