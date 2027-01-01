import type { ApiJsonObject } from '../../../../packages/shared/api/api-json-value.ts';

import type { TurnState } from '../table-match.ts';
export const bar = -1;
export const off = 24;

export interface Position extends TurnState {
    // Point 1 is index 0. Positive stacks move down toward 1, negative stacks toward 24.
    readonly points: readonly number[];
    readonly bar: readonly [number, number];
    readonly off: readonly [number, number];
    readonly dice: readonly [number, number];
}

export interface Step extends ApiJsonObject {
    readonly from: number;
    readonly to: number;
    readonly die: number;
}
export type Action = readonly Step[];

export function availableDice([first, second]: Position['dice']): readonly number[] {
    return first === second ? [first, first, first, first] : [first, second];
}

export function sameStep(left: Step, right: Step): boolean {
    return left.from === right.from && left.to === right.to && left.die === right.die;
}

interface Branch {
    readonly position: Position;
    readonly dice: readonly number[];
    readonly prefix: Action;
}

export function legalTurns(position: Position): readonly Action[] {
    const turns: Action[] = [];
    if (!position.result) {
        enumerate({ position, dice: availableDice(position.dice), prefix: [] }, turns);
    }
    return turns;
}

function enumerate({ position, dice, prefix }: Branch, turns: Action[]): void {
    let moved = false;
    for (const [index, die] of dice.entries()) {
        if (index && die === dice[0]) {
            continue;
        }
        const remaining = dice.toSpliced(index, 1);
        for (const step of legalSteps(position, die)) {
            moved = true;
            enumerate({ position: playStep(position, step), dice: remaining, prefix: [...prefix, step] }, turns);
        }
    }
    if (moved) {
        return;
    }
    // Maximize the count of dice used, then prefer the larger die for a single move.
    const best = turns[0];
    const priority = best ? prefix.length - best.length : 1;
    const difference = priority === 0 && prefix.length === 1 ? prefix[0].die - best[0].die : priority;
    if (difference > 0) {
        turns.length = 0;
    }
    if (difference >= 0) {
        turns.push(prefix);
    }
}

function legalSteps(position: Position, die: number): Step[] {
    const { points, side } = position;
    const sign = side === 0 ? 1 : -1;
    if (position.bar[side]) {
        const to = side === 0 ? 24 - die : die - 1;
        return points[to] * sign < -1 ? [] : [{ from: bar, to, die }];
    }
    const farthest = side === 0
        ? points.findLastIndex((count) => count > 0) + 1
        : 24 - points.findIndex((count) => count < 0);
    const steps: Step[] = [];
    for (const [from, count] of points.entries()) {
        if (count * sign <= 0) {
            continue;
        }
        const distance = side === 0 ? from + 1 : 24 - from;
        const to = from - die * sign;
        if (distance > die && points[to] * sign >= -1) {
            steps.push({ from, to, die });
        }
        else if (farthest <= 6 && (distance === die || (distance === farthest && distance < die))) {
            steps.push({ from, to: off, die });
        }
    }
    return steps;
}

// Only for steps selected from legalTurns. Preview and bot scoring cannot advance the roll.
export function playStep(position: Position, { from, to }: Step): Position {
    const { side } = position;
    const sign = side === 0 ? 1 : -1;
    const points = [...position.points];
    const waiting: [number, number] = [...position.bar];
    const home: [number, number] = [...position.off];
    if (from === bar) {
        waiting[side]--;
    }
    else {
        points[from] -= sign;
    }
    if (to === off) {
        home[side]++;
    }
    else {
        if (points[to] === -sign) {
            waiting[1 - side]++;
            points[to] = 0;
        }
        points[to] += sign;
    }
    return { ...position, points, bar: waiting, off: home };
}
