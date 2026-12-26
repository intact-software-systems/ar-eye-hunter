import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { matchesOutcome } from '../online/matches-outcome.ts';
import { backgammon, finishTurn, opening } from './backgammon.ts';
import { bar, legalTurns, off, type Action, type Position } from './legal-turns.ts';

function isDie(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 6;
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

export function isPosition(value: unknown, history: readonly string[]): value is Position {
    if (!isApiJsonObject(value) || !Array.isArray(value.dice) || value.dice.length !== 2) {
        return false;
    }
    const [first, second] = value.dice;
    if (!isDie(first) || !isDie(second)) {
        return false;
    }
    const dice: Position['dice'] = [first, second];
    let expected: Position | undefined;
    for (const move of history) {
        const roll: Position['dice'] = [Number(move[0]), Number(move[2])];
        if (!isDie(roll[0]) || !isDie(roll[1]) || (!expected && roll[0] === roll[1])) {
            return false;
        }
        const before: Position = expected ? { ...expected, dice: roll } : opening(roll);
        const action = legalTurns(before).find((turn) => backgammon.describe(turn, before) === move);
        if (!action) {
            return false;
        }
        expected = finishTurn(before, action);
    }
    if (!expected && first === second) {
        return false;
    }
    expected ??= opening(dice);
    return value.side === expected.side && matchesCounts(value.points, expected.points) &&
        matchesCounts(value.bar, expected.bar) && matchesCounts(value.off, expected.off) &&
        (!expected.result || matchesCounts(dice, expected.dice)) && matchesOutcome(value.result, expected.result);
}
