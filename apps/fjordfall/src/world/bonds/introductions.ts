import { type CompanionBond, type CompanionChoice } from '../companion-choice.ts';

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
