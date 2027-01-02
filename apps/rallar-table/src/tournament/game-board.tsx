import { useState } from 'react';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { RoundBoard } from '../game-night/round-table.tsx';
import { turnLabel } from '../game-night/turn-label.ts';
import { History } from '../game-table.tsx';
import {
    isPrivateGame,
    PrivateChoice,
    usePrivateCover,
    type PrivateDraft
} from '../local/private-turn.ts';
import {
    equipmentLabel,
    type AssignmentView,
    type CupCommand
} from './cup.ts';

interface GameBoardProps {
    readonly assignment: AssignmentView;
    readonly labels: readonly string[];
    submit(command: CupCommand): void;
}

export function GameBoard({ assignment, labels, submit }: GameBoardProps) {
    const { slot, attempt, allowed, view, ready, table } = assignment;
    const { match, paused } = view;
    const side = match?.position.side;
    const shared = isSharedTurn(assignment);
    const turnKey = shared && match ? match.id + ':' + match.revision : match?.id;
    return (
        <section
            id={'match-table-' + table}
            tabIndex={-1}
            className="night-round"
            data-game={view.game}
            aria-label={'Table ' + table}
        >
            <h2>Table {table} · {equipmentLabel(assignment)}</h2>
            <p>{labels.join(' vs ')}</p>
            {!match && labels.map((label, index) => {
                const player = index === 0 ? 0 : 1;
                return (
                    <div key={index}>
                        Seat {index + 1} · {label} {ready.includes(player) ? ' · Ready' : allowed.includes(player)
                            ? (
                                <button onClick={() => submit({ type: 'ready', seat: player, slot, attempt })}>
                                    Ready · Seat {index + 1}
                                </button>
                            )
                            : ' · Waiting'}
                    </div>
                );
            })}
            {match && side !== undefined && (
                <>
                    <strong>
                        {match.result
                            ? turnLabel(view)
                            : paused
                            ? 'Paused · waiting for connection'
                            : labels[side] + ' to move · Seat ' + (side + 1)}
                    </strong>
                    {/* Reusing the live grid for the public finish can leave its size container's children without layout. */}
                    <div className="play" key={match.result ? 'finish' : 'live'}>
                        <TurnBoard key={turnKey} assignment={assignment} submit={submit} />
                    </div>
                    <History match={match} />
                </>
            )}
        </section>
    );
}

function TurnBoard({ assignment, submit }: Pick<GameBoardProps, 'assignment' | 'submit'>) {
    const { view, slot, attempt } = assignment;
    const { match, seat } = view;
    const shared = isSharedTurn(assignment);
    const draft = useState<PrivateDraft>({});
    const [revealed, setRevealed] = useState(false);
    usePrivateCover(shared, () => setRevealed(false));
    if (!match) {
        return null;
    }
    if (shared && seat !== null && (!revealed || view.paused)) {
        return (
            <button
                disabled={view.paused}
                onClick={(event) => {
                    if (event.detail < 2 && !document.hidden) {
                        setRevealed(true);
                    }
                }}
            >
                Ready for turn · Seat {seat + 1}
            </button>
        );
    }
    const send = (action: ApiJsonValue) => {
        if (seat !== null) {
            setRevealed(false);
            submit({ type: 'turn', slot, attempt, seat, id: match.id, revision: match.revision, action });
        }
    };
    return (
        <PrivateChoice.Provider value={shared ? draft : undefined}>
            <RoundBoard
                view={view}
                ended={!!match.result}
                send={seat === null ? undefined : send}
            />
        </PrivateChoice.Provider>
    );
}

function isSharedTurn({ station, view }: AssignmentView) {
    return station !== null && view.seat !== null && isPrivateGame(view.game);
}
