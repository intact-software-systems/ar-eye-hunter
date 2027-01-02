import { useMemo, useState } from 'react';

import { readSavedRoom, SeatedGame, useTemporaryGameNavigation } from '@shared-react/temporary-game/temporary-game.tsx';
import { useCourtMatch, type CourtMatch } from '@shared-react/temporary-game/use-court-match.ts';
import type { RoomMatchView } from '@shared-web/browser/rooms/move-list/match/compute-room-match-view.ts';
import {
    readTemporaryGameCourt,
    type TemporaryGameEntry,
    type TemporaryGameSeat
} from '@shared-web/game/temporary-game-seat.ts';

import { checkersRulesId } from '../../public-description.ts';
import { toResultLabel, type Match, type Seat } from '../table-match.ts';
import { scope } from '../table-participants.ts';
import { CheckersBoard } from './checkers-board.tsx';
import { CheckersHelp } from './checkers-game.tsx';
import { colours, type Position } from './checkers.ts';
import { computeCheckersRanks, replayCheckersCourt, type CheckersCourtMove } from './replay-checkers-court.ts';

const courtOptions = { rulesId: checkersRulesId, computeRanks: computeCheckersRanks };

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

export function CheckersCourt() {
    const { entry } = useTemporaryGameNavigation(readEntry);
    if (!entry) {
        return (
            <main className="page">
                <p role="alert">Open Checkers from your Game Night seat.</p>
                <a href="/">Back to Table</a>
            </main>
        );
    }
    return (
        <main className="page">
            <SeatedGame entry={entry} scope={scope}>
                {(seat) => <CourtTable seat={seat} />}
            </SeatedGame>
        </main>
    );
}

function CourtTable({ seat }: { readonly seat: TemporaryGameSeat; }) {
    const court = useCourtMatch(seat, courtOptions);
    return court ? <CourtBoard {...court} /> : <p role="status">Checking your seat…</p>;
}

/** The board with what this player may do and what the page waits for. */
export function CourtBoard({ view, play, reconnect }: CourtMatch) {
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
                <p role="status">{toTurnLabel(view, match, seat)}</p>
                <CourtNotices view={view} reconnect={reconnect} />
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

function CourtNotices({ view, reconnect }: Pick<CourtMatch, 'view' | 'reconnect'>) {
    const { status, isConnected, error, isFull, ownMove, refusal } = view;
    const isPlaying = status === 'playing';
    return (
        <>
            {endings[status] && <p role="status">{endings[status]}</p>}
            {!isConnected && (error || !reconnect) && <p role="status">{error ?? 'Connection lost. Trying again…'}</p>}
            {reconnect && (
                <p role="alert">
                    This page is not connected. <button onClick={reconnect}>Play here</button>
                </p>
            )}
            {isPlaying && isConnected && !isFull && (
                <p role="status">Your opponent is away. The game waits for them, and your own move still counts.</p>
            )}
            {isPlaying && ownMove === 'sending' && <p role="status">Sending your move…</p>}
            {isPlaying && ownMove === 'unanswered' && <p role="status">Your move has not arrived yet. Trying again…</p>}
            {isPlaying && refusal && <p role="alert">{`Your move did not count${refusals[refusal] ?? ''}.`}</p>}
        </>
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

function readEntry(): TemporaryGameEntry | undefined {
    const launch = readTemporaryGameCourt();
    return launch === null ? undefined : launch ?? readSavedRoom(scope);
}
