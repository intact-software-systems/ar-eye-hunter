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
    /** The room's round transitions skipped one or can no longer be ordered; the game is read again instead. */
    readonly onTrackBreak: () => void;
}

/**
 * The room's round transitions arrive in the order the server sequenced them on the game's track for
 * each round. A message of another room, or another game, is not the room's to cue; a skip or a
 * resynchronization on any of the game's tracks reads the game again.
 */
export function subscribeRelicRoundTransitions(
    facade: Pick<RallarFacade, 'messages'>,
    roomId: string,
    subscription: RelicRoundTransitionSubscription
): RallarUnsubscribe {
    const roomRef = toRelicRoomGroupRef(roomId);
    const channel = facade.messages.room<RelicRoundTransitionEvent>({
        topicId: RELIC_TOPICS.event,
        typeId: RELIC_TYPES.event,
        roomRef,
        purpose: 'notification',
        access: 'members'
    });
    const stopBreaks = facade.messages.onOrderingTrackBreak((trackBreak) => {
        if (isRelicRoundTrackOfGame(trackBreak.orderingKey, roomId)) {
            subscription.onTrackBreak();
        }
    });
    const stopTransitions = channel.onWs((payload, message) => {
        if (isRelicRoundTransitionEvent(payload) && payload.gameId === roomId && isRoomMessage(message, roomRef)) {
            subscription.onTransition(payload);
        }
    });
    return () => {
        stopBreaks();
        stopTransitions();
    };
}

function isRoomMessage(message: RallarMessage<RelicRoundTransitionEvent>, roomRef: GroupRef): boolean {
    const target = readALTargetGroupRef(message.raw);
    return message.raw.targets?.mode === 'broadcast' && target !== undefined && isSameGroupRef(target, roomRef);
}
