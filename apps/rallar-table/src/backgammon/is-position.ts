import { isApiJsonObject, type ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';

import { matchesOutcome } from '../online/matches-outcome.ts';
import { isDie } from '../roll-die.ts';
import {
    backgammon,
    finishTurn,
    opening
} from './backgammon.ts';
import {
    bar,
    legalTurns,
    off,
    type Action,
    type Position
} from './legal-turns.ts';

function isDice(value: ApiJsonValue): value is Position['dice'] {
    return Array.isArray(value) && value.length === 2 && isDie(value[0]) && isDie(value[1]);
}

export function toBackgammonRolls(history: readonly string[], dice: ApiJsonValue) {
    const spent = history.map((move): Position['dice'] => [Number(move[0]), Number(move[2])]);
    const rolls = [...spent, dice];
    if (!rolls.every(isDice) || rolls[0][0] === rolls[0][1]) {
        return;
    }
    return rolls;
}

export function isAction(value: unknown): value is Action {
    if (!Array.isArray(value) || value.length > 4) {
        return false;
    }
    for (const step of value) {
        if (
            !isApiJsonObject(step) || !isDie(step.die) ||
            typeof step.from !== 'number' || !Number.isInteger(step.from) || step.from < bar || step.from >= off ||
            typeof step.to !== 'number' || !Number.isInteger(step.to) || step.to < 0 || step.to > off
        ) {
            return false;
        }
    }
    return true;
}

function matchesCounts(value: ApiJsonValue | undefined, expected: readonly number[]): boolean {
    return Array.isArray(value) && value.length === expected.length &&
        expected.every((count, index) => value[index] === count);
}

export function toBackgammonAction(move: string, before: Position) {
    return legalTurns(before).find((turn) => backgammon.describe(turn, before) === move);
}

export function isPosition(value: unknown, history: readonly string[]): value is Position {
    if (!isApiJsonObject(value)) {
        return false;
    }
    const rolls = toBackgammonRolls(history, value.dice);
    if (!rolls) {
        return false;
    }
    let expected = opening(rolls[0]);
    for (const [index, move] of history.entries()) {
        const before = { ...expected, dice: rolls[index] };
        const action = toBackgammonAction(move, before);
        if (!action) {
            return false;
        }
        expected = finishTurn(before, action);
    }
    return value.side === expected.side && matchesCounts(value.points, expected.points) &&
        matchesCounts(value.bar, expected.bar) && matchesCounts(value.off, expected.off) &&
        (!expected.result || matchesCounts(value.dice, expected.dice)) && matchesOutcome(value.result, expected.result);
}
