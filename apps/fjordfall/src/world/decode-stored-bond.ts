import { SELF } from '../rules/object-rule.ts';
import { sizes } from '../terrain/landscapes.ts';
import {
    type CompanionAffection,
    type CompanionBond,
    type CompanionChoice,
    type CompanionHouse,
    type CompanionOuting,
    type CompanionPersonality,
    type CompanionTrick,
    type GrowthStage,
    type HomeDecoration
} from './companion-choice.ts';

import { decorations } from './house-decorations.ts';

export const maxCount = 9999;
function isId(value: unknown): value is string {
    return typeof value === 'string' && value !== SELF && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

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

function areTricks(value: unknown): value is readonly CompanionTrick[] {
    if (!Array.isArray(value) || value.length > 3) {
        return false;
    }
    const tricks = [...value];
    return tricks.every(isTrick) && new Set(tricks.map((trick) => trick.name.toLowerCase())).size === tricks.length;
}

function isTrickBook(bond: object) {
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

function areDiscoveries(value: unknown) {
    return Array.isArray(value) && value.length > 0 && value.length <= 3 &&
        new Set(value).size === value.length &&
        [...value].every((item) => item === 'Trout' || item === 'Sunstone' || item === 'Shell');
}

function isDecoration(value: unknown): value is HomeDecoration {
    return decorations.some((item) => item === value);
}

function isHouse(value: unknown): value is CompanionHouse {
    if (!value || typeof value !== 'object') {
        return false;
    }
    if ('mural' in value) {
        const pixels = value.mural;
        if (
            !Array.isArray(pixels) || pixels.length !== 100 ||
            !Array.from(pixels).every((colour) => Number.isInteger(colour) && colour >= 0 && colour <= 0xffffff)
        ) {
            return false;
        }
    }
    return Object.keys(value).length === ('mural' in value ? 5 : 4) &&
        'roof' in value && (value.roof === 'Gable' || value.roof === 'Round' || value.roof === 'Flat') &&
        'paint' in value && (value.paint === 'Berry' || value.paint === 'Lagoon' || value.paint === 'Honey') &&
        'left' in value && isDecoration(value.left) && 'right' in value && isDecoration(value.right);
}

function checkSouvenir(house: CompanionHouse, bond: object): CompanionHouse {
    if (house.left !== 'Shell' && house.right !== 'Shell') {
        return house;
    }
    const found = 'discoveries' in bond && Array.isArray(bond.discoveries) && bond.discoveries.includes('Shell');
    if (found && house.left !== house.right) {
        return house;
    }
    return {
        ...house,
        left: house.left === 'Shell' && !found ? 'Empty' : house.left,
        right: house.right === 'Shell' ? 'Empty' : house.right
    };
}

function isGarden(value: unknown): value is GrowthStage {
    return value === 'Sprout' || value === 'Bud' || value === 'Bloom';
}

function isPersonality(value: unknown): value is CompanionPersonality {
    return typeof value === 'string' && ['Curious', 'Playful', 'Brave', 'Shy'].includes(value);
}

function isCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maxCount;
}

function isAffection(value: unknown): value is CompanionAffection {
    return !!value && typeof value === 'object' && Object.keys(value).length === 3 &&
        'Greet' in value && isCount(value.Greet) &&
        'Pet' in value && isCount(value.Pet) &&
        'Play' in value && isCount(value.Play);
}

const worldExtent = Math.max(...sizes) / 2;

function isCoordinate(value: unknown): value is number {
    return typeof value === 'number' && Math.abs(value) <= worldExtent;
}

function isOuting(value: unknown): value is CompanionOuting {
    if (!value || typeof value !== 'object' || !('paused' in value) || typeof value.paused !== 'boolean') {
        return false;
    }
    const count = Object.keys(value).length;
    return 'post' in value
        ? count === 2 && isId(value.post)
        : count === 3 && 'x' in value && isCoordinate(value.x) && 'z' in value && isCoordinate(value.z);
}

function validGame(game: unknown) {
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

function decodeBond(value: unknown): CompanionBond | undefined {
    if (!value || typeof value !== 'object') {
        return;
    }
    // Recover independent memories on read only. Reject malformed edits in full.
    const bond = { ...value };
    if ('withoutWings' in bond && bond.withoutWings !== true) {
        delete bond.withoutWings;
    }
    if ('game' in bond && !validGame(bond.game)) {
        delete bond.game;
    }
    if ('met' in bond) {
        if (Array.isArray(bond.met)) {
            bond.met = bond.met.filter((id) => typeof id === 'string');
        }
        else {
            delete bond.met;
        }
    }
    if ('discoveries' in bond && !areDiscoveries(bond.discoveries)) {
        delete bond.discoveries;
    }
    if (!isTrickBook(bond)) {
        if ('trickPreference' in bond) {
            delete bond.trickPreference;
        }
        if ('tricks' in bond && !areTricks(bond.tricks)) {
            delete bond.tricks;
        }
    }
    if ('house' in bond) {
        if (isHouse(bond.house)) {
            bond.house = checkSouvenir(bond.house, bond);
        }
        else {
            delete bond.house;
        }
    }
    if ('garden' in bond && !isGarden(bond.garden)) {
        delete bond.garden;
    }
    if ('outing' in bond && !isOuting(bond.outing)) {
        delete bond.outing;
    }
    if ('personality' in bond && !isPersonality(bond.personality)) {
        delete bond.personality;
    }
    if ('growing' in bond && typeof bond.growing !== 'boolean') {
        delete bond.growing;
    }
    if ('affection' in bond && !isAffection(bond.affection)) {
        delete bond.affection;
    }
    return isBond(bond) ? bond : undefined;
}

export function companionId(bond: CompanionBond) {
    return bond.world + ':' + bond.object;
}

export function friendPair(a: string, b: string) {
    return a < b ? a + '/' + b : b + '/' + a;
}

export function cleanIntroductions({ bond, friends }: CompanionChoice.Roster): CompanionChoice.Roster {
    if (!bond) {
        return { bond, friends };
    }
    const known = new Set([bond, ...friends].map(companionId));
    const pairs = new Set<string>();
    function clean(entry: CompanionBond) {
        const { game, ...other } = entry;
        if (game && !known.has(game.world + ':' + game.peer)) {
            entry = other;
        }
        if (!entry.met) {
            return entry;
        }
        const { met, ...memories } = entry;
        const self = companionId(entry);
        const peers = met.filter((peer) => {
            const pair = friendPair(self, peer);
            if (self === peer || !known.has(peer) || pairs.has(pair)) {
                return false;
            }
            pairs.add(pair);
            return true;
        });
        return peers.length ? { ...memories, met: peers } : memories;
    }
    return { bond: clean(bond), friends: friends.map(clean) };
}

export function decodeStoredBond(value: unknown): CompanionChoice.Roster {
    if (!value || typeof value !== 'object' || !('friends' in value)) {
        return cleanIntroductions({ bond: decodeBond(value), friends: [] });
    }
    const { friends: saved, ...active } = value;
    let bond = decodeBond(active);
    const seen = new Set(bond ? [companionId(bond)] : []);
    const friends: CompanionBond[] = [];
    if (Array.isArray(saved)) {
        for (const entry of saved) {
            const friend = decodeBond(entry);
            if (!friend || seen.has(companionId(friend))) {
                continue;
            }
            seen.add(companionId(friend));
            const resting = { ...friend, travelling: false };
            if (bond) {
                friends.push(resting);
            }
            else {
                bond = resting;
            }
        }
    }
    return cleanIntroductions({ bond, friends });
}
