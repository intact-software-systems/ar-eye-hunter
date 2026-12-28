import {
    areDiscoveries,
    checkSouvenir,
    isGarden,
    isHouse
} from './bonds/home-memories.ts';
import { cleanIntroductions, companionId } from './bonds/introductions.ts';
import {
    isAffection,
    isBond,
    isOuting,
    isPersonality,
    validGame
} from './bonds/is-bond.ts';
import { areTricks, isTrickBook } from './bonds/trick-book.ts';
import type { CompanionBond, CompanionChoice } from './companion-choice.ts';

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
