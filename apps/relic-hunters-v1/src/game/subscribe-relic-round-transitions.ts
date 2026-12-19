import {
    isRelicRoundTrackOfGame,
    isRelicRoundTransitionEvent,
    RELIC_TOPICS,
    RELIC_TYPES,
    toRelicRoomGroupRef,
    type RelicRoundTransitionEvent
} from '@relic-hunters/mod.ts';
import type { RallarFacade, RallarMessage, RallarUnsubscribe } from '@shared-web/browser/rallar.ts';
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

export interface RelicRoundTransitionSubscription {
    readonly onTransition: (event: RelicRoundTransitionEvent) => void;
    /**
     * The receiver can no longer order the room's round transitions, or skipped one: the game is read again instead.
     */
    readonly onResyncRequired: () => void;
}

export interface RelicRoundTransitionMessages {
    readonly messages: Pick<RallarFacade['messages'], 'room' | 'onOrderingTrackBreak'>;
}

/**
 * The room's round transitions arrive in the order the server sequenced them on the game's track for
 * each round. A message of another room, or another game, is not the room's to cue. A skip names no room, only the
 * track, and the game's id is the room's, so a skip of the game's track is the room's.
 */
export function subscribeRelicRoundTransitions(
    facade: RelicRoundTransitionMessages,
    roomId: string,
    subscription: RelicRoundTransitionSubscription
): RallarUnsubscribe {
    const roomRef = toRelicRoomGroupRef(roomId);
    const channel = facade.messages.room<RelicRoundTransitionEvent>({
        topicId: RELIC_TOPICS.event,
        typeId: RELIC_TYPES.event,
        roomRef,
        purpose: 'notification',
        access: 'members',
        recovery: {
            onResyncRequired: (cursor) => {
                if (isRelicRoundTrackOfGame(cursor.orderingKey, roomId)) {
                    subscription.onResyncRequired();
                }
            }
        }
    });
    const stopTransitions = channel.onWs((payload, message) => {
        if (isRelicRoundTransitionEvent(payload) && payload.gameId === roomId && isRoomMessage(message, roomRef)) {
            subscription.onTransition(payload);
        }
    });
    const stopSkips = facade.messages.onOrderingTrackBreak((skip) => {
        if (isRelicRoundTrackOfGame(skip.orderingKey, roomId)) {
            subscription.onResyncRequired();
        }
    });
    return () => {
        stopTransitions();
        stopSkips();
    };
}

function isRoomMessage(message: RallarMessage<RelicRoundTransitionEvent>, roomRef: GroupRef): boolean {
    const target = readALTargetGroupRef(message.raw);
    return message.raw.targets?.mode === 'broadcast' && target !== undefined && isSameGroupRef(target, roomRef);
}
