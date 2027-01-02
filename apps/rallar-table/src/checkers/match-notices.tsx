import type { ReactNode } from 'react';

import type { PlayedRoomMatch } from '@shared-react/room-match/use-room-match.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

interface MatchNoticesProps extends Pick<PlayedRoomMatch, 'view' | 'reconnect'> {
    /** Why the page is not connected, in words for the player; null where only the lost connection is worth saying. */
    readonly error: string | null;
    /** Said of a move after the list reached its longest length. */
    readonly tooLong: string;
    /** Shown while the other player is away. */
    readonly away: ReactNode;
}

/** What the page waits for, and why a move did not count. */
export function MatchNotices({ view, reconnect, error, tooLong, away }: MatchNoticesProps) {
    const { status, isConnected, isFull, ownMove, refusal } = view;
    const isPlaying = status === 'playing';
    return (
        <>
            {!isConnected && (error || !reconnect) && <p role="status">{error ?? 'Connection lost. Trying again…'}</p>}
            {reconnect && (
                <p role="alert">
                    This page is not connected. <button onClick={reconnect}>Play here</button>
                </p>
            )}
            {isPlaying && isConnected && !isFull && <p role="status">{away}</p>}
            {isPlaying && ownMove === 'sending' && <p role="status">Sending your move…</p>}
            {isPlaying && ownMove === 'unanswered' && <p role="status">Your move has not arrived yet. Trying again…</p>}
            {isPlaying && refusal && <p role="alert">{toRefusal(refusal, tooLong)}</p>}
        </>
    );
}

function toRefusal(refusal: NonNullable<RoomMatchView['refusal']>, tooLong: string): string {
    switch (refusal) {
        case 'number-conflict':
            return 'Your move did not count, because another move came first.';
        case 'move-limit':
        case 'list-too-large':
            return 'Your move did not count, because ' + tooLong;
        default:
            return 'Your move did not count.';
    }
}
