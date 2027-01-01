import { applyPatch, withOwnIndex, type Git, type WayTreeRules } from './way-trees.ts';

export interface LineCount {
    readonly added: number;
    readonly removed: number;
}

/** What a changed file is for. `other` is named, so that nothing is left out unseen. */
export type LineKind = 'product' | 'tests' | 'docs' | 'other';

export interface WayLines {
    /** The whole way, or one of its patches by its path. */
    readonly of: string;
    readonly countByKind: Readonly<Partial<Record<LineKind, LineCount>>>;
}

const DOCS = /\.md$|^docs\/|^plans\//;
/** The black-box app and its runner are test tools, as the Playwright files are. */
const TESTS =
    /\.test\.ts$|^tests\/|^packages\/tests\/|^packages\/shared-test\/|^apps\/rallar-black-box|^apps\/[^/]+\/tests?\//;
const PRODUCT = /^apps\/|^packages\/[^/]+\//;

/** One list of paths for every way, whether it is a patch or a branch. */
export function toLineKind(path: string): LineKind {
    if (DOCS.test(path)) {
        return 'docs';
    }
    return TESTS.test(path) ? 'tests' : PRODUCT.test(path) ? 'product' : 'other';
}

/** Against `main` of `rules`: the way's patches one by one and together. T changes nothing. */
export async function computePatchedWayLines(
    { repository, commit, rules }: {
        readonly repository: string;
        readonly commit: string;
        readonly rules: WayTreeRules;
    },
    patchPaths: readonly string[]
): Promise<readonly WayLines[]> {
    return await withOwnIndex(repository, async (git) => {
        await git(['read-tree', rules.mainCommit]);
        const lines: WayLines[] = [];
        let before = rules.mainCommit;
        for (const patchPath of patchPaths) {
            await applyPatch(git, commit, patchPath);
            const after = await git(['write-tree']);
            lines.push({ of: patchPath, countByKind: await readLineCounts(git, before, after) });
            before = after;
        }
        return [...lines, { of: 'way', countByKind: await readLineCounts(git, rules.mainCommit, before) }];
    });
}

export async function readLineCounts(git: Git, before: string, after: string): Promise<WayLines['countByKind']> {
    const numbers = await git(['diff', '--numstat', '--no-renames', before, after]);
    const files = numbers.split('\n').filter((line) => line !== '').map((line) => {
        const [added, removed, path] = line.split('\t');
        // A binary file has a dash in place of both.
        return { kind: toLineKind(path!), added: Number(added) || 0, removed: Number(removed) || 0 };
    });
    return Object.fromEntries(
        [...Map.groupBy(files, ({ kind }) => kind)].map(([kind, all]) => [kind, {
            added: all.reduce((sum, { added }) => sum + added, 0),
            removed: all.reduce((sum, { removed }) => sum + removed, 0)
        }])
    );
}
