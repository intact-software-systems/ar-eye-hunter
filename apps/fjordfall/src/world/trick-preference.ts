import { haveMet, type CompanionBond, type CompanionTrick } from './companion-choice.ts';

export interface TrickPreference {
    readonly last: string;
    readonly favourite?: string;
}

// A second consecutive choice replaces the favourite. No scores, timing window or growing history.
export function chooseTrick(bond: CompanionBond, name: string): CompanionBond {
    const previous = bond.trickPreference;
    if (previous?.last === name && previous.favourite === name) {
        return bond;
    }
    const favourite = previous?.last === name ? name : previous?.favourite;
    return { ...bond, trickPreference: favourite ? { last: name, favourite } : { last: name } };
}

export function clearTrickPreference({ trickPreference, ...bond }: CompanionBond): CompanionBond {
    return bond;
}

export function forgetTrick(bond: CompanionBond, name: string): CompanionBond {
    const tricks = bond.tricks?.filter((trick) => trick.name !== name) ?? [];
    const next = { ...clearTrickPreference(bond), tricks };
    const memory = bond.trickPreference;
    if (!memory) {
        return next;
    }
    const favourite = memory.favourite === name ? undefined : memory.favourite;
    const last = memory.last === name ? favourite : memory.last;
    if (!last) {
        return next;
    }
    return { ...next, trickPreference: favourite ? { last, favourite } : { last } };
}

export interface FavouriteExchange {
    readonly echo?: boolean;
    readonly duet?: boolean;
    readonly resident: boolean;
    readonly trick: CompanionTrick;
}

export function favouriteExchange(guest: CompanionBond, resident: CompanionBond): FavouriteExchange | undefined {
    if (!haveMet(guest, resident)) {
        return;
    }
    for (const friend of [guest, resident]) {
        const trick = friend.tricks?.find((entry) => entry.name === friend.trickPreference?.favourite);
        if (trick) {
            return { resident: friend === resident, trick };
        }
    }
}
