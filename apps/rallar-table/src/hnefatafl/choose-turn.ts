import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import type { Seat } from '../table-match.ts';
import {
    playLegalTurn,
    type Action,
    type Position
} from './hnefatafl.ts';
import {
    directions,
    legalTurns,
    step
} from './movement.ts';

const strategy = {
    legalTurns,
    apply: (position: Position, action: Action) => Either.ofRight<string, Position>(playLegalTurn(position, action)),
    evaluate,
    mediumNodes: 600,
    hardNodes: 12000
};

export function chooseTurn(position: Position, level: Difficulty, random: number): Action | undefined {
    return searchTurn({ position, level, random, strategy });
}

function evaluate(position: Position, seat: Seat, depth: number): number {
    if (position.result) {
        if (position.result.winner === 'draw') {
            return 0;
        }
        return (position.result.winner === seat ? 1 : -1) * (100000 + depth);
    }
    const { board } = position;
    const king = board.indexOf('king');
    const distance = 10 - Math.abs(king % 11 - 5) - Math.abs(Math.floor(king / 11) - 5);
    const pressure = directions.filter((direction) => board[step(king, direction)] === 'attacker').length;
    const defenders = board.filter((piece) => piece === 'defender').length;
    const attackers = board.filter((piece) => piece === 'attacker').length;
    const advantage = defenders * 120 - attackers * 60 - distance * 20 - pressure * 35;
    return seat === 1 ? advantage : -advantage;
}
