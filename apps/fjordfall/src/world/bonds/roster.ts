import type { CompanionBond, CompanionChoice } from '../companion-choice.ts';
import { clearTrickPreference } from '../trick-preference.ts';
import { cleanIntroductions, companionId } from './introductions.ts';

// A new trick book and its preference are one memory. An unseen favourite belongs to the old book.
function remember(previous: CompanionBond | undefined, next: CompanionBond) {
    const memories = previous && next.tricks ? clearTrickPreference(previous) : previous;
    if (memories?.discoveries && next.discoveries) {
        return { ...memories, ...next, discoveries: [...new Set([...memories.discoveries, ...next.discoveries])] };
    }
    return { ...memories, ...next };
}

export function select(
    { bond, friends }: CompanionChoice.Roster,
    next: CompanionBond | undefined
): CompanionChoice.Roster {
    if (!next) {
        return cleanIntroductions({ bond: friends[0], friends: friends.slice(1) });
    }
    const id = companionId(next);
    if (!bond || companionId(bond) === id) {
        return { bond: next, friends };
    }
    const previous = friends.find((friend) => companionId(friend) === id);
    return {
        bond: remember(previous, next),
        friends: [{ ...bond, travelling: false }, ...friends.filter((friend) => friend !== previous)]
    };
}

// Before the first successful read, the player can only edit memories they can see.
// Keep unseen fields, while honouring any explicit removals made during that time.
export function restore(saved: CompanionChoice.Roster, local: CompanionChoice.Roster, forgotten: ReadonlySet<string>) {
    if (!saved.bond || (!local.bond && !forgotten.size)) {
        return saved.bond ? saved : local;
    }
    const unseen = new Map<string, CompanionBond>();
    for (const entry of [saved.bond, ...saved.friends]) {
        const id = companionId(entry);
        if (!forgotten.has(id)) {
            const met = entry.met?.filter((peer) => !forgotten.has(peer));
            unseen.set(id, met ? { ...entry, met } : entry);
        }
    }
    function merge(entry: CompanionBond) {
        const id = companionId(entry);
        const previous = unseen.get(id);
        unseen.delete(id);
        const merged = remember(previous, entry);
        return previous?.met && entry.met ? { ...merged, met: [...previous.met, ...entry.met] } : merged;
    }
    const bond = local.bond && merge(local.bond);
    const friends = local.friends.map(merge);
    for (const entry of unseen.values()) {
        friends.push({ ...entry, travelling: false });
    }
    return cleanIntroductions({ bond: bond ?? friends.shift(), friends });
}
