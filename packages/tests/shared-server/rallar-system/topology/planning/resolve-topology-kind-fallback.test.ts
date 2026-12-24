import { resolveTopologyKindFallback } from '@shared-server/rallar-system/topology/planning/resolve-topology-kind-fallback.ts';
import type { EffectiveGroupTopologyConfig } from '@shared/api/graph-topology-management-types.ts';
import { describe, expect, it } from 'vitest';

import { computeRtcTopologyFixturePlan, createRtcTopologyFixtureGroup } from './rtc-topology-planning-fixtures.ts';

const DEFAULTS: EffectiveGroupTopologyConfig = {
    topologyKind: 'auto',
    degreeLimit: 5,
    treeMinSize: 5,
    meshMinSize: 16,
    meshParamK: 2
};
const STAR = { ...DEFAULTS, topologyKind: 'star' } as const;
const TREE_FALLBACK = { reason: 'star-exceeds-degree-limit', plannedKind: 'tree' };
const MESH_FALLBACK = { reason: 'star-exceeds-degree-limit', plannedKind: 'mesh' };

describe('the reason a room has another layout than the star it asks for', () => {
    it.each([
        { room: 'a star room', config: STAR, size: 6, expected: null },
        { room: 'a star room', config: STAR, size: 7, expected: TREE_FALLBACK },
        { room: 'a star room', config: STAR, size: 16, expected: MESH_FALLBACK },
        { room: 'a room with trees from 8', config: { ...DEFAULTS, treeMinSize: 8 }, size: 7, expected: TREE_FALLBACK },
        { room: 'a room with trees from 8', config: { ...DEFAULTS, treeMinSize: 8 }, size: 8, expected: null },
        { room: 'a room with the defaults', config: DEFAULTS, size: 7, expected: null },
        { room: 'a tree room', config: { ...DEFAULTS, topologyKind: 'tree' } as const, size: 7, expected: null }
    ])('is $expected.plannedKind for $room of $size', ({ config, size, expected }) => {
        const { snapshot } = computeRtcTopologyFixturePlan({
            options: config,
            group: createRtcTopologyFixtureGroup(size),
            previous: undefined
        });

        expect(resolveTopologyKindFallback(snapshot, config)).toEqual(expected);
    });

    it('is absent for a removed layout', () => {
        const { snapshot } = computeRtcTopologyFixturePlan({
            options: STAR,
            group: createRtcTopologyFixtureGroup(7),
            previous: undefined
        });

        expect(resolveTopologyKindFallback({ ...snapshot, state: 'removed' }, STAR)).toBeNull();
    });
});
