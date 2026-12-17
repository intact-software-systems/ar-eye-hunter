import {
    RELIC_PROTOCOL_VERSION,
    RELIC_TOPICS,
    RELIC_TYPES,
    type RelicRoundTransitionEvent
} from '@relic-hunters/mod.ts';
import type {
    ALInboundOrderingTrackBreak,
    RallarMessage,
    RallarOrderingTrackBreakListener,
    RallarRoomMessageChannelDefinition,
    RallarTypedMessageChannel,
    RallarTypedPayloadListener
} from '@shared-web/browser/rallar.ts';
import { newALBroadcastMessage, newALRoute } from '@shared/al-contracts/al-contract.ts';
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
    it('subscribes the room\'s notification channel, and reads the game again when its track skips or resynchronizes', () => {
        const double = createFacadeDouble();
        let reads = 0;

        const unsubscribe = subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: () => undefined,
            onTrackBreak: () => {
                reads += 1;
            }
        });

        expect(double.roomDefinitions).toEqual([{
            topicId: RELIC_TOPICS.event,
            typeId: RELIC_TYPES.event,
            roomRef: ROOM_REF,
            purpose: 'notification',
            access: 'members'
        }]);
        double.reportBreak(toSkip('room-2:1000'));
        double.reportBreak(toResync('room-10:1000'));
        expect(reads).toBe(0);
        double.reportBreak(toSkip('room-1:900'));
        expect(reads).toBe(1);
        double.reportBreak(toResync('room-1:1000'));
        expect(reads).toBe(2);
        expect(double.subscribed()).toBe(true);
        unsubscribe();
        expect(double.subscribed()).toBe(false);
        double.reportBreak(toSkip('room-1:1000'));
        expect(reads).toBe(2);
    });

    it('hands on a round transition the server published to the room', async () => {
        const double = createFacadeDouble();
        const transitions: RelicRoundTransitionEvent[] = [];
        subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: (event) => transitions.push(event),
            onTrackBreak: () => undefined
        });

        await double.deliver(ROUND_STARTED, toRoomMessage(ROUND_STARTED, 'room-1'));

        expect(transitions).toEqual([ROUND_STARTED]);
    });

    it('drops a transition of another room, one whose game is not the room\'s, and a payload that is not a transition', async () => {
        const double = createFacadeDouble();
        const transitions: RelicRoundTransitionEvent[] = [];
        subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: (event) => transitions.push(event),
            onTrackBreak: () => undefined
        });
        const otherGame = { ...ROUND_STARTED, gameId: 'room-2' };
        const malformed: RelicRoundTransitionEvent = JSON.parse(JSON.stringify({ ...ROUND_STARTED, transition: 'round-paused' }));

        await double.deliver(ROUND_STARTED, toRoomMessage(ROUND_STARTED, 'room-2'));
        await double.deliver(otherGame, toRoomMessage(otherGame, 'room-1'));
        await double.deliver(malformed, toRoomMessage(malformed, 'room-1'));

        expect(transitions).toEqual([]);
    });
});

describe('the Relic round-transition payload', () => {
    it('drops a transition that names no game incarnation', async () => {
        const double = createFacadeDouble();
        const transitions: RelicRoundTransitionEvent[] = [];
        subscribeRelicRoundTransitions(double.facade, 'room-1', {
            onTransition: (event) => transitions.push(event),
            onTrackBreak: () => undefined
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
    const breakListeners = new Set<RallarOrderingTrackBreakListener>();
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
    const unusedLane = { send: unusedByTheChannel, onMessage: unusedByTheChannel };
    const onOrderingTrackBreak = (listener: RallarOrderingTrackBreakListener) => {
        breakListeners.add(listener);
        return () => {
            breakListeners.delete(listener);
        };
    };
    const facade: RelicRoundTransitionFacade = {
        messages: { rtc: unusedLane, ws: unusedLane, channel: unusedByTheChannel, room, onOrderingTrackBreak }
    };
    const reportBreak = (trackBreak: ALInboundOrderingTrackBreak) => {
        for (const listener of breakListeners) {
            listener(trackBreak);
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
        reportBreak,
        subscribed: () => listeners.length > 0 || breakListeners.size > 0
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

function toResync(orderingKey: string): ALInboundOrderingTrackBreak {
    return {
        kind: 'resync-required',
        orderingKey,
        senderId: 'default-qbox-server',
        epoch: 2,
        lastContiguousSeq: 0,
        expectedSeq: 1,
        observedSeq: 300,
        carrier: 'ws'
    };
}

function toSkip(orderingKey: string): ALInboundOrderingTrackBreak {
    return {
        kind: 'skipped',
        orderingKey,
        senderId: 'default-qbox-server',
        epoch: 2,
        fromSeq: 2,
        throughSeq: 2,
        reason: 'gave-up',
        carrier: 'rtc'
    };
}

function unusedByTheChannel(): never {
    throw new Error('The round-transition channel only receives over WS.');
}
