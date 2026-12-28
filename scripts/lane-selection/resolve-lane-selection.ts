import { isBuildAffectingPath } from '../validation-evidence/build-affecting-tree.mjs';
import { ALWAYS_RUN_LANES, LANES, LANES_BY_CHANGED_PATH, type Lane } from './lanes-by-changed-path.ts';

interface DecidingPath {
    readonly path: string;
    /** The lanes this path asks for, beside those that always run. */
    readonly lanes: readonly Lane[] | 'every lane';
}

export interface LaneSelection {
    readonly lanes: readonly Lane[];
    readonly decidingPaths: readonly DecidingPath[];
}

/** The lanes that any of the changed paths can change. No changed path says nothing, so then every lane runs. */
export function resolveLaneSelection(changedPaths: readonly string[]): LaneSelection {
    const decidingPaths = changedPaths.map((path) => ({ path, lanes: resolvePathLanes(path) }));
    if (decidingPaths.length === 0) {
        return { lanes: LANES, decidingPaths };
    }
    const selected = new Set<Lane>([
        ...ALWAYS_RUN_LANES,
        ...decidingPaths.flatMap(({ lanes }) => lanes === 'every lane' ? LANES : lanes)
    ]);
    return { lanes: LANES.filter((lane) => selected.has(lane)), decidingPaths };
}

function resolvePathLanes(path: string): DecidingPath['lanes'] {
    // A document that no build and no test beside the documentation lane reads. The digest of reused evidence leaves it out too.
    if (/\.mdx?$/u.test(path) && !isBuildAffectingPath(path)) {
        return [];
    }
    return LANES_BY_CHANGED_PATH.find((row) => row.paths.some((pattern) => pattern.test(path)))?.lanes ?? 'every lane';
}
