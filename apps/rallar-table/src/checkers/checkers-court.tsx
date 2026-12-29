import { useState } from 'react';

import {
    GameSession,
    readSavedRoom,
    useTemporaryGameNavigation,
    type TemporaryGamePlay
} from '@shared-react/temporary-game/temporary-game.tsx';
import { readCourtLaunch } from '@shared-web/browser/rooms/events/court-launch.ts';
import type { TemporaryGameEntry } from '@shared-web/game/temporary-game-seat.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { Seat } from '../table-match.ts';
import { scope } from '../table-participants.ts';
import { CheckersBoard } from './checkers-board.tsx';
import { CheckersHelp, colours } from './checkers-game.tsx';
import type { Position } from './checkers.ts';
import { isPosition } from './is-position.ts';

interface CourtView {
    readonly ready: boolean;
    readonly seat: Seat | null;
    readonly position: Position;
}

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
            <GameSession entry={entry} scope={scope} capacity={2} hostLabel="Checkers" decodeView={decodeView}>
                {(play) => <CourtBoard {...play} />}
            </GameSession>
        </main>
    );
}

function CourtBoard({ view, pending, send }: TemporaryGamePlay<CourtView>) {
    const [confirm, setConfirm] = useState(false);
    const { seat, position, ready } = view;
    const { result } = position;
    const disabled = !ready || pending || !!result || seat === null;
    const status = result
        ? result.winner === 'draw' ? 'Draw' : result.winner === seat ? 'You won' : 'You lost'
        : !ready
        ? 'Waiting for opponent'
        : seat === position.side
        ? 'Your turn'
        : 'Opponent’s turn';
    return (
        <div className="table">
            <div className="play">
                <CheckersBoard
                    position={position}
                    seat={seat ?? 0}
                    orientation={seat ?? 0}
                    disabled={disabled || confirm || seat !== position.side}
                    ended={!!result}
                    onTurn={(path) => send({ path })}
                />
            </div>
            <aside>
                <div className="table-head">
                    <h1>Checkers</h1>
                </div>
                <p role="status">{status}</p>
                {ready && seat !== null && <p>You play {colours[seat]}</p>}
                <CheckersHelp />
                {result ? <p>{result.reason}</p> : confirm
                    ? (
                        <>
                            <button
                                disabled={disabled}
                                onClick={() => {
                                    setConfirm(false);
                                    send({ resign: true });
                                }}
                            >
                                Confirm resignation
                            </button>
                            <button onClick={() => setConfirm(false)}>Cancel</button>
                        </>
                    )
                    : <button disabled={disabled} onClick={() => setConfirm(true)}>Resign</button>}
            </aside>
        </div>
    );
}

function readEntry(): TemporaryGameEntry | undefined {
    try {
        const launch = readCourtLaunch();
        if (launch) {
            return { ...launch, kind: 'court' };
        }
        return readSavedRoom(scope);
    }
    catch {
        return undefined;
    }
}

function decodeView(value: ApiJsonValue): CourtView {
    if (
        !isApiJsonObject(value) || typeof value.ready !== 'boolean' || !isPosition(value.position) ||
        !(value.seat === null || value.seat === 0 || value.seat === 1)
    ) {
        throw new TypeError('Invalid Checkers court.');
    }
    return { ready: value.ready, seat: value.seat, position: value.position };
}
