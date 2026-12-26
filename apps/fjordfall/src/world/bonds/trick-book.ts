import type { CompanionTrick } from '../companion-choice.ts';

function isTrick(value: unknown): value is CompanionTrick {
    if (
        !value || typeof value !== 'object' || Object.keys(value).length !== 2 ||
        !('name' in value && typeof value.name === 'string') || !('moves' in value && Array.isArray(value.moves))
    ) {
        return false;
    }
    const { name, moves } = value;
    return name.length > 0 && name.length <= 20 && name === name.trim() &&
        moves.length > 0 && moves.length <= 5 &&
        [...moves].every((move) => move === 'Hop' || move === 'Spin' || move === 'Wiggle');
}

export function areTricks(value: unknown): value is readonly CompanionTrick[] {
    if (!Array.isArray(value) || value.length > 3) {
        return false;
    }
    const tricks = [...value];
    return tricks.every(isTrick) && new Set(tricks.map((trick) => trick.name.toLowerCase())).size === tricks.length;
}

export function isTrickBook(bond: object) {
    if (!('tricks' in bond)) {
        return !('trickPreference' in bond);
    }
    const { tricks } = bond;
    if (!areTricks(tricks)) {
        return false;
    }
    if (!('trickPreference' in bond)) {
        return true;
    }
    const memory = bond.trickPreference;
    return !!memory && typeof memory === 'object' && 'last' in memory &&
        Object.keys(memory).length === ('favourite' in memory ? 2 : 1) &&
        tricks.some((trick) => trick.name === memory.last) &&
        (!('favourite' in memory) || tricks.some((trick) => trick.name === memory.favourite));
}
