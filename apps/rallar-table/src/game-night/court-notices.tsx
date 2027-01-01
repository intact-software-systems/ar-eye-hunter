import type { CourtMatch } from '@shared-react/temporary-game/use-court-match.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

const endings: Partial<Record<RoomMatchView.Status, string>> = {
    reporting: 'Saving the result…',
    'report-missing': 'Waiting for your opponent’s page to confirm the result.',
    agreed: 'Both players confirmed the result.',
    disputed: 'You and your opponent have different results, so this game gives no points.'
};
const tooLong = ', because this game has reached its longest length';

const refusals: Partial<Record<NonNullable<RoomMatchView['refusal']>, string>> = {
    'number-conflict': ', because another move came first',
    'move-limit': tooLong,
    'list-too-large': tooLong
};

interface CourtNoticesProps extends Pick<CourtMatch, 'view' | 'reconnect'> {
    readonly manualMoves: boolean;
}

export function CourtNotices({ view, reconnect, manualMoves }: CourtNoticesProps) {
    const { status, isConnected, error, isFull, ownMove, refusal } = view;
    const showMoves = manualMoves && status === 'playing';
    return (
        <>
            {endings[status] && <p role="status">{endings[status]}</p>}
            {!isConnected && (error || !reconnect) && <p role="status">{error ?? 'Connection lost. Trying again…'}</p>}
            {reconnect && (
                <p role="alert">
                    This page is not connected. <button onClick={reconnect}>Play here</button>
                </p>
            )}
            {showMoves && isConnected && !isFull && (
                <p role="status">Your opponent is away. The game waits for them, and your own move still counts.</p>
            )}
            {showMoves && ownMove === 'sending' && <p role="status">Sending your move…</p>}
            {showMoves && ownMove === 'unanswered' && <p role="status">Your move has not arrived yet. Trying again…</p>}
            {showMoves && refusal && <p role="alert">{`Your move did not count${refusals[refusal] ?? ''}.`}</p>}
        </>
    );
}
