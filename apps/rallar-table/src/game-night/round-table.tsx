import { useState } from 'react';

import { BattleshipBoard, PublicWaters } from '../battleship/battleship-board.tsx';
import { battleship } from '../battleship/battleship.ts';
import { CheckersBoard } from '../checkers/checkers-board.tsx';
import { colours } from '../checkers/checkers-game.tsx';
import { History } from '../game-table.tsx';
import { nightGames, type RoundView } from './round.ts';
import { useRound, type RoundConnection } from './use-round.ts';

interface RoundTableProps extends RoundConnection {
    onBack(): void;
}

function sides(game: RoundView['game']) {
    return game === 'battleship' ? battleship.colours(2) : colours;
}

function turnLabel({ game, seat, match, paused, interrupted }: RoundView) {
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
            return sides(game)[winner] + ' won';
        }
        return seat === winner ? 'You won' : 'You lost';
    }
    if (paused) {
        return 'Waiting for reconnect…';
    }
    if (seat === null) {
        return sides(game)[match.position.side] + ' to move';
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

const connectionLabels = {
    offline: 'Connection lost',
    gone: 'Round unavailable. Reopen the lobby to check your table.',
    denied: 'Could not verify access.',
    joining: 'Connecting…',
    pending: 'Sending…'
};

function RoundStatus({ round, mode }: RoundStatusProps) {
    const { view, status, retry } = round;
    const seat = view?.seat;
    const label = status === 'online' ? view && turnLabel(view) : connectionLabels[status];
    return (
        <>
            <div className="round-status" role="status">
                <span>
                    {mode === 'play'
                        ? (view && seat != null ? 'You · ' + sides(view.game)[seat] : 'Player')
                        : 'Watching'}
                </span>
                <strong>{label}</strong>
            </div>
            {status === 'gone' && <button onClick={() => location.reload()}>Reopen lobby</button>}
            {(status === 'offline' || status === 'denied') && (
                <button onClick={retry}>{mode === 'summary' ? 'Reconnect table status' : 'Reconnect'}</button>
            )}
        </>
    );
}

export function RoundTable(props: RoundTableProps) {
    const round = useRound(props);
    const { view, status, send } = round;
    const [confirm, setConfirm] = useState(false);
    const match = view?.match;
    const ended = !!(match?.result || view?.interrupted);
    return (
        <section aria-label={nightGames[props.game] + ' round'} data-game={props.game} className="night-round">
            <RoundStatus round={round} mode={props.watch ? 'watch' : 'play'} />
            {match && (
                <>
                    <div className="play">
                        <PlayingSurface round={round} ended={ended} />
                    </div>
                    <History match={match} />
                </>
            )}
            {ended && !props.watch && <p>Once the host releases the table, choose Play next to queue again.</p>}
            {(props.watch || ended) && <button onClick={props.onBack}>Back to lobby</button>}
            {!props.watch && match && !ended && (confirm
                ? (
                    <>
                        <p>Leave this round without a winner?</p>
                        <button disabled={status !== 'online'} onClick={() => send()}>Confirm leave</button>
                        <button onClick={() => setConfirm(false)}>Cancel</button>
                    </>
                )
                : <button onClick={() => setConfirm(true)}>Leave round</button>)}
            {ended && props.watch && <p>The host can now release the table for the next pair.</p>}
        </section>
    );
}

function PlayingSurface({ round, ended }: { readonly round: ReturnType<typeof useRound>; readonly ended: boolean; }) {
    const { view, status, send } = round;
    if (!view?.match) {
        return null;
    }
    const { seat, paused, match } = view;
    const disabled = status !== 'online' || paused || ended || seat !== match.position.side;
    if (view.game === 'checkers') {
        return (
            <CheckersBoard
                position={view.match.position}
                seat={seat ?? 0}
                disabled={disabled}
                ended={ended}
                onTurn={send}
            />
        );
    }
    const { position } = view.match;
    if (seat === null || !('fleet' in position)) {
        return <PublicWaters position={position} ended={ended} />;
    }
    return <BattleshipBoard position={position} seat={seat} disabled={disabled} ended={ended} onTurn={send} />;
}
