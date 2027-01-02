import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import type { RoomMatch } from './use-room-match.ts';

/** What a game calls the things that every match has. */
export interface RoomMatchWords {
    readonly game: string;
    /** While another player is away and the match goes on. */
    readonly away: string;
    /** Why a move does not count after the list reached its longest length. */
    readonly tooLong: string;
    /** What becomes of the result after the last move. */
    readonly endings: Partial<Record<RoomMatchView.Status, string>>;
}

interface RoomMatchNoticesProps extends Pick<RoomMatch, 'view' | 'reconnect' | 'seatEnd'> {
    readonly words: RoomMatchWords;
}

/** What the page of a match waits for, and the way back once the page does not return by itself. */
export function RoomMatchNotices(
    { view, reconnect, seatEnd, words }: RoomMatchNoticesProps
) {
    const { status, isConnected, hasRead, error, isFull, ownMove, refusal } = view;
    const isPlaying = status === 'playing';
    const ending = words.endings[status];
    if (seatEnd) {
        return <p role="alert">{seatEnd}</p>;
    }
    return (
        <>
            {status === 'rules-differ' && (
                <p role="status">
                    {`This match started with another version of ${words.game}. Reloading the page may help.`}
                </p>
            )}
            {ending && <p role="status">{ending}</p>}
            {!isConnected && (error || !reconnect) && (
                <p role="status">{error ?? (hasRead ? 'Connection lost. Trying again…' : 'Connecting…')}</p>
            )}
            {reconnect && (
                <p role="alert">
                    This page is not connected. <button onClick={reconnect}>Play here</button>
                </p>
            )}
            {isPlaying && isConnected && !isFull && <p role="status">{words.away}</p>}
            {isPlaying && ownMove === 'sending' && <p role="status">Sending your move…</p>}
            {isPlaying && ownMove === 'unanswered' && <p role="status">Your move has not arrived yet. Trying again…</p>}
            {isPlaying && refusal && <p role="alert">{toRefusal(refusal, words)}</p>}
        </>
    );
}

function toRefusal(refusal: NonNullable<RoomMatchView['refusal']>, { tooLong }: RoomMatchWords): string {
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
