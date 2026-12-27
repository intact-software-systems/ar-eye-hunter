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
import { toHetznerRunManifestPrincipalAgentIds } from '../../../scripts/hosted-rallar/actions/resolve-hetzner-run-manifest-principals.mjs';
import { expectAdmittedRecipe } from '../shared-test/alm-publication-workload/publication-workload-test-point.ts';
import {
    materializeCommittedHetznerManifest,
    MATERIALIZED_MANIFEST_PATH,
    toDecodedHetznerManifest,
    type HetznerManifestTestMaterializationInput
} from './hetzner-manifest-test-materialization.ts';

interface MaterializeShape extends Pick<HetznerManifestTestMaterializationInput, 'agentSource' | 'operatorPhase' | 'roomId'> {
    readonly name: string;
}

const STRETCH = PUBLICATION_WORKLOAD_HOSTED_POINTS.find(({ point }) => point.name === 'stretch-rung-rtc')!;
const FIRST_RUNG = PUBLICATION_WORKLOAD_HOSTED_POINTS.find(({ point }) => point.name === 'first-rung-rtc')!;
const ENTRY = createHetznerDistributedManifestCatalog().find(({ filePath }) => filePath === STRETCH.filePath)!;
const MATERIALIZE_SHAPES: readonly MaterializeShape[] = [
    { name: 'the Hetzner runner\'s run', agentSource: 'hetzner', operatorPhase: 'full', roomId: '' },
    { name: 'an external prepare', agentSource: 'external', operatorPhase: 'prepare', roomId: '' },
    { name: 'the GitHub Free run in its own room', agentSource: 'external', operatorPhase: 'run', roomId: 'stretch-rung-run-room' }
];

describe('the stretch rung\'s hosted manifest', () => {
    // D643. The rate, the window and the payload of a room are the first rung's, which D1144 rules.
    it('is the first rung\'s steady rtc point in five rooms of ten, each with one publisher', () => {
        const { groups, participantCount, ...perRoom } = STRETCH.point.parameters;
        const { groups: _oneRoom, participantCount: _fifteen, ...firstRung } = FIRST_RUNG.point.parameters;
        const plan = computePublicationWorkloadPlan(STRETCH.point.parameters);

        expect(path.basename(STRETCH.filePath)).toBe('34-publication-workload-rtc-five-rooms-50-agent-5m-2hz.json');
        expect(perRoom).toEqual(firstRung);
        expect(participantCount).toBe(10);
        expect(groups.map(({ groupId }) => groupId)).toEqual([
            'hetzner-headless-room',
            'hetzner-headless-room-2',
            'hetzner-headless-room-3',
            'hetzner-headless-room-4',
            'hetzner-headless-room-5'
        ]);
        expect([plan.agentCount, plan.frameCount, plan.stableSubscriberCount, plan.minExpectedInboundMessages]).toEqual([50, 600, 9, 570]);
    });

    it('is checked for the tree the API\'s defaults plan for a room of ten', () => {
        const { treeMinSize, meshMinSize } = resolveDefaultGroupTopologyConfig();

        expect(resolveTopologyKindWithHysteresis({
            activeSize: 10,
            treeMinSize,
            meshMinSize,
            meshExitWidth: DEFAULT_MESH_EXIT_WIDTH,
            treeExitWidth: DEFAULT_TREE_EXIT_WIDTH,
            previousKind: undefined
        })).toBe('tree');
        const layoutChecks = ENTRY.manifest.recipes.flatMap((selection) =>
            (selection.recipe?.commands ?? [])
                .filter((command) => command.commandId === 'publication-workload-publisher-assert-topology-layout')
                .map((command) => [selection.recipeId, 'expected' in command && command.expected])
        );
        expect(layoutChecks).toEqual([1, 2, 3, 4, 5].map((room) => [`publication-workload-room-${room}-publisher`, 'tree']));
    });

    it('runs ten recipes on fifty agents, ten in a row to each room, and names the four rooms after its group', () => {
        const { manifest } = ENTRY;

        expect(ENTRY.agentCount).toBe(50);
        expect(manifest.targetPolicy).toEqual({
            mode: 'role-map',
            expectedParticipantCount: 50,
            roles: Object.fromEntries([1, 2, 3, 4, 5].flatMap((room) => {
                const agentIds = Array.from({ length: 10 }, (_, index) => `controller-${String((room - 1) * 10 + index + 1).padStart(2, '0')}`);
                return [
                    [`publication-workload-room-${room}-publisher`, agentIds.slice(0, 1)],
                    [`publication-workload-room-${room}-subscriber`, agentIds.slice(1)]
                ];
            }))
        });
        expect(manifest.metadata).toMatchObject({
            point: 'stretch-rung-rtc',
            furtherRooms: ['hetzner-headless-room-2', 'hetzner-headless-room-3', 'hetzner-headless-room-4', 'hetzner-headless-room-5']
        });
        expect(manifest.metadata.apiReplicaFault).toBeUndefined();
        expect(manifest.metadata.rtcTopologyEnv).toBeUndefined();
        expect(toHetznerRunManifestPrincipalAgentIds(manifest)).toEqual([]);
    });

    it('is the only hosted manifest that names further rooms', () => {
        const several = createHetznerDistributedManifestCatalog().filter(({ manifest }) => 'furtherRooms' in manifest.metadata);

        expect(several.map(({ filePath }) => filePath)).toEqual([STRETCH.filePath]);
    });

    // `.github/workflows/github-free-distributed-recipe.yml` gives the job that runs the agents `timeout-minutes: 75`.
    it('recommends a terminal timeout inside the 75-minute agent job of the GitHub Free flow', () => {
        expect(ENTRY.manifest.metadata.recommendedTerminalTimeoutSeconds).toBeLessThan(75 * 60);
    });

    it.each(MATERIALIZE_SHAPES)('materializes for $name, each owner reading the topology of its own room of the run', async ({ name: _name, ...run }) => {
        const { outcome, writtenTextByPath } = await materializeCommittedHetznerManifest({
            ...run,
            filePath: STRETCH.filePath,
            principalsText: undefined
        });
        expect(outcome.left).toBeUndefined();
        const { groupId } = outcome.right!.effectiveGroupRef;
        const manifest = toDecodedHetznerManifest(writtenTextByPath.get(MATERIALIZED_MANIFEST_PATH)!);
        const topologyReads = manifest.recipes.flatMap((selection) =>
            (selection.recipe?.commands ?? []).flatMap((command) =>
                command.kind === 'http.request' && command.commandId?.endsWith('-topology-view') ? [command.request.path] : []
            )
        );

        expect(topologyReads).toEqual(
            ['', '-2', '-3', '-4', '-5'].map((suffix) => `/api/state/apps/rallar-server/workspaces/default/groups/${groupId}${suffix}/topology`)
        );
        for (const { recipe } of manifest.recipes) {
            expectAdmittedRecipe(recipe!);
        }
    });
});
