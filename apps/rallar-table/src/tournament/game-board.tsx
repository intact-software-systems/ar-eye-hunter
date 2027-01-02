import { useState, type ComponentProps } from 'react';

import { RoundBoard, turnLabel } from '../game-night/round-table.tsx';
import { History } from '../game-table.tsx';
import { isPrivateGame, usePrivateCover } from '../local/private-turn.ts';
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
                    <div className="play">
                        <TurnBoard key={match.id} assignment={assignment} submit={submit} />
                    </div>
                    <History match={match} />
                </>
            )}
        </section>
    );
}

function TurnBoard({ assignment, submit }: Pick<GameBoardProps, 'assignment' | 'submit'>) {
    const { view, slot, attempt, station } = assignment;
    const { match, seat } = view;
    const shared = station !== null && seat !== null && isPrivateGame(view.game);
    const [revealed, setRevealed] = useState<number>();
    usePrivateCover(shared, () => setRevealed(undefined));
    if (!match) {
        return null;
    }
    if (shared && (revealed !== match.revision || view.paused)) {
        return (
            <button
                disabled={view.paused}
                onClick={(event) => {
                    if (event.detail < 2 && !document.hidden) {
                        setRevealed(match.revision);
                    }
                }}
            >
                Ready for turn · Seat {seat + 1}
            </button>
        );
    }
    const send: ComponentProps<typeof RoundBoard>['send'] = (action) => {
        if (
            match && seat !== null &&
            (typeof action === 'number' || typeof action === 'string' || Array.isArray(action))
        ) {
            setRevealed(undefined);
            submit({ type: 'turn', slot, attempt, seat, id: match.id, revision: match.revision, action });
        }
    };
    return (
        <RoundBoard
            key={match.id}
            view={view}
            ended={!!match.result}
            send={seat === null ? undefined : send}
        />
    );
}
