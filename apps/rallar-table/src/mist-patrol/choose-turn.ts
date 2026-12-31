import type { Difficulty } from '../computer-match.tsx';
import { computeReplyScore } from './compute-reply-score.ts';
import {
    computeMoves,
    deployments,
    roles,
    winsContest,
    type Move,
    type Position,
    type View
} from './mist-patrol.ts';
import { beacons, distanceToBeacon } from './valley.ts';

export function chooseTurn(view: View, level: Difficulty, random: number) {
    if (view.result) {
        return;
    }
    if (view.turn < 2) {
        return 'deploy ' + deployments[Math.floor(random * deployments.length)];
    }
    const moves = computeMoves(view);
    if (level === 'Beginner') {
        return moves[Math.floor(random * moves.length)]?.action;
    }
    const scenarios = level === 'Expert' ? computeScenarios(view) : [];
    const scores = moves.map((move) =>
        level === 'Expert'
            ? scenarios.reduce((sum, position) => sum + computeReplyScore(position, move), 0)
            : computePriority(view, move, level)
    );
    const best = Math.max(...scores);
    const choices = moves.filter((_, index) => scores[index] === best);
    return choices[Math.floor(random * choices.length)]?.action;
}

function computePriority({ board }: View, { from, to, scout }: Move, level: Difficulty) {
    if (scout) {
        return level === 'Hard' ? 2 : 0;
    }
    const role = board[from]?.role;
    const target = board[to];
    if (level === 'Hard' && role && target?.role) {
        return winsContest(role, target.role) ? 15 : -15;
    }
    const advance = distanceToBeacon(from) - distanceToBeacon(to);
    if (level === 'Easy') {
        return advance;
    }
    return advance + (beacons.includes(to) ? 6 : 0) + (target ? 3 : 0);
}

// Only assign roles consistent with visible markers. Duplicate assignments for
// absent units have equal multiplicity and therefore do not bias the score.
function computeScenarios(view: View): readonly Position[] {
    const positions: Position[] = [];
    for (const order of deployments) {
        let index = 0;
        const board = view.board.map((unit) => {
            if (!unit) {
                return null;
            }
            const role = unit.seat === view.side ? unit.role! : roles.find((role) => role.startsWith(order[index]))!;
            if (unit.seat !== view.side) {
                index++;
            }
            return { ...unit, role };
        });
        if (board.every((unit, cell) => !view.board[cell]?.role || unit?.role === view.board[cell]?.role)) {
            positions.push({ ...view, orders: [], board });
        }
    }
    return positions;
}
