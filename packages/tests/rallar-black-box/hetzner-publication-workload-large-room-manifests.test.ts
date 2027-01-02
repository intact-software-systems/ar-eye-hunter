import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { resolveDefaultGroupTopologyConfig } from '@shared-server/rallar-system/topology/config/group-topology-config.ts';
import {
    DEFAULT_MESH_EXIT_WIDTH,
    DEFAULT_TREE_EXIT_WIDTH,
    resolveTopologyKindWithHysteresis
} from '@shared-server/rallar-system/topology/planning/topology-kind-hysteresis.ts';
import { computePublicationWorkloadPlan } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/compute-publication-workload-plan.ts';

import { createHetznerDistributedManifestCatalog } from '../../../apps/rallar-black-box/src/create-hetzner-distributed-manifest-catalog.ts';
import { PUBLICATION_WORKLOAD_HOSTED_POINTS } from '../../../apps/rallar-black-box/src/hetzner/publication-workload-manifest-entries.ts';
import { expectAdmittedRecipe } from '../shared-test/alm-publication-workload/publication-workload-test-point.ts';
import { materializeCommittedHetznerManifest, MATERIALIZED_MANIFEST_PATH, toDecodedHetznerManifest } from './hetzner-manifest-test-materialization.ts';

const FIRST_RUNG_WS = PUBLICATION_WORKLOAD_HOSTED_POINTS.find(({ point }) => point.name === 'first-rung-ws')!;
const LARGE_ROOMS = [
    { size: 50, spreadSeconds: 36, file: '35-publication-workload-ws-50-agent-5m-2hz.json' },
    { size: 75, spreadSeconds: 48, file: '36-publication-workload-ws-75-agent-5m-2hz.json' },
    { size: 100, spreadSeconds: 72, file: '37-publication-workload-ws-100-agent-5m-2hz.json' }
].map(({ size, spreadSeconds, file }) => ({
    size,
    spreadSeconds,
    hosted: PUBLICATION_WORKLOAD_HOSTED_POINTS.find(({ filePath }) => path.basename(filePath) === file)!,
    entry: createHetznerDistributedManifestCatalog().find(({ filePath }) => path.basename(filePath) === file)!
}));

describe.each(LARGE_ROOMS)('the hosted manifest of one ws room of $size', ({ size, spreadSeconds, hosted, entry }) => {
    it('is the first rung\'s steady ws point with only the room\'s size, its layout and its subscribers\' arrival changed', () => {
        const { participantCount, topology, arrival, ...rest } = hosted.point.parameters;
        const { participantCount: _fifteen, topology: firstTopology, arrival: _together, ...firstRung } = FIRST_RUNG_WS.point.parameters;
        const plan = computePublicationWorkloadPlan(hosted.point.parameters);

        expect(rest).toEqual(firstRung);
        expect(participantCount).toBe(size);
        expect(topology).toEqual({ ...firstTopology, layout: 'mesh' });
        expect(arrival).toEqual({ kind: 'waves', size: 15, intervalMs: 12_000, roomJoinAttempts: 4 });
        expect([plan.agentCount, plan.frameCount, plan.stableSubscriberCount]).toEqual([size, 600, size - 1]);
    });

    it('says how its subscribers arrive, how much longer the run waits for them, and that a join is asked again', () => {
        expect(entry.manifest.description).toContain('15 at a time, 12 s apart');
        expect(entry.manifest.description).toContain(`all to be connected is ${spreadSeconds} s longer`);
        expect(entry.manifest.description).toContain('4 times in all at most');
    });

    it('is checked for the layout the API\'s defaults plan for a room of this size', () => {
        const { treeMinSize, meshMinSize } = resolveDefaultGroupTopologyConfig();

        expect(resolveTopologyKindWithHysteresis({
            activeSize: size,
            treeMinSize,
            meshMinSize,
            meshExitWidth: DEFAULT_MESH_EXIT_WIDTH,
            treeExitWidth: DEFAULT_TREE_EXIT_WIDTH,
            previousKind: undefined
        })).toBe('mesh');
    });

    // `.github/workflows/github-free-distributed-recipe.yml` gives the job that runs the agents `timeout-minutes: 75`.
    // The recommended time does not hold the job's set-up. With set-up and the wait for all agents, 100 agents come to about
    // 4,617 s, 117 s over the job's 4,500 s. That matters only for a run that hangs until its time is over.
    it('recommends a terminal timeout inside the 75-minute agent job of the GitHub Free flow', () => {
        expect(entry.manifest.metadata.recommendedTerminalTimeoutSeconds).toBeLessThan(75 * 60);
    });

    it('materializes for the GitHub Free run with every agent in one role and recipes the control server admits', async () => {
        const { outcome, writtenTextByPath } = await materializeCommittedHetznerManifest({
            filePath: hosted.filePath,
            agentSource: 'external',
            operatorPhase: 'run',
            roomId: 'large-room-run',
            principalsText: undefined
        });
        expect(outcome.left).toBeUndefined();
        const manifest = toDecodedHetznerManifest(writtenTextByPath.get(MATERIALIZED_MANIFEST_PATH)!);
        const { targetPolicy } = manifest;

        expect(targetPolicy.expectedParticipantCount).toBe(size);
        expect(targetPolicy.mode === 'role-map' && Object.values(targetPolicy.roles).flat()).toEqual(
            Array.from({ length: size }, (_value, index) => `controller-${String(index + 1).padStart(2, '0')}`)
        );
        expect(manifest.recipes).toHaveLength(1 + Math.ceil((size - 1) / 15));
        for (const { recipe } of manifest.recipes) {
            expectAdmittedRecipe(recipe!);
        }
    });
});
