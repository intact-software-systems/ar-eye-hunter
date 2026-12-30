import type { ComponentProps } from 'react';

import { RoundBoard, turnLabel } from '../game-night/round-table.tsx';
import { History } from '../game-table.tsx';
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
    const { match, seat, paused } = view;
    const side = match?.position.side;
    const send: ComponentProps<typeof RoundBoard>['send'] = (action) => {
        if (
            match && seat !== null &&
            (typeof action === 'number' || typeof action === 'string' || Array.isArray(action))
        ) {
            submit({ type: 'turn', slot, attempt, seat, id: match.id, revision: match.revision, action });
        }
    };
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
                        <RoundBoard
                            key={match.id}
                            view={view}
                            ended={!!match.result}
                            send={seat === null ? undefined : send}
                        />
                    </div>
                    <History match={match} />
                </>
            )}
        </section>
    );
}
