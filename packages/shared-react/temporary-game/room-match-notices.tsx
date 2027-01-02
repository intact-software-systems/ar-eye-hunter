import type { ReactNode } from 'react';

import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import type { RoomMatch } from './use-room-match.ts';

/** What a game calls the things that every match has. */
export interface RoomMatchWords {
    /** While another player is away and the match goes on. */
    readonly away: string;
    /** What becomes of the result after the last move. */
    readonly endings: Partial<Record<RoomMatchView.Status, string>>;
}

const tooLong = ', because this game has reached its longest length';

const refusals: Partial<Record<NonNullable<RoomMatchView['refusal']>, string>> = {
    'number-conflict': ', because another move came first',
    'move-limit': tooLong,
    'list-too-large': tooLong
};

interface RoomMatchNoticesProps extends Pick<RoomMatch, 'view' | 'reconnect' | 'seatEnd'> {
    readonly words: RoomMatchWords;
}

/** What the page of a match waits for, and the way back once the page does not return by itself. */
export function RoomMatchNotices(props: RoomMatchNoticesProps) {
    const { view: { isConnected, isFull, ownMove, refusal }, words } = props;
    return (
        <RoomMatchStatus {...props}>
            {isConnected && !isFull && <p role="status">{words.away}</p>}
            {ownMove === 'sending' && <p role="status">Sending your move…</p>}
            {ownMove === 'unanswered' && <p role="status">Your move has not arrived yet. Trying again…</p>}
            {refusal && <p role="alert">{`Your move did not count${refusals[refusal] ?? ''}.`}</p>}
        </RoomMatchStatus>
    );
}

interface RoomMatchStatusProps extends RoomMatchNoticesProps {
    readonly children?: ReactNode;
}

/** Connection and result feedback, also for lists on which the player does not move directly. */
export function RoomMatchStatus({ view, reconnect, seatEnd, words, children }: RoomMatchStatusProps) {
    const { status, isConnected, hasRead, error } = view;
    const ending = words.endings[status];
    if (seatEnd) {
        return <p role="alert">{seatEnd}</p>;
    }
    return (
        <>
            {ending && <p role="status">{ending}</p>}
            {!isConnected && (error || !reconnect) && (
                <p role="status">{error ?? (hasRead ? 'Connection lost. Trying again…' : 'Connecting…')}</p>
            )}
            {reconnect && (
                <p role="alert">
                    This page is not connected. <button onClick={reconnect}>Play here</button>
                </p>
            )}
            {status === 'playing' && children}
        </>
    );
}
