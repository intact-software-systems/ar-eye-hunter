import type { Difficulty } from '../computer-match.tsx';
import {
    destinations,
    type Action,
    type Position
} from './chinese-checkers.ts';
import { goal, holes } from './star.ts';

export function chooseTurn(position: Position, level: Difficulty, random: number): Action | undefined {
    const target = goal(position.count, position.side);
    const occupied = holes.filter((hole, i) => hole.camp === target && position.board[i] === position.side).length;
    const ending = occupied >= 5;
    const followRoute = random >= 0.15;
    if (ending) {
        const route = approachGoal(position, target);
        // Moving opponents can invalidate a planned route each turn. Occasionally try another way through.
        if (route && (followRoute || holes[route.to].camp === target)) {
            return route;
        }
    }
    const distances = computeDistancesToTip(target);
    const moves = [];
    for (const from of position.board.keys()) {
        for (const to of destinations(position, from)) {
            const progress = distances[from] - distances[to];
            const enters = holes[to].camp === target && holes[from].camp !== target;
            const advance = progress * 20 + (enters ? 45 : 0);
            const score = level === 'Expert'
                ? advance + 5 * distances[from] - computeDeviation(to, target)
                : advance + (level === 'Hard' ? distances[from] : 0);
            moves.push({ action: { from, to }, score });
        }
    }
    if (ending && followRoute) {
        // When no marble can enter, move goal marbles deeper to free the entrance.
        const deeper = moves.filter(({ action: { from, to } }) =>
            holes[from].camp === target && distances[from] > distances[to]
        );
        if (deeper.length) {
            return deeper[Math.floor(random * deeper.length)].action;
        }
    }
    if (level === 'Beginner' && !ending) {
        const steps = moves.filter(({ score }) => score === 20);
        if (steps.length) {
            return steps[Math.floor(random * steps.length)].action;
        }
    }
    const best = Math.max(...moves.map((move) => move.score));
    const margin = level === 'Easy' ? 20 : 0;
    const choices = ending || best < 20
        ? moves
        : moves.filter((move) => move.score >= Math.max(20, best - margin));
    return choices[Math.floor(random * choices.length)]?.action;
}

// Search by turn count so trailing marbles can pass blockers even when they must first move backwards.
function approachGoal(position: Position, target: number): Action | undefined {
    const { board, side } = position;
    const routes = board.flatMap((player, origin) =>
        player === side && holes[origin].camp !== target
            ? [{ origin, visited: new Set([origin]), from: origin, opening: origin }]
            : []
    );
    for (const { origin, visited, from, opening } of routes) {
        const step = { ...position, board: board.with(origin, -1).with(from, side) };
        for (const to of destinations(step, from)) {
            if (visited.has(to)) {
                continue;
            }
            const first = from === origin ? to : opening;
            if (holes[to].camp === target) {
                return { from: origin, to: first };
            }
            visited.add(to);
            routes.push({ origin, visited, from: to, opening: first });
        }
    }
}

function computeDistancesToTip(target: number) {
    const tip = holes.find((hole) =>
        hole.camp === target && Math.max(Math.abs(hole.q), Math.abs(hole.r), Math.abs(hole.q + hole.r)) === 8
    )!;
    return holes.map(({ q, r }) => Math.max(Math.abs(tip.q - q), Math.abs(tip.r - r), Math.abs(tip.q + tip.r - q - r)));
}

function computeDeviation(to: number, target: number) {
    const { q, r } = holes[to];
    switch (target % 3) {
        case 0:
            return Math.abs(2 * q + r);
        case 1:
            return Math.abs(2 * r + q);
        default:
            return Math.abs(q - r);
    }
}
