import type { Difficulty } from '../computer-match.tsx';
import type { Action, View } from './battleship.ts';
import { createFleet, waters } from './fleet.ts';

export function chooseTurn(view: View, level: Difficulty, random: () => number): Action | undefined {
    if (view.result) {
        return;
    }
    if (view.settingUp) {
        return createFleet(random);
    }
    const tried = new Map(view.shots.map((shot) => [shot.cell, shot.mark]));
    let best = -1;
    let choices: number[] = [];
    for (const cell of waters) {
        if (tried.has(cell)) {
            continue;
        }
        const score = level === 'Easy' ? 0 : targetScore(cell, tried, level);
        if (score > best) {
            best = score;
            choices = [];
        }
        if (score === best) {
            choices.push(cell);
        }
    }
    return choices[Math.floor(random() * choices.length)];
}

function targetScore(cell: number, tried: ReadonlyMap<number, string>, level: Difficulty) {
    const row = Math.floor(cell / 10);
    const col = cell % 10;
    const hard = level === 'Hard';
    let score = hard && (row + col) % 2 === 0 ? 1 : 0;
    for (const step of [-10, 10, -1, 1]) {
        const edge = step === 1 ? 9 - col : step === -1 ? col : 10;
        if (edge > 0 && tried.get(cell + step) === 'Hit') {
            score += 3;
            if (hard && edge > 1 && tried.get(cell + step * 2) === 'Hit') {
                score += 7;
            }
        }
    }
    return score;
}
