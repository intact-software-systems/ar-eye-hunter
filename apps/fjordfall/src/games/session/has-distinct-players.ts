export function hasDistinctPlayers(switches: ReadonlyMap<string, string[]>) {
    const assigned = new Map<string, string>();
    // A player on two pads can move to the other assignment if someone else covers the first.
    const cover = (pad: string, visited: Set<string>): boolean => {
        for (const player of switches.get(pad)!) {
            if (visited.has(player)) {
                continue;
            }
            visited.add(player);
            const previous = assigned.get(player);
            if (previous === undefined || cover(previous, visited)) {
                assigned.set(player, pad);
                return true;
            }
        }
        return false;
    };
    for (const pad of switches.keys()) {
        if (!cover(pad, new Set())) {
            return false;
        }
    }
    return true;
}
