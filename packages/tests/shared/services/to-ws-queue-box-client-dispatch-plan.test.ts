import { describe, expect, it } from 'vitest';

import {
    AL_WS_CLIENT_CAPABILITIES,
    toALCarrierQosInputProvider
} from '@shared/al-contracts/al-carrier-capabilities.ts';
import { newALMulticastMessage, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toWsQueueBoxClientDispatchPlan } from '@shared/services/ws-queue-box-client/to-ws-queue-box-client-dispatch-plan.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
/** Well formed and unverified: no WS planner reads a proof. */
const PROOF = { alg: 'ES256', keyId: 'k'.repeat(43), signature: 's'.repeat(86) } as const;
const CONTEXT = {
    sessionId: 'self',
    serverPeerId: 'server',
    socketOpen: true,
    nowMs: Date.now(),
    backpressured: false,
    qosProvider: toALCarrierQosInputProvider(AL_WS_CLIENT_CAPABILITIES, undefined)
};

function commandToServer(): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'room.command', resourceId: 'command-1', contextId: ROOM.groupId },
            toPeerId: 'server',
            typeId: 'command.v1',
            resource: {},
            options: {
                groupRef: ROOM,
                ttlMs: 30_000,
                reliability: 'at-least-once',
                ack: 'receiver',
                qos: { durability: { algo: 'local-outbox' } }
            }
        }
    );
}

describe('the WS client dispatch plan', () => {
    it('persists a durable command to the server and tracks the server itself as its receiver', () => {
        const plan = toWsQueueBoxClientDispatchPlan(commandToServer(), CONTEXT);

        expect(plan).toMatchObject({
            lane: 'durable',
            ackTracking: {
                enabled: true,
                mode: 'receiver',
                timeoutMs: 2_000,
                maxAttempts: 3,
                expectedPeerIds: ['server'],
                nextHopPeerIds: ['server']
            },
            retryTracking: { enabled: true, maxAttempts: 3 }
        });
        expect(plan.msg.qos?.durability).toEqual({ algo: 'local-outbox' });
        expect(plan.preparedMessages).toHaveLength(1);
    });

    it('plans its tracking through the carriers\' one module: the ack over its receipt audience, no repair for none', () => {
        const plan = toWsQueueBoxClientDispatchPlan(commandToServer(), CONTEXT);

        expect(plan.ackTracking).toStrictEqual({
            enabled: true,
            timeoutMs: 2_000,
            maxAttempts: 3,
            expectedPeerIds: ['server'],
            expectedPeerIdsUpdate: undefined,
            nextHopPeerIds: ['server'],
            mode: 'receiver'
        });
        expect(plan.repairTracking).toBeUndefined();
        expect(toWsQueueBoxClientDispatchPlan(roomSend('best-effort'), CONTEXT).ackTracking).toBeUndefined();
    });

    it('preserves the original signed envelope when WS selects its local expiry policy', () => {
        const message = roomSend('best-effort');
        const proven: ALMessage = { ...message, proof: PROOF };

        const plan = toWsQueueBoxClientDispatchPlan(proven, CONTEXT);

        expect(plan.msg).toEqual(proven);
        expect(toWsQueueBoxClientDispatchPlan(message, CONTEXT).msg.qos?.expiry).toBeDefined();
    });

    it('tracks no server hop while the server names no peer id', () => {
        const plan = toWsQueueBoxClientDispatchPlan(commandToServer(), {
            ...CONTEXT,
            serverPeerId: undefined
        });

        // With no server id, a receiver unicast expects its addressee's ACK through the server's admitted receipt.
        expect(plan.ackTracking).toMatchObject({
            mode: 'receiver',
            expectedPeerIds: [],
            nextHopPeerIds: []
        });
    });
});

function roomSend(reliability: 'best-effort' | 'at-least-once'): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'chat', resourceId: `room-${reliability}`, contextId: ROOM.groupId },
            groupRef: ROOM,
            typeId: 'chat.message.v1',
            resource: {},
            options: { reliability, ack: 'none', ttlMs: 30_000 }
        }
    );
}

describe('the WS client\'s congestion decision on its own socket (D184, D185)', () => {
    it('refuses a best-effort send as congested while its socket is backpressured', () => {
        const plan = toWsQueueBoxClientDispatchPlan(roomSend('best-effort'), { ...CONTEXT, backpressured: true });

        expect(plan).toMatchObject({
            dropReasonCode: 'congested',
            dropReason: 'Carrier backpressure dropped the send',
            congestionDrop: { cause: 'backpressured', priority: 0 },
            lane: 'volatile',
            preparedMessages: []
        });
    });

    it('lets an at-least-once send through backpressure under the default policy, leaving the wait to submission', () => {
        const plan = toWsQueueBoxClientDispatchPlan(roomSend('at-least-once'), { ...CONTEXT, backpressured: true });

        expect(plan.dropReasonCode).toBeUndefined();
        expect(plan.preparedMessages).toHaveLength(1);
    });

    it('refuses a send of any priority under the reject policy', () => {
        const message = roomSend('at-least-once');
        const rejecting = { ...message, qos: { ...message.qos, congestion: { algo: 'reject', opts: { priority: 9 } } } } as const;

        const plan = toWsQueueBoxClientDispatchPlan(rejecting, { ...CONTEXT, backpressured: true });

        expect(plan).toMatchObject({ dropReasonCode: 'congested', congestionDrop: { cause: 'backpressured', priority: 9 } });
    });

    it('leaves a send its session bound marks overloaded to the session ledger, which names the limit', () => {
        const overloadedProvider = toALCarrierQosInputProvider(AL_WS_CLIENT_CAPABILITIES, {
            liveForMessage: () => ({ overloaded: true })
        });

        const plan = toWsQueueBoxClientDispatchPlan(roomSend('best-effort'), {
            ...CONTEXT,
            qosProvider: overloadedProvider
        });

        expect(plan.dropReasonCode).toBeUndefined();
        expect(plan.congestionDrop).toBeUndefined();
    });
});
