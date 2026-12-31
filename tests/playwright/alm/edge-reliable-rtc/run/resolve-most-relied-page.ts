/** Whom each page of a tree has a link to, by name, as the pages themselves state it. */
export type EdgeTrialLinks = Readonly<Record<string, readonly string[]>>;

export interface EdgeTrialReliedPage {
    readonly name: string;
    /** Pairs of other pages whose way through the tree leads over this page, of all such pairs. */
    readonly shareOfPairs: number;
}

/**
 * The page the most pairs of others rely on to reach each other: the same place in any tree, whichever page has it.
 * The first of equals by name.
 */
export function resolveMostReliedPage(links: EdgeTrialLinks): EdgeTrialReliedPage {
    const relied = Object.keys(links).toSorted().map((name) => ({
        name,
        shareOfPairs: computeShareOfPairs(links, name)
    }));
    return relied.reduce((most, page) => page.shareOfPairs > most.shareOfPairs ? page : most);
}

function computeShareOfPairs(links: EdgeTrialLinks, name: string): number {
    const others = Object.keys(links).filter((other) => other !== name);
    const pairs = others.length * (others.length - 1);
    const seen = new Set([name]);
    let joinedWithout = 0;
    for (const other of others) {
        if (!seen.has(other)) {
            const size = countReached(links, other, seen);
            joinedWithout += size * (size - 1);
        }
    }
    return (pairs - joinedWithout) / pairs;
}

function countReached(links: EdgeTrialLinks, from: string, seen: Set<string>): number {
    seen.add(from);
    const open = [from];
    let size = 0;
    for (let name = open.pop(); name !== undefined; name = open.pop()) {
        size += 1;
        for (const next of (links[name] ?? []).filter((each) => !seen.has(each))) {
            seen.add(next);
            open.push(next);
        }
    }
    return size;
}
