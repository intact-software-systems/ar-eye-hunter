import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { resolveDefaultGroupTopologyConfig } from '@shared-server/rallar-system/topology/config/group-topology-config.ts';
import {
    DEFAULT_MESH_EXIT_WIDTH,
    DEFAULT_TREE_EXIT_WIDTH,
    resolveTopologyKindWithHysteresis
} from '@shared-server/rallar-system/topology/planning/topology-kind-hysteresis.ts';
import { ALM_CONFORMANCE_CARRIERS } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import { computePublicationWorkloadPlan } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/compute-publication-workload-plan.ts';
import type { RallarBlackBoxDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run.ts';
import type { RallarBlackBoxTestRecipe } from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';

import apiDefaults from '../../../apps/api-v1/resources/configuration/defaults-config.json' with { type: 'json' };
import { createHetznerDistributedManifestCatalog } from '../../../apps/rallar-black-box/src/create-hetzner-distributed-manifest-catalog.ts';
import {
    PUBLICATION_WORKLOAD_API_DEFAULT_TOPOLOGY_CONFIG,
    PUBLICATION_WORKLOAD_HOSTED_POINTS,
    type PublicationWorkloadHostedPoint
} from '../../../apps/rallar-black-box/src/hetzner/publication-workload-manifest-entries.ts';
import { toHetznerRunManifestPrincipalAgentIds } from '../../../scripts/hosted-rallar/actions/resolve-hetzner-run-manifest-principals.mjs';
import { toNestedCommands } from '../shared-test/to-nested-commands.ts';
import {
    materializeCommittedHetznerManifest,
    MATERIALIZED_MANIFEST_PATH,
    toDecodedHetznerManifest,
    type HetznerManifestTestMaterializationInput
} from './hetzner-manifest-test-materialization.ts';

interface MaterializeShape extends Pick<HetznerManifestTestMaterializationInput, 'agentSource' | 'operatorPhase' | 'roomId'> {
    readonly name: string;
}

const MANIFEST_DIRECTORY = 'apps/rallar-black-box/manifests/hetzner';
const RUNG: readonly PublicationWorkloadHostedPoint[] = PUBLICATION_WORKLOAD_HOSTED_POINTS
    .filter(({ point }) => point.name.startsWith('first-rung-'));
const AGENT_IDS = Array.from({ length: 15 }, (_value, index) => `controller-${String(index + 1).padStart(2, '0')}`);
const RUN_ROOM_ID = 'first-rung-run-room';
/** The runner's own run, a prepare phase, and the GitHub Free flow's run in the room its dispatch names. */
const MATERIALIZE_SHAPES: readonly MaterializeShape[] = [
    { name: 'the Hetzner runner\'s run', agentSource: 'hetzner', operatorPhase: 'full', roomId: '' },
    { name: 'an external prepare', agentSource: 'external', operatorPhase: 'prepare', roomId: '' },
    { name: 'the GitHub Free run in its own room', agentSource: 'external', operatorPhase: 'run', roomId: RUN_ROOM_ID }
];

function toCatalogManifest(hosted: PublicationWorkloadHostedPoint): RallarBlackBoxDistributedRunManifest {
    const entry = createHetznerDistributedManifestCatalog().find(({ filePath }) => filePath === hosted.filePath);
    if (entry === undefined) {
        throw new Error(`The catalogue holds no entry at ${hosted.filePath}.`);
    }
    return entry.manifest;
}

function toOwnerRecipe(manifest: RallarBlackBoxDistributedRunManifest): RallarBlackBoxTestRecipe {
    return manifest.recipes.find((selection) => selection.recipeId === 'publication-workload-room-1-publisher')!.recipe!;
}

describe('the first rung\'s hosted points', () => {
    it('is steady state and a tenth seeded loss on each of the three carriers, rtc first, then a stopped replica on the two rtc ones, numbered after manifest 25', () => {
        expect(RUNG.map(({ filePath, point }) => ({
            file: path.basename(filePath),
            name: point.name,
            carrier: point.parameters.carrier,
            loss: point.parameters.loss
        }))).toEqual([
            { file: '26-publication-workload-rtc-15-agent-5m-2hz.json', name: 'first-rung-rtc', carrier: 'rtc', loss: { kind: 'none' } },
            { file: '27-publication-workload-ws-15-agent-5m-2hz.json', name: 'first-rung-ws', carrier: 'ws', loss: { kind: 'none' } },
            {
                file: '28-publication-workload-rtc-with-ws-fallback-15-agent-5m-2hz.json',
                name: 'first-rung-rtc-with-ws-fallback',
                carrier: 'rtc-with-ws-fallback',
                loss: { kind: 'none' }
            },
            {
                file: '29-publication-workload-rtc-loss-15-agent-5m-2hz.json',
                name: 'first-rung-rtc-loss',
                carrier: 'rtc',
                loss: { kind: 'seeded', ratio: 0.1, seed: 7 }
            },
            {
                file: '30-publication-workload-ws-loss-15-agent-5m-2hz.json',
                name: 'first-rung-ws-loss',
                carrier: 'ws',
                loss: { kind: 'seeded', ratio: 0.1, seed: 7 }
            },
            {
                file: '31-publication-workload-rtc-with-ws-fallback-loss-15-agent-5m-2hz.json',
                name: 'first-rung-rtc-with-ws-fallback-loss',
                carrier: 'rtc-with-ws-fallback',
                loss: { kind: 'seeded', ratio: 0.1, seed: 7 }
            },
            {
                file: '32-publication-workload-rtc-replica-fault-15-agent-5m-2hz.json',
                name: 'first-rung-rtc-replica-fault',
                carrier: 'rtc',
                loss: { kind: 'none' }
            },
            {
                file: '33-publication-workload-rtc-with-ws-fallback-replica-fault-15-agent-5m-2hz.json',
                name: 'first-rung-rtc-with-ws-fallback-replica-fault',
                carrier: 'rtc-with-ws-fallback',
                loss: { kind: 'none' }
            }
        ]);
        expect(RUNG.every(({ filePath }) => path.dirname(filePath) === MANIFEST_DIRECTORY)).toBe(true);
        expect(new Set(RUNG.map(({ point }) => point.parameters.carrier))).toEqual(new Set(ALM_CONFORMANCE_CARRIERS));
    });

    // D1144, rulings 3 and 8; the carriers and the loss legs are the test's above.
    it('holds every point to what was ruled: 15 agents in one room, one publisher every 500 ms for 5 minutes on the room topic, the lane pose\'s payload', () => {
        for (const { point } of RUNG) {
            const { groups, publisherCount, publishIntervalMs, windowMs, topic, payloadBytes } = point.parameters;

            expect({
                agentCount: computePublicationWorkloadPlan(point.parameters).agentCount,
                roomCount: groups.length,
                publisherCount,
                publishIntervalMs,
                windowMs,
                topic,
                payloadBytes
            }, point.name).toEqual({
                agentCount: 15,
                roomCount: 1,
                publisherCount: 1,
                publishIntervalMs: 500,
                windowMs: 300_000,
                topic: { kind: 'room' },
                payloadBytes: 1_524
            });
        }
    });

    // D1144, ruling 6.
    it('states the API\'s own default topology config on every point, under which a room of 15 is planned as a tree', () => {
        const serverDefaults = resolveDefaultGroupTopologyConfig();
        const { topologyKind, degreeLimit, treeMinSize, meshMinSize, meshParamK } = apiDefaults.topology.planning;

        expect(PUBLICATION_WORKLOAD_API_DEFAULT_TOPOLOGY_CONFIG).toEqual(serverDefaults);
        // What the deployed API starts with when no run's key is left on it.
        expect({ topologyKind, degreeLimit, treeMinSize, meshMinSize, meshParamK }).toEqual(serverDefaults);
        expect(serverDefaults.topologyKind).toBe('auto');
        expect(resolveTopologyKindWithHysteresis({
            activeSize: 15,
            treeMinSize: serverDefaults.treeMinSize,
            meshMinSize: serverDefaults.meshMinSize,
            meshExitWidth: DEFAULT_MESH_EXIT_WIDTH,
            treeExitWidth: DEFAULT_TREE_EXIT_WIDTH,
            previousKind: undefined
        })).toBe('tree');
        for (const { point } of RUNG) {
            expect(point.parameters.topology, point.name).toEqual({ kind: 'stated', effective: serverDefaults, layout: 'tree' });
        }
    });

    it('expects 600 frames of a publisher, 570 at each of 14 subscribers, and under the loss 546 over ws with 519 the least', () => {
        expect(RUNG.map(({ point }) => {
            const plan = computePublicationWorkloadPlan(point.parameters);
            return [point.name, plan.frameCount, plan.stableSubscriberCount, plan.expectedInboundMessages, plan.minExpectedInboundMessages];
        })).toEqual([
            ['first-rung-rtc', 600, 14, 600, 570],
            ['first-rung-ws', 600, 14, 600, 570],
            ['first-rung-rtc-with-ws-fallback', 600, 14, 600, 570],
            ['first-rung-rtc-loss', 600, 14, 600, 570],
            ['first-rung-ws-loss', 600, 14, 546, 519],
            ['first-rung-rtc-with-ws-fallback-loss', 600, 14, 600, 570],
            ['first-rung-rtc-replica-fault', 600, 14, 600, 570],
            ['first-rung-rtc-with-ws-fallback-replica-fault', 600, 14, 600, 570]
        ]);
    });
});

describe('the first rung\'s hosted manifests', () => {
    it('sends on each point\'s own carrier and pins no topology on the API', () => {
        for (const hosted of RUNG) {
            const manifest = toCatalogManifest(hosted);
            const { carrier } = hosted.point.parameters;
            const sends = manifest.recipes.flatMap((selection) => toNestedCommands(selection.recipe?.commands ?? []))
                .flatMap((command) => command.kind === 'messages.send' && 'carrier' in command ? [command.carrier] : []);

            expect(sends, hosted.filePath).toEqual([carrier]);
            expect(manifest.metadata.rtcTopologyEnv, hosted.filePath).toBeUndefined();
            expect(manifest.metadata, hosted.filePath).toMatchObject({ family: 'publication-workload', point: hosted.point.name });
        }
    });

    it('runs the owner on controller-01 and 14 subscribers on the others, and needs no principal', () => {
        for (const hosted of RUNG) {
            const manifest = toCatalogManifest(hosted);

            expect(manifest.targetPolicy, hosted.filePath).toEqual({
                mode: 'role-map',
                expectedParticipantCount: 15,
                roles: {
                    'publication-workload-room-1-publisher': AGENT_IDS.slice(0, 1),
                    'publication-workload-room-1-subscriber': AGENT_IDS.slice(1)
                }
            });
            expect(toHetznerRunManifestPrincipalAgentIds(manifest), hosted.filePath).toEqual([]);
        }
    });

    // Where the two checks stand in the owner's recipe is the family's own test's.
    it('has the owner, and no subscriber, hold the room to the stated config and to a tree, the loss armed only after both', () => {
        for (const hosted of RUNG) {
            const manifest = toCatalogManifest(hosted);
            const owner = toOwnerRecipe(manifest);
            const toAssertIndex = (name: string): number =>
                owner.commands.findIndex((command) => command.commandId === `publication-workload-publisher-assert-topology-${name}`);
            const firstFault = owner.commands.findIndex((command) => command.kind === 'fault.inject');

            for (const [name, read, field] of [['config', 'config', 'effective'], ['view-config', 'view', 'config.effective']]) {
                expect(owner.commands[toAssertIndex(name)], `${hosted.filePath} ${name}`).toMatchObject({
                    source: `resultCache.publication-workload-publisher-topology-${read}.value.body.${field}`,
                    operator: 'matchesShapeComplete',
                    expected: resolveDefaultGroupTopologyConfig()
                });
            }
            expect(owner.commands[toAssertIndex('layout')], hosted.filePath).toMatchObject({
                source: 'resultCache.publication-workload-publisher-topology-view.value.body.acceptedSnapshot.topology',
                operator: 'equals',
                expected: 'tree'
            });
            expect(firstFault < 0 || firstFault > toAssertIndex('layout'), hosted.filePath).toBe(true);
            expect(
                manifest.recipes.filter((selection) => JSON.stringify(selection.recipe).includes('/topology')).map((selection) => selection.recipeId),
                hosted.filePath
            ).toEqual(['publication-workload-room-1-publisher']);
        }
    });

    // D1181: a skipped frame is listed apart only where the pages' own admissions prove it.
    it('has each subscriber\'s page log its admissions, and the publisher\'s none', () => {
        for (const hosted of RUNG) {
            const settings = toCatalogManifest(hosted).recipes.map((selection) => ({
                role: selection.recipeId.includes('publisher') ? 'publisher' : 'subscriber',
                recorded: JSON.stringify(selection.recipe).match(/"almDiagnostics":(true|false|"admissions")/g)
            }));

            expect(settings, hosted.filePath).toHaveLength(2);
            expect(settings, hosted.filePath).toEqual(expect.arrayContaining([
                { role: 'publisher', recorded: ['"almDiagnostics":false'] },
                { role: 'subscriber', recorded: ['"almDiagnostics":"admissions"'] }
            ]));
        }
    });

    // A hosted run's agents are on more than one machine, manifest 25's five as well as each rung's.
    it('has every publisher and subscriber of every hosted point measure its clock against the API\'s first', () => {
        for (const hosted of PUBLICATION_WORKLOAD_HOSTED_POINTS) {
            const unmeasured = toCatalogManifest(hosted).recipes
                .filter((selection) => selection.recipe?.commands[0]?.kind !== 'clock.offset')
                .map((selection) => selection.recipeId);

            // A granted point's two excluded members stamp no frame and age none.
            expect(unmeasured, hosted.filePath).toEqual(
                hosted.point.parameters.topic.kind === 'room'
                    ? []
                    : ['publication-workload-room-1-unsubscribed-holder', 'publication-workload-room-1-non-holder']
            );
        }
    });

    it('holds the loss on each loss point\'s publisher alone: on ws over ws, on the other two carriers on the rtc leg', () => {
        expect(RUNG.map((hosted) => {
            const faults = toCatalogManifest(hosted).recipes.flatMap((selection) =>
                toNestedCommands(selection.recipe?.commands ?? [])
                    .flatMap((command) => command.kind === 'fault.inject' && 'remaining' in command ? [command] : [])
                    .map((command) => [selection.recipeId, command.carrier, JSON.stringify(command.action), command.remaining].join(' '))
            );
            return [hosted.point.name, faults];
        })).toEqual([
            ['first-rung-rtc', []],
            ['first-rung-ws', []],
            ['first-rung-rtc-with-ws-fallback', []],
            ['first-rung-rtc-loss', [
                'publication-workload-room-1-publisher rtc {"loss":{"ratio":0.1,"seed":7}} until-cleared',
                'publication-workload-room-1-publisher rtc {"loss":{"ratio":0.1,"seed":7}} 0'
            ]],
            ['first-rung-ws-loss', [
                'publication-workload-room-1-publisher ws {"loss":{"ratio":0.1,"seed":7}} until-cleared',
                'publication-workload-room-1-publisher ws {"loss":{"ratio":0.1,"seed":7}} 0'
            ]],
            ['first-rung-rtc-with-ws-fallback-loss', [
                'publication-workload-room-1-publisher rtc {"loss":{"ratio":0.1,"seed":7}} until-cleared',
                'publication-workload-room-1-publisher rtc {"loss":{"ratio":0.1,"seed":7}} 0'
            ]],
            ['first-rung-rtc-replica-fault', []],
            ['first-rung-rtc-with-ws-fallback-replica-fault', []]
        ]);
    });

    // D1144, ruling 7. The runner's hook reads the field; every other manifest leaves every replica up.
    it('stops the second replica for 30 s, a minute into the window, in manifests 32 and 33 alone', () => {
        const planned = createHetznerDistributedManifestCatalog().flatMap(({ filePath, manifest }) =>
            manifest.metadata.apiReplicaFault === undefined ? [] : [[path.basename(filePath).slice(0, 2), manifest.metadata.apiReplicaFault]]
        );
        const fault = { unit: 'rallar-api-v1-2.service', holdSeconds: 30, secondsAfterWindowOpens: 60 };

        expect(planned).toEqual([['32', fault], ['33', fault]]);
    });

    it('runs manifests 32 and 33 on the very recipes of the steady points 26 and 28', () => {
        const recipesOf = (name: string) => toCatalogManifest(RUNG.find(({ point }) => point.name === name)!).recipes;

        expect(recipesOf('first-rung-rtc-replica-fault')).toEqual(recipesOf('first-rung-rtc'));
        expect(recipesOf('first-rung-rtc-with-ws-fallback-replica-fault')).toEqual(recipesOf('first-rung-rtc-with-ws-fallback'));
    });

    // `.github/workflows/github-free-distributed-recipe.yml` gives the job that runs the agents `timeout-minutes: 75`.
    // That each recommendation is its budgets' sum is `hetzner-distributed-manifests.test.ts`'s, for every entry.
    it('recommends each manifest a terminal timeout inside the 75-minute agent job of the GitHub Free flow', () => {
        const recommended = RUNG.map((hosted) => toCatalogManifest(hosted).metadata.recommendedTerminalTimeoutSeconds);

        expect(recommended.filter((seconds) => typeof seconds !== 'number' || seconds >= 75 * 60)).toEqual([]);
    });

    // That a stated point's recipes are ones a posted run admits is the family's own test's; materializing changes ids.
    it.each(MATERIALIZE_SHAPES)(
        'materializes every committed manifest for $name with no principals file, the owner reading the topology of the run\'s room',
        async (shape) => {
            for (const hosted of RUNG) {
                const { outcome, writtenTextByPath } = await materializeCommittedHetznerManifest({
                    filePath: hosted.filePath,
                    agentSource: shape.agentSource,
                    operatorPhase: shape.operatorPhase,
                    roomId: shape.roomId,
                    principalsText: undefined
                });
                expect(outcome.left, hosted.filePath).toBeUndefined();
                expect(outcome.right?.resolvedPrincipalAgentIds, hosted.filePath).toBeUndefined();

                const groupId = outcome.right!.effectiveGroupRef.groupId;
                const owner = toOwnerRecipe(toDecodedHetznerManifest(writtenTextByPath.get(MATERIALIZED_MANIFEST_PATH)!));
                const topologyReads = owner.commands.flatMap((command) =>
                    command.kind === 'http.request' && command.commandId?.includes('-topology-') ? [command.request.path] : []
                );

                expect(topologyReads, hosted.filePath).toEqual([
                    `/api/state/apps/rallar-server/workspaces/default/groups/${groupId}/topology/config`,
                    `/api/state/apps/rallar-server/workspaces/default/groups/${groupId}/topology`
                ]);
                expect(shape.roomId === '' || groupId === shape.roomId, hosted.filePath).toBe(true);
            }
        }
    );
});
