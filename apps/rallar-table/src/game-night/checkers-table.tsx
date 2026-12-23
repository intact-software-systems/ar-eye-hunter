import { useState } from 'react';

import { CheckersBoard } from '../checkers/checkers-board.tsx';
import { colours } from '../checkers/checkers-game.tsx';
import { History } from '../game-table.tsx';
import type { RoundView } from './round.ts';
import { useRound, type RoundConnection } from './use-round.ts';

interface CheckersTableProps extends RoundConnection {
    onBack(): void;
}

function turnLabel({ seat, match, paused, interrupted }: RoundView) {
    if (interrupted) {
        return 'Round interrupted · no winner';
    }
    if (!match) {
        return 'Waiting for opponent';
    }
    if (match.result) {
        const winner = match.result.winner;
        if (winner === 'draw') {
            return 'Draw';
        }
        if (seat === null) {
            return colours[winner] + ' won';
        }
        return seat === winner ? 'You won' : 'You lost';
    }
    if (paused) {
        return 'Waiting for reconnect…';
    }
    if (seat === null) {
        return colours[match.position.side] + ' to move';
    }
    return seat === match.position.side ? 'Your turn' : 'Opponent’s turn';
}

export function CheckersTable(props: CheckersTableProps) {
    const { view, status, send, retry } = useRound(props);
    const [confirm, setConfirm] = useState(false);
    const match = view?.match;
    const seat = view?.seat;
    const ended = !!(match?.result || view?.interrupted);
    const label = status === 'storage'
        ? 'Allow browser storage or free space to reconnect.'
        : status === 'offline'
        ? 'Connection lost'
        : status === 'gone'
        ? 'Round unavailable. Check the lobby.'
        : status === 'joining'
        ? 'Connecting…'
        : status === 'pending'
        ? 'Sending…'
        : view && turnLabel(view);
    return (
        <section aria-label="Checkers round" className="night-round">
            <div className="round-status" role="status">
                <span>{props.watch ? 'Watching' : seat != null ? 'You · ' + colours[seat] : 'Player'}</span>
                <strong>{label}</strong>
            </div>
            {(status === 'offline' || status === 'gone' || status === 'storage') && (
                <button onClick={retry}>Reconnect</button>
            )}
            {match && (
                <>
                    <div className="play">
                        <CheckersBoard
                            position={match.position}
                            seat={seat ?? 0}
                            disabled={status !== 'online' || view?.paused || ended || seat !== match.position.side ||
                                props.watch}
                            ended={ended}
                            onTurn={send}
                        />
                    </div>
                    <History match={match} />
                </>
            )}
            {props.watch && <button onClick={props.onBack}>Back to lobby</button>}
            {!props.watch && match && !ended && (confirm
                ? (
                    <>
                        <p>Leave this round without a winner?</p>
                        <button disabled={status !== 'online'} onClick={() => send()}>Confirm leave</button>
                        <button onClick={() => setConfirm(false)}>Cancel</button>
                    </>
                )
                : <button onClick={() => setConfirm(true)}>Leave round</button>)}
            {ended && <p>The host can now release the table for the next pair.</p>}
        </section>
    );
}
