import { useContext } from 'react';

import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import { GameMessagesContext } from '../temporary-game/game-messages.ts';
import type { RoomMatch } from './use-room-match.ts';

/** What a game calls the things that every match has. */
export interface RoomMatchWords {
    readonly game: string;
    /** While a seat of the room has no present player and the match goes on. Null in a game that plays with fewer. */
    readonly away: string | null;
    /** What becomes of the result after the last move. */
    readonly endings: Partial<Record<RoomMatchView.Status, string>>;
}

const refusals: Partial<Record<NonNullable<RoomMatchView['refusal']>, 'moveOvertaken' | 'gameTooLong'>> = {
    'number-conflict': 'moveOvertaken',
    'move-limit': 'gameTooLong',
    'list-too-large': 'gameTooLong'
};

interface RoomMatchNoticesProps extends Pick<RoomMatch, 'view' | 'reconnect' | 'seatEnd'> {
    readonly words: RoomMatchWords;
}

/** What the page of a match waits for, and the way back once the page does not return by itself. */
export function RoomMatchNotices(
    { view, reconnect, seatEnd, words }: RoomMatchNoticesProps
) {
    const text = useContext(GameMessagesContext);
    const { status, isConnected, hasRead, error, isFull, ownMove, refusal } = view;
    const isPlaying = status === 'playing';
    const ending = words.endings[status];
    if (seatEnd) {
        return <p role="alert">{seatEnd}</p>;
    }
    return (
        <>
            {status === 'rules-differ' && <p role="status">{text.otherVersion(words.game)}</p>}
            {ending && <p role="status">{ending}</p>}
            {!isConnected && (error || !reconnect) && (
                <p role="status">
                    {error ? text.listError(error) : hasRead ? text.reconnecting : text.connecting}
                </p>
            )}
            {reconnect && (
                <p role="alert">
                    {text.notConnected} <button onClick={reconnect}>{text.playHere}</button>
                </p>
            )}
            {isPlaying && isConnected && !isFull && words.away && <p role="status">{words.away}</p>}
            {isPlaying && ownMove === 'sending' && <p role="status">{text.sendingMove}</p>}
            {isPlaying && ownMove === 'unanswered' && <p role="status">{text.moveUnanswered}</p>}
            {isPlaying && refusal && <p role="alert">{text[refusals[refusal] ?? 'moveRefused']}</p>}
        </>
    );
}
