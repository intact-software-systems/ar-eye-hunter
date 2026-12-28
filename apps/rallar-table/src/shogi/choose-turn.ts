import {
    Color,
    Square,
    type Move
} from 'tsshogi';

import type { Difficulty } from '../computer-match.tsx';
import { searchTurn } from '../search-turn.ts';
import type { Seat } from '../table-match.ts';
import { legalTurns } from './legal-turns.ts';
import {
    shogi,
    toGame,
    type Position
} from './shogi.ts';

const material = {
    king: 0,
    pawn: 100,
    lance: 315,
    knight: 350,
    silver: 485,
    gold: 550,
    bishop: 820,
    rook: 980,
    promPawn: 580,
    promLance: 560,
    promKnight: 560,
    promSilver: 555,
    horse: 1080,
    dragon: 1250
};

const strategy = {
    legalTurns: orderedMoves,
    apply: shogi.apply,
    evaluate,
    mediumNodes: 750,
    hardNodes: 4500
};

export function chooseTurn(position: Position, level: Difficulty, random: number): string | undefined {
    return searchTurn({ position, level, random, strategy });
}

function orderedMoves(position: Position): readonly string[] {
    if (position.result) {
        return [];
    }
    return Array.from(legalTurns(toGame(position)))
        .sort((left, right) => priority(right) - priority(left))
        .map((move) => move === 'declare' ? move : move.usi);
}

function priority(move: Move | 'declare'): number {
    if (move === 'declare') {
        return 100000;
    }
    const capture = move.capturedPieceType ? 10 * material[move.capturedPieceType] - material[move.pieceType] : 0;
    return capture + (move.promote ? 500 : 0);
}

function evaluate(position: Position, seat: Seat, depth: number): number {
    if (position.result) {
        if (position.result.winner === 'draw') {
            return 0;
        }
        return (position.result.winner === seat ? 1 : -1) * (100000 + depth);
    }
    const game = toGame(position);
    let score = 0;
    for (const square of Square.all) {
        const piece = game.board.at(square);
        if (!piece) {
            continue;
        }
        const sign = piece.color === Color.BLACK ? 1 : -1;
        const centre = 4 - Math.abs(square.file - 5);
        const advance = (5 - square.rank) * sign;
        const development = piece.type === 'king' ? -advance : centre + advance;
        score += sign * (material[piece.type] + development);
    }
    for (const color of [Color.BLACK, Color.WHITE]) {
        for (const { count, type } of game.hand(color).counts) {
            score += (color === Color.BLACK ? 1 : -1) * count * material[type];
        }
    }
    return seat === 0 ? score : -score;
}
