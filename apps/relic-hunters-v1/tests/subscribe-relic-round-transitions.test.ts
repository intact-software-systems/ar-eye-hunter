import {
    RELIC_PROTOCOL_VERSION,
    RELIC_TOPICS,
    RELIC_TYPES,
    type RelicRoundTransitionEvent
} from '@relic-hunters/mod.ts';
import type {
    RallarMessage,
    RallarRoomMessageChannelDefinition,
    RallarTypedMessageChannel,
    RallarTypedPayloadListener
} from '@shared-web/browser/rallar.ts';
import { newALBroadcastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
import type { ALInboundResyncCursor } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import type { ALInboundOrderingSkip } from '@shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts';
import { DEFAULT_STATE_APPLICATION_ID, DEFAULT_STATE_WORKSPACE_ID } from '@shared/api/state-types.ts';
import { describe, expect, it } from 'vitest';
import { subscribeRelicRoundTransitions } from '../src/game/subscribe-relic-round-transitions.ts';

const ROOM_REF = {
    applicationId: DEFAULT_STATE_APPLICATION_ID,
    workspaceId: DEFAULT_STATE_WORKSPACE_ID,
    groupId: 'room-1'
};

const ROUND_STARTED: RelicRoundTransitionEvent = {
    protocolVersion: RELIC_PROTOCOL_VERSION,
    gameId: 'room-1',
    createdAtEpochMs: 1,
    round: 1,
    phase: 'planning',
    transition: 'round-started',
    text: 'Alice started the expedition.'
};

type RelicRoundTransitionFacade = Parameters<typeof subscribeRelicRoundTransitions>[0];

describe('the Relic round-transition channel', () => {
    it('subscribes the room\'s notification channel with a recovery owner for every incarnation of the room\'s game', () => {
        const double = createFacadeDouble();
        let resyncs = 0;

        const unsubscribe = subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: () => undefined,
            onResyncRequired: () => {
                resyncs += 1;
            }
        });

        expect(double.roomDefinitions).toEqual([{
            topicId: RELIC_TOPICS.event,
            typeId: RELIC_TYPES.event,
            roomRef: ROOM_REF,
            purpose: 'notification',
            access: 'members',
            recovery: { onResyncRequired: expect.any(Function) }
        }]);
        double.roomDefinitions[0].recovery?.onResyncRequired(toResyncCursor('room-2:1000'));
        double.roomDefinitions[0].recovery?.onResyncRequired(toResyncCursor('room-10:1000'));
        expect(resyncs).toBe(0);
        double.roomDefinitions[0].recovery?.onResyncRequired(toResyncCursor('room-1:900'));
        double.roomDefinitions[0].recovery?.onResyncRequired(toResyncCursor('room-1:1000'));
        expect(resyncs).toBe(2);
        expect(double.subscribed()).toBe(true);
        expect(double.hearingSkips()).toBe(true);
        unsubscribe();
        expect(double.subscribed()).toBe(false);
        expect(double.hearingSkips()).toBe(false);
    });

    it('hands on a round transition the server published to the room', async () => {
        const double = createFacadeDouble();
        const transitions: RelicRoundTransitionEvent[] = [];
        subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: (event) => transitions.push(event),
            onResyncRequired: () => undefined
        });

        await double.deliver(ROUND_STARTED, toRoomMessage(ROUND_STARTED, 'room-1'));

        expect(transitions).toEqual([ROUND_STARTED]);
    });

    it('drops a transition of another room, one whose game is not the room\'s, and a payload that is not a transition', async () => {
        const double = createFacadeDouble();
        const transitions: RelicRoundTransitionEvent[] = [];
        subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: (event) => transitions.push(event),
            onResyncRequired: () => undefined
        });
        const otherGame = { ...ROUND_STARTED, gameId: 'room-2' };
        const malformed: RelicRoundTransitionEvent = JSON.parse(JSON.stringify({ ...ROUND_STARTED, transition: 'round-paused' }));

        await double.deliver(ROUND_STARTED, toRoomMessage(ROUND_STARTED, 'room-2'));
        await double.deliver(otherGame, toRoomMessage(otherGame, 'room-1'));
        await double.deliver(malformed, toRoomMessage(malformed, 'room-1'));

        expect(transitions).toEqual([]);
    });
});

