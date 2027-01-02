import type { Difficulty } from '../computer-match.tsx';
import type { Action, View } from './battleship.ts';
import {
    createFleet,
    shipCells,
    ships,
    waters
} from './fleet.ts';

const placements = ships.flatMap((_, ship) =>
    waters.flatMap((cell) => [shipCells(cell, ship), shipCells(cell + 100, ship)])
).filter((cells) => cells.length);

export function chooseTurn(view: View, level: Difficulty, random: () => number): Action | undefined {
    if (view.result) {
        return;
    }
    if (view.settingUp) {
        return createFleet(random);
    }
    const tried = new Map(view.shots.map((shot) => [shot.cell, shot.mark]));
    const coverage = level === 'Expert' || level === 'Beginner' ? computeCoverage(tried) : undefined;
    let best = -Infinity;
    let choices: number[] = [];
    for (const cell of waters) {
        if (tried.has(cell)) {
            continue;
        }
        const score = coverage
            ? coverage[cell] * (level === 'Beginner' ? -1 : 1)
            : computeTargetScore(cell, tried, level);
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

function computeTargetScore(cell: number, tried: ReadonlyMap<number, string>, level: Difficulty) {
    if (level === 'Easy') {
        return 0;
    }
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

// A sink identifies only the final square. Earlier hits can belong to touching ships, so weight
// aligned hits without guessing which surrounding cells to rule out.
function computeCoverage(tried: ReadonlyMap<number, string>) {
    const coverage = new Float64Array(waters.length);
    for (const cells of placements) {
        let weight = 1;
        for (const cell of cells) {
            const mark = tried.get(cell);
            if (mark === 'Hit') {
                weight *= 20;
            }
            else if (mark) {
                weight = 0;
                break;
            }
        }
        for (const cell of cells) {
            coverage[cell] += weight;
        }
    }
    return coverage;
}
