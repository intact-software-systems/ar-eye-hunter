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

export function OtherTableStatus(props: Omit<RoundConnection, 'watch'>) {
    const round = useRound({ ...props, watch: true });
    return <RoundStatus round={round} mode="summary" />;
}

interface RoundStatusProps {
    readonly round: ReturnType<typeof useRound>;
    readonly mode: 'summary' | 'watch' | 'play';
}

function RoundStatus({ round, mode }: RoundStatusProps) {
    const { view, status, retry } = round;
    const seat = view?.seat;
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
        <>
            <div className="round-status" role="status">
                <span>{mode === 'play' ? (seat != null ? 'You · ' + colours[seat] : 'Player') : 'Watching'}</span>
                <strong>{label}</strong>
            </div>
            {(status === 'offline' || status === 'gone' || status === 'storage') && (
                <button onClick={retry}>{mode === 'summary' ? 'Reconnect table status' : 'Reconnect'}</button>
            )}
        </>
    );
}

export function CheckersTable(props: CheckersTableProps) {
    const round = useRound(props);
    const { view, status, send } = round;
    const [confirm, setConfirm] = useState(false);
    const match = view?.match;
    const seat = view?.seat;
    const ended = !!(match?.result || view?.interrupted);
    return (
        <section aria-label="Checkers round" className="night-round">
            <RoundStatus round={round} mode={props.watch ? 'watch' : 'play'} />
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
