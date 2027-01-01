import type { Seat } from '../table-match.ts';
import {
    computeBoard,
    computeMoves,
    computeResult,
    winsContest,
    type Move,
    type Position
} from './mist-patrol.ts';
import {
    beacons,
    distance,
    distanceToBeacon
} from './valley.ts';

export function computeReplyScore(position: Position, move: Move) {
    const { side, turn } = position;
    const next = side === 0 ? 1 : 0;
    const board = computeBoard(position, move);
    const result = computeResult(board, next, turn + 1);
    if (result) {
        return result.winner === 'draw' ? 0 : result.winner === side ? 1000 : -1000;
    }
    const rival: Position = { side: next, turn: turn + 1, board, orders: [] };
    let worst = Infinity;
    for (const reply of computeMoves(rival)) {
        const after = computeBoard(rival, reply);
        const outcome = computeResult(after, side, turn + 2);
        const score = outcome
            ? outcome.winner === 'draw' ? 0 : outcome.winner === side ? 900 : -900
            : computeScore(after, side) + computeThreat(after, side);
        worst = Math.min(score, worst);
    }
    return worst + computeScore(board, side) * 0.2 + (move.scout ? 10 : 0);
}

function computeScore(board: Position['board'], side: Seat) {
    let score = beacons.every((cell) => board[cell]?.seat === side)
        ? 110
        : beacons.every((cell) => board[cell] && board[cell]?.seat !== side)
        ? -110
        : 0;
    for (const [cell, unit] of board.entries()) {
        if (!unit) {
            continue;
        }
        const value = 40 - distanceToBeacon(cell) * 4 + (unit.revealed ? 0 : 6) + (beacons.includes(cell) ? 13 : 0);
        score += unit.seat === side ? value : -value;
    }
    return score;
}

function computeThreat(board: Position['board'], side: Seat) {
    for (const [from, attacker] of board.entries()) {
        if (attacker?.seat !== side) {
            continue;
        }
        for (const [to, rival] of board.entries()) {
            if (rival && rival.seat !== side && distance(from, to) === 1 && winsContest(attacker.role, rival.role)) {
                return 30;
            }
        }
    }
    return 0;
}
