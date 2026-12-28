import { hasValidArenaRematch } from '@ar-eye-hunter/arena-rematch.ts';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { useCallback } from 'react';

import {
    GAME_PROTOCOL,
    type ArenaEvent,
    type ArenaMatchState,
    type ArenaSnapshot,
    type MatchStartedAccepted
} from '@ar-eye-hunter/arena-contracts.ts';
import { createInitialArenaState, toArenaSnapshot } from '@ar-eye-hunter/simulation.ts';
import { type GameRealtimeMessage } from '../../arena-contracts.ts';
import { resolveArenaActiveEvent } from '../state/resolve-arena-active-event.ts';
import type { ArenaStateAcceptance } from '../state/use-arena-state-acceptance.ts';
import {
    acceptArenaDirectorPeerMessage,
    acceptArenaRemoteShots,
    type ArenaDirectorPeerMessageInput
} from './arena-director-peer-message.ts';

interface ArenaDirectorMessageAcceptanceInput
    extends
        ArenaDirectorPeerMessageInput,
        Pick<ArenaStateAcceptance, 'acceptEyeAttack' | 'acceptPickup' | 'acceptPlayerHit'> {
    readonly holdsOwnArenaRef: RefObject<boolean>;
    readonly setError: Dispatch<SetStateAction<string | undefined>>;
    readonly setActiveEvent: Dispatch<SetStateAction<ArenaEvent | undefined>>;
    readonly setRemoteEvents: Dispatch<SetStateAction<readonly ArenaEvent[]>>;
}

export function useArenaDirectorMessageAcceptance(
    input: ArenaDirectorMessageAcceptanceInput
): (message: GameRealtimeMessage, isCurrent: () => boolean) => void {
    return useCallback(
        (message: GameRealtimeMessage, isCurrent: () => boolean) =>
            acceptArenaDirectorOutput(input, message, isCurrent),
        [input.acceptEyeAttack, input.acceptPickup, input.acceptPlayerHit, input.nowMs, input.nowMonotonicMs]
    );
}

function acceptArenaDirectorOutput(
    input: ArenaDirectorMessageAcceptanceInput,
    message: GameRealtimeMessage,
    isCurrent: () => boolean
): void {
    if (!isCurrent() || message.protocol !== GAME_PROTOCOL) {
        return;
    }

    if (message.kind === 'director-rematch-refused') {
        if (
            message.sessionId === input.sessionRef.current?.sessionId &&
            message.completedGameId === input.arenaSnapshotRef.current?.match?.matchId
        ) {
            input.setError((previous) => isCurrent() ? message.message : previous);
        }
        return;
    }
    if (
        acceptArenaDirectorPeerMessage(input, message, isCurrent) ||
        acceptArenaDirectorMatchUpdate(input, message)
    ) {
        return;
    }

    if (message.kind === 'director-combat-tick') {
        acceptArenaRemoteShots(input, message.shots, isCurrent);
        message.hits.forEach((accepted) => input.acceptPlayerHit(accepted, isCurrent));
        // Each hit names the revision it was judged at, so the order between the two lists does not matter.
        message.eyeHits?.forEach((accepted) => input.acceptEyeAttack(accepted, isCurrent));
        return;
    }

    if (message.kind === 'director-pickup-accepted') {
        input.acceptPickup(message.accepted, isCurrent);
        return;
    }

    if (message.kind === 'arena-event') {
        input.setRemoteEvents((previous) =>
            isCurrent()
                ? [
                    ...previous.filter((event) => event.id !== message.event.id).slice(-12),
                    message.event
                ]
                : previous
        );
        const nowEpochMs = input.nowMs();
        input.setActiveEvent((previous) =>
            isCurrent() ? resolveArenaActiveEvent(previous, message.event, nowEpochMs) : previous
        );
        return;
    }
}

function acceptArenaDirectorMatchUpdate(
    input: ArenaDirectorMessageAcceptanceInput,
    message: GameRealtimeMessage
): boolean {
    if (
        (message.kind === 'director-match-started' || message.kind === 'director-match-ended') &&
        !hasValidArenaRematch(message.accepted.match)
    ) {
        return true;
    }
    const previous = input.arenaSnapshotRef.current;
    if (message.kind === 'director-match-started') {
        const arena = previous ?? openArenaForMatch(input, message.accepted);
        if (!arena || message.accepted.revision < arena.revision) {
            return true;
        }
        if (!previous) {
            input.holdsOwnArenaRef.current = true;
        }
        input.setArenaSnapshot({
            ...arena,
            revision: message.accepted.revision,
            match: message.accepted.match,
            activeEvent: {
                id: `match-started:${message.accepted.match.matchId}`,
                kind: 'match-started',
                startsAtEpochMs: message.accepted.acceptedAtEpochMs,
                expiresAtEpochMs: message.accepted.acceptedAtEpochMs + 4_000,
                revision: message.accepted.revision,
                source: 'director',
                headline: 'Arena match started'
            }
        });
        return true;
    }

    if (message.kind === 'director-match-ended') {
        if (
            !previous || message.accepted.revision < previous.revision ||
            hasEndedMatch(previous, message.accepted.match)
        ) {
            return true;
        }
        input.setArenaSnapshot({
            ...previous,
            revision: message.accepted.revision,
            match: message.accepted.match
        });
        return true;
    }

    return false;
}

/**
 * The arena of a page that has none when a match starts. A player without a direct connection is sent no snapshot, but
 * the start reaches it over the WebSocket (D1430). Undefined once that match is over: the start came too late.
 */
function openArenaForMatch(
    input: ArenaDirectorMessageAcceptanceInput,
    { match }: MatchStartedAccepted
): ArenaSnapshot | undefined {
    const roomId = input.roomIdRef.current;
    const nowEpochMs = input.nowMs();
    return roomId === undefined || match.endsAtEpochMs <= nowEpochMs
        ? undefined
        : toArenaSnapshot(createInitialArenaState(undefined, nowEpochMs), roomId, nowEpochMs);
}

function hasEndedMatch(snapshot: ArenaSnapshot, match: ArenaMatchState): boolean {
    return snapshot.match?.matchId === match.matchId && snapshot.match.status === 'complete';
}
