import { useMemo } from 'react';
import { ComputerMatch, type Difficulty } from '../computer-match.tsx';
import { GameOptions, type SetupProps } from '../game-setup.tsx';
import type { TurnState } from '../table-match.ts';
import type { PartyPresentation } from './party-game.ts';

export function PartySetup<P extends TurnState<number>, A, V extends TurnState<number>>(
    { definition, Board, Help, createWorker, ...props }: SetupProps & PartyPresentation<P, A, V>
) {
    return (
        <GameOptions
            {...props}
            id={definition.id}
            counts={definition.counts}
            colours={definition.colours}
            Help={Help}
            start={(count, seat, level) => (
                <LocalGame
                    {...props}
                    definition={definition}
                    Board={Board}
                    Help={Help}
                    createWorker={createWorker}
                    count={count}
                    seat={seat}
                    level={level}
                />
            )}
        />
    );
}

interface Selection {
    readonly count: number;
    readonly seat: number;
    readonly level: Difficulty;
}

function LocalGame<P extends TurnState<number>, A, V extends TurnState<number>>(
    { definition, Board, createWorker, count, seat, level, game, leave }:
        & SetupProps
        & PartyPresentation<P, A, V>
        & Selection
) {
    const rules = useMemo(() => definition.rules(count), [definition, count]);
    return (
        <ComputerMatch
            rules={rules}
            Board={Board}
            view={definition.view}
            createWorker={createWorker}
            colours={definition.colours(count)}
            initialSeat={seat}
            level={level}
            title={game.name}
            leave={leave}
        />
    );
}