describe('a skipped Relic round transition', () => {
    it('reads the game again once for each skip of a round track of any incarnation of the room\'s game', () => {
        const double = createFacadeDouble();
        let resyncs = 0;
        subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: () => undefined,
            onResyncRequired: () => {
                resyncs += 1;
            }
        });

        double.skip(toOrderingSkip('room-1:900'));
        expect(resyncs).toBe(1);
        double.skip(toOrderingSkip('room-1:1000'));
        expect(resyncs).toBe(2);
    });

    it('reads nothing for a skip of another room\'s or another key\'s track', () => {
        const double = createFacadeDouble();
        let resyncs = 0;
        subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: () => undefined,
            onResyncRequired: () => {
                resyncs += 1;
            }
        });

        double.skip(toOrderingSkip('room-2:1000'));
        double.skip(toOrderingSkip('room-10:1000'));
        double.skip(toOrderingSkip('room-1:hunter'));
        expect(resyncs).toBe(0);
    });

    it('stops hearing skips once unsubscribed', () => {
        const double = createFacadeDouble();
        let resyncs = 0;
        const unsubscribe = subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: () => undefined,
            onResyncRequired: () => {
                resyncs += 1;
            }
        });

        unsubscribe();
        double.skip(toOrderingSkip('room-1:1000'));

        expect(resyncs).toBe(0);
        expect(double.hearingSkips()).toBe(false);
    });
});

describe('the Relic round-transition payload', () => {
    it('drops a transition that names no game incarnation', async () => {
        const double = createFacadeDouble();
        const transitions: RelicRoundTransitionEvent[] = [];
        subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: (event) => transitions.push(event),
            onResyncRequired: () => undefined
        });
        const { createdAtEpochMs: _createdAtEpochMs, ...withoutIncarnation } = ROUND_STARTED;
        const unnamed: RelicRoundTransitionEvent = JSON.parse(JSON.stringify(withoutIncarnation));

        await double.deliver(unnamed, toRoomMessage(unnamed, 'room-1'));

        expect(transitions).toEqual([]);
    });
});

function createFacadeDouble() {
    const roomDefinitions: RallarRoomMessageChannelDefinition[] = [];
    const listeners: RallarTypedPayloadListener<RelicRoundTransitionEvent>[] = [];
    const skipListeners = new Set<(skip: ALInboundOrderingSkip) => void>();
    function room<T>(definition: RallarRoomMessageChannelDefinition): RallarTypedMessageChannel<T> {
        roomDefinitions.push(definition);
        const onWs = (listener: RallarTypedPayloadListener<T>) => {
            listeners.push(listener as RallarTypedPayloadListener<RelicRoundTransitionEvent>);
            return () => {
                listeners.splice(0);
            };
        };
        return { send: unusedByTheChannel, sendRtc: unusedByTheChannel, sendWs: unusedByTheChannel, onRtc: unusedByTheChannel, onWs };
    }
    const onOrderingTrackBreak = (listener: (skip: ALInboundOrderingSkip) => void) => {
        skipListeners.add(listener);
        return () => {
            skipListeners.delete(listener);
        };
    };
    const facade: RelicRoundTransitionFacade = { messages: { room, onOrderingTrackBreak } };
    const skip = (notice: ALInboundOrderingSkip) => {
        for (const listener of skipListeners) {
            listener(notice);
        }
    };
    const deliver = async (payload: RelicRoundTransitionEvent, message: RallarMessage<RelicRoundTransitionEvent>) => {
        for (const listener of listeners) {
            await listener(payload, message);
        }
    };
    return {
        facade,
        roomDefinitions,
        deliver,
        skip,
        subscribed: () => listeners.length > 0,
        hearingSkips: () => skipListeners.size > 0
    };
}

function toRoomMessage(event: RelicRoundTransitionEvent, roomId: string): RallarMessage<RelicRoundTransitionEvent> {
    const raw = newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'default-qbox-server',
            route: newALRoute(RELIC_TOPICS.event, roomId, `${event.gameId}:${event.round}`),
            scope: 'room',
            typeId: RELIC_TYPES.event,
            resource: event,
            options: { groupRef: { ...ROOM_REF, groupId: roomId } }
        }
    );
    return {
        transport: 'ws',
        typeId: RELIC_TYPES.event,
        topicId: RELIC_TOPICS.event,
        contextId: roomId,
        resourceId: raw.route.resourceId,
        roomId,
        senderId: 'default-qbox-server',
        payload: event,
        raw,
        receivedAtEpochMs: 0,
        reply: unusedByTheChannel
    };
}

function toResyncCursor(orderingKey: string): ALInboundResyncCursor {
    return {
        orderingKey,
        senderId: 'default-qbox-server',
        epoch: 2,
        lastContiguousSeq: 0,
        expectedSeq: 1,
        observedSeq: 300,
        carrier: 'ws'
    };
}

function toOrderingSkip(orderingKey: string): ALInboundOrderingSkip {
    return {
        orderingKey,
        senderId: 'default-qbox-server',
        epoch: 2,
        fromSeq: 1,
        throughSeq: 1,
        reason: 'gave-up',
        carrier: 'ws'
    };
}

function unusedByTheChannel(): never {
    throw new Error('The round-transition channel only receives over WS.');
}
