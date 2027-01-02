import { useEffect, useState } from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { StartedRoomMatch } from '@shared-web/browser/rooms/move-list/match/room-match-state.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

import { highestBeaconCount } from './replay-beacon-race.ts';

/** A racer's words of a heat so far. Each message has the whole count, so a lost one does no harm. */
interface BeaconProgress {
    readonly listId: string;
    readonly heat: number;
    readonly count: number;
}

interface BeaconProgressInput {
    readonly roomRef: GroupRef;
    readonly list: StartedRoomMatch;
    readonly heat: number;
    /** This page's own count, or null while it has nothing to tell. */
    readonly ownCount: number | null;
}

const progressIntervalMs = 1_000;
/** Longer than the interval, so that the newest count does not expire while it waits for its turn. */
const progressLifetimeMs = 3_000;

/**
 * What the other racers' pages say about this heat, by seat. It is for show only and never part of a score. Mount it
 * anew for each heat.
 */
export function useBeaconProgress(
    { roomRef, list, heat, ownCount }: BeaconProgressInput
): ReadonlyMap<number, number> {
    const [counts, setCounts] = useState<ReadonlyMap<number, number>>(new Map());
    useEffect(() =>
        openProgressChannel(roomRef).onRtc((value, { senderId }) => {
            const seat = findSeat(roomRef, list, senderId);
            if (seat !== undefined && isBeaconProgress(value) && value.listId === list.listId && value.heat === heat) {
                setCounts((current) => new Map(current).set(seat, Math.max(current.get(seat) ?? 0, value.count)));
            }
        }), [roomRef, list.listId, heat]);
    useEffect(() => {
        if (ownCount) {
            const progress = { listId: list.listId, heat, count: ownCount } satisfies BeaconProgress;
            // Without a direct connection nobody sees it. Over the server's socket each message would be written to its database.
            void openProgressChannel(roomRef).send(progress, {
                strategy: 'rtc',
                resourceId: 'progress',
                ttlMs: progressLifetimeMs
            }).catch(() => {});
        }
    }, [roomRef, list.listId, heat, ownCount]);
    return counts;
}

/** The channel sends the newest count once a second, whatever it is given. */
function openProgressChannel(roomRef: GroupRef) {
    return rallar.messages.room<ApiJsonValue>({
        roomRef,
        topicId: 'room.beacon-dash.progress',
        typeId: 'beacon-dash.progress.v1',
        purpose: 'live',
        access: 'members',
        publication: { cadenceMs: progressIntervalMs, retainNewest: 1, drain: { messages: 12, bytes: 65_536 } }
    });
}

/** Undefined for a watcher, a late arrival and everybody outside the room. */
function findSeat(roomRef: GroupRef, { seats }: StartedRoomMatch, sessionId: string): number | undefined {
    const sessions = rallar.rooms.session(roomRef).snapshot()?.activeSessions ?? [];
    const principalId = sessions.find((session) => session.sessionId === sessionId)?.principalId;
    return seats.find((seat) => seat.principalId === principalId)?.seat;
}

function isBeaconProgress(value: ApiJsonValue): value is ApiJsonValue & BeaconProgress {
    return isApiJsonObject(value) && hasExactKeys(value, ['listId', 'heat', 'count']) &&
        typeof value.listId === 'string' && typeof value.heat === 'number' && typeof value.count === 'number' &&
        Number.isSafeInteger(value.count) && value.count >= 0 && value.count <= highestBeaconCount;
}
