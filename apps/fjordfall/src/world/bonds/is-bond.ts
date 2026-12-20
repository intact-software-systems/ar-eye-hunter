import { SELF } from '../../rules/object-rule.ts';
import { sizes } from '../../terrain/landscapes.ts';
import {
    type CompanionAffection,
    type CompanionBond,
    type CompanionGame,
    type CompanionOuting,
    type CompanionPersonality
} from '../companion-choice.ts';
import { areDiscoveries, checkSouvenir, isGarden, isHouse } from './home-memories.ts';
import { isTrickBook } from './trick-book.ts';

export const maxCount = 9999;

function isId(value: unknown): value is string {
    return typeof value === 'string' && value !== SELF && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

export function isPersonality(value: unknown): value is CompanionPersonality {
    return typeof value === 'string' && ['Curious', 'Playful', 'Brave', 'Shy'].includes(value);
}

function isCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maxCount;
}

export function isAffection(value: unknown): value is CompanionAffection {
    return !!value && typeof value === 'object' && Object.keys(value).length === 3 &&
        'Greet' in value && isCount(value.Greet) &&
        'Pet' in value && isCount(value.Pet) &&
        'Play' in value && isCount(value.Play);
}

const worldExtent = Math.max(...sizes) / 2;

function isCoordinate(value: unknown): value is number {
    return typeof value === 'number' && Math.abs(value) <= worldExtent;
}

export function isOuting(value: unknown): value is CompanionOuting {
    if (!value || typeof value !== 'object' || !('paused' in value) || typeof value.paused !== 'boolean') {
        return false;
    }
    const count = Object.keys(value).length;
    return 'post' in value
        ? count === 2 && isId(value.post)
        : count === 3 && 'x' in value && isCoordinate(value.x) && 'z' in value && isCoordinate(value.z);
}

export function validGame(game: unknown): game is CompanionGame {
    if (!game || typeof game !== 'object') {
        return false;
    }
    if ('byToy' in game && (game.byToy !== true || 'spot' in game || !('toy' in game) || !game.toy)) {
        return false;
    }
    if ('spot' in game) {
        const { spot } = game;
        if (
            !spot || typeof spot !== 'object' || Object.keys(spot).length !== 2 || !('x' in spot) || !('z' in spot) ||
            !isCoordinate(spot.x) || !isCoordinate(spot.z)
        ) {
            return false;
        }
    }
    return Object.keys(game).length === ('spot' in game || 'byToy' in game ? 5 : 4) && 'world' in game &&
        isId(game.world) && 'peer' in game && isId(game.peer) && 'toy' in game &&
        (game.toy === null || isId(game.toy)) && 'kind' in game && (game.kind === 'Pass' || game.kind === 'Hide');
}

const bondFields = [
    'game',
    'world',
    'object',
    'travelling',
    'movement',
    'withoutWings',
    'tricks',
    'trickPreference',
    'discoveries',
    'house',
    'garden',
    'outing',
    'personality',
    'affection',
    'growing',
    'met'
];

export function isBond(value: unknown): value is CompanionBond {
    return !!value && typeof value === 'object' && Object.keys(value).every((field) => bondFields.includes(field)) &&
        'world' in value && isId(value.world) && 'object' in value && isId(value.object) &&
        'travelling' in value && typeof value.travelling === 'boolean' &&
        (!('movement' in value) || value.movement === 'Ground' || value.movement === 'Fly' ||
            value.movement === 'Swim') &&
        (!('withoutWings' in value) || value.withoutWings === true) && isTrickBook(value) &&
        (!('game' in value) || validGame(value.game)) &&
        (!('house' in value) || (isHouse(value.house) && checkSouvenir(value.house, value) === value.house)) &&
        (!('discoveries' in value) || areDiscoveries(value.discoveries)) &&
        (!('garden' in value) || isGarden(value.garden)) &&
        (!('outing' in value) || isOuting(value.outing)) &&
        (!('personality' in value) || isPersonality(value.personality)) &&
        (!('growing' in value) || typeof value.growing === 'boolean') &&
        (!('met' in value) || (Array.isArray(value.met) && [...value.met].every((id) => typeof id === 'string'))) &&
        (!('affection' in value) || isAffection(value.affection));
}
