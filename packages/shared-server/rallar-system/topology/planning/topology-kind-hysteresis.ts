import type { GroupTopologyKindSetting } from '@shared/api/graph-topology-management-types.ts';
import type { RallarRtcTopologyKind } from '@shared/api/overlay-topology.ts';

export const DEFAULT_MESH_EXIT_WIDTH = 4;
export const DEFAULT_TREE_EXIT_WIDTH = 0;

export interface ResolveTopologyKindInput {
    readonly activeSize: number;
    readonly treeMinSize: number;
    readonly meshMinSize: number;
    readonly meshExitWidth: number;
    readonly treeExitWidth: number;
    readonly previousKind: RallarRtcTopologyKind | undefined;
}

export interface ResolveConfiguredTopologyKindInput extends ResolveTopologyKindInput {
    /** The kind the room's configuration names; `auto` or none leaves the choice to the room's size. */
    readonly configuredKind: GroupTopologyKindSetting | undefined;
    readonly degreeLimit: number;
}

/** A star links every member to every other, so it fits while those links stay within the limit. */
export function isStarWithinDegreeLimit(activeSize: number, degreeLimit: number): boolean {
    return activeSize - 1 <= degreeLimit;
}

/**
 * The configured kind, or the kind for the room's size. A star that does not fit the degree limit is a layout no
 * validation accepts and would leave the room without one, so such a room is planned by its size, as a tree at least.
 */
export function resolveConfiguredTopologyKind(input: ResolveConfiguredTopologyKindInput): RallarRtcTopologyKind {
    const { configuredKind } = input;
    const starFits = isStarWithinDegreeLimit(input.activeSize, input.degreeLimit);
    if (configuredKind === 'tree' || configuredKind === 'mesh' || (configuredKind === 'star' && starFits)) {
        return configuredKind;
    }
    const kindForSize = resolveTopologyKindWithHysteresis(input);
    return kindForSize === 'star' && !starFits ? 'tree' : kindForSize;
}

/**
 * Kind selection with hysteresis. Entry thresholds are the group's effective
 * `treeMinSize`/`meshMinSize`; exits sit a configured band WIDTH below their
 * entry (never an absolute size, so per-group config patches cannot invert
 * the band). Upgrades follow the entry thresholds immediately; a kind only
 * downgrades once the size falls below its exit, so a group oscillating
 * around a boundary keeps its kind instead of flapping tree<->mesh.
 */
export function resolveTopologyKindWithHysteresis(
    input: ResolveTopologyKindInput
): RallarRtcTopologyKind {
    const entryKind = input.activeSize >= input.meshMinSize
        ? 'mesh'
        : input.activeSize >= input.treeMinSize
        ? 'tree'
        : 'star';
    if (input.previousKind === undefined || entryKind === input.previousKind) {
        return entryKind;
    }
    if (input.previousKind === 'mesh') {
        const meshExitSize = Math.max(input.treeMinSize, input.meshMinSize - input.meshExitWidth);
        if (input.activeSize >= meshExitSize) {
            return 'mesh';
        }
        return entryKind;
    }
    if (input.previousKind === 'tree' && entryKind === 'star') {
        const treeExitSize = Math.max(2, input.treeMinSize - input.treeExitWidth);
        if (input.activeSize >= treeExitSize) {
            return 'tree';
        }
    }
    return entryKind;
}
