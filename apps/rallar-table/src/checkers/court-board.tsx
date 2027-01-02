import { useMemo, useState } from 'react';

import { RoomMatchNotices } from '@shared-react/temporary-game/room-match-notices.tsx';
import type { RoomMatch } from '@shared-react/temporary-game/use-room-match.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';

import { courtWords } from '../game-night/destination/court-words.ts';
import { toResultLabel, type Match, type Seat } from '../table-match.ts';
import { CheckersBoard } from './checkers-board.tsx';
import { CheckersHelp } from './checkers-game.tsx';
import { colours, type Position } from './checkers.ts';
import { replayCheckersCourt, type CheckersCourtMove } from './replay-checkers-court.ts';

/** The board with what this player may do and what the page waits for. */
export function CourtBoard(
    { view, play, reconnect, seatEnd }: Pick<RoomMatch, 'view' | 'play' | 'reconnect' | 'seatEnd'>
) {
    const [confirm, setConfirm] = useState(false);
    const match = useMemo(() => replayCheckersCourt(view.moves), [view.moves]);
    const { position, result } = match;
    const seat = view.seat === null ? null : view.seat - 1 as Seat;
    const canPlay = view.status === 'playing' && view.isConnected && view.ownMove === null && seat !== null;
    return (
        <div className="table">
            <div className="play">
                <CheckersBoard
                    position={position}
                    seat={seat ?? 0}
                    orientation={seat ?? 0}
                    disabled={!canPlay || confirm || seat !== position.side}
                    ended={!!result}
                    onTurn={(path) => play({ path } satisfies CheckersCourtMove)}
                />
            </div>
            <aside>
                <div className="table-head">
                    <h1>Checkers</h1>
                </div>
                {(result || !seatEnd) && <p role="status">{toTurnLabel(view, match, seat)}</p>}
                <RoomMatchNotices view={view} reconnect={reconnect} seatEnd={seatEnd} words={courtWords} />
                {seat !== null && <p>You play {colours[seat]}</p>}
                <CheckersHelp />
                {result
                    ? <p>{result.reason}</p>
                    : (
                        <Resignation
                            disabled={!canPlay}
                            confirm={confirm}
                            setConfirm={setConfirm}
                            resign={() => play({ resign: true } satisfies CheckersCourtMove)}
                        />
                    )}
            </aside>
        </div>
    );
}

interface ResignationProps {
    readonly disabled: boolean;
    readonly confirm: boolean;
    setConfirm(confirm: boolean): void;
    resign(): void;
}

function Resignation({ disabled, confirm, setConfirm, resign }: ResignationProps) {
    if (!confirm) {
        return <button disabled={disabled} onClick={() => setConfirm(true)}>Resign</button>;
    }
    return (
        <>
            <button
                disabled={disabled}
                onClick={() => {
                    setConfirm(false);
                    resign();
                }}
            >
                Confirm resignation
            </button>
            <button onClick={() => setConfirm(false)}>Cancel</button>
        </>
    );
}

function toTurnLabel({ status }: RoomMatchView, { position, result }: Match<Position>, seat: Seat | null): string {
    if (result) {
        return toResultLabel(result, seat);
    }
    switch (status) {
        case 'waiting-for-players':
            return 'Waiting for opponent';
        case 'opening':
            return 'Setting up the board…';
        case 'rules-differ':
            return 'This game started with another version of Checkers. Reload the page.';
        default:
            return seat === position.side ? 'Your turn' : 'Opponent’s turn';
    }
}
