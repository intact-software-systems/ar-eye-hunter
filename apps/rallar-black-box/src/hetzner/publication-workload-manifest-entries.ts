import type { AlmConformanceCarrier } from '@shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts';
import {
    computePublicationWorkloadArrivalWaves,
    type PublicationWorkloadArrivalWaves
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/arrival/validate-publication-workload-arrival.ts';
import {
    createPublicationWorkloadRecipes,
    resolvePublicationWorkloadPrincipals,
    type PublicationWorkloadRecipes
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import { PUBLICATION_WORKLOAD_GAME_FRAME_BYTES } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/game-frames/publication-workload-game-frame-bytes.ts';
import type { PublicationWorkloadLoss } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-loss.ts';
import type { PublicationWorkloadParameters } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import type { PublicationWorkloadReplicaFault } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/verdict/fault/decode-publication-workload-replica-fault.ts';
import { toPrincipalPlaceholder } from '@shared-test/rallar-bb-test/conformance/alm/resolve-alm-conformance-principals.ts';
import type { EffectiveGroupTopologyConfig } from '@shared/api/graph-topology-management-types.ts';

import {
    createBudgetedManifestEntry,
    HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER,
    HETZNER_DISTRIBUTED_MANIFEST_GROUP,
    type HetznerDistributedManifestEntry
} from './hetzner-manifest-entry.ts';
import { toAgentIdsByRecipeId, toRoleMapEntry } from './role-map-entry.ts';

/** A point of the publication workload family, under the name a run picks it by. */
export interface PublicationWorkloadPoint {
    readonly name: string;
    readonly description: string;
    readonly parameters: PublicationWorkloadParameters;
}

/** A point of the family beside what the catalogue files its manifest under. */
export interface PublicationWorkloadHostedPoint {
    readonly filePath: string;
    readonly title: string;
    readonly distributedRunId: string;
    readonly point: PublicationWorkloadPoint;
    /** The API replica the runner stops while the point runs, written as `metadata.apiReplicaFault`; `null` for none. */
    readonly apiReplicaFault: PublicationWorkloadReplicaFault | null;
}

export interface PublicationWorkloadManifestEntryInput extends PublicationWorkloadHostedPoint {
    /** The point's recipes as the family creates them, each grantee named by its place in its room. */
    readonly recipes: PublicationWorkloadRecipes;
}

/** One leg of the first rung on one carrier, and where its manifest stands in the catalogue's order. */
interface FirstRungLeg {
    readonly orderIndex: number;
    readonly carrier: AlmConformanceCarrier;
    readonly loss: PublicationWorkloadLoss;
    readonly apiReplicaFault: PublicationWorkloadReplicaFault | null;
}

/**
 * One room of five on the granted topic on rtc: one publisher, two subscribed members, one member that holds subscribe
 * and never subscribes, and one that holds no grant; 60 live frames 500 ms apart.
 */
export const PUBLICATION_WORKLOAD_GRANTED_ONE_ROOM_POINT: PublicationWorkloadPoint = {
    name: 'granted-one-room',
    description: 'One room of five on the granted topic on rtc: one publisher, two subscribed members, one member ' +
        'that holds subscribe and never subscribes, one that holds no grant; 60 live frames 500 ms apart.',
    parameters: {
        groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
        participantCount: 5,
        publisherCount: 1,
        carrier: 'rtc',
        publishIntervalMs: 500,
        windowMs: 30_000,
        publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
        payloadBytes: 256,
        ttlMs: 5_000,
        minReceiveRatio: 0.95,
        minSendSuccessRatio: 0.95,
        readyTimeoutMs: 45_000,
        arrival: { kind: 'together' },
        loss: { kind: 'none' },
        churn: { kind: 'none' },
        topic: { kind: 'granted', unsubscribedHolderCount: 1, nonHolderCount: 1 },
        subscriberAlmDiagnostics: false,
        lateness: { kind: 'not-measured' },
        topology: { kind: 'not-checked' },
        clock: { kind: 'api-time' }
    }
};

/**
 * The topology config the API gives a room nobody configured: star below 5 sessions, tree from 5, mesh from 16. It is
 * written out because the API's defaults live in server code no browser bundle imports;
 * `hetzner-publication-workload-first-rung-manifests.test.ts` holds it to them.
 */
export const PUBLICATION_WORKLOAD_API_DEFAULT_TOPOLOGY_CONFIG: EffectiveGroupTopologyConfig = {
    topologyKind: 'auto',
    degreeLimit: 5,
    treeMinSize: 5,
    meshMinSize: 16,
    meshParamK: 2
};

/**
 * The first rung of the first hosted campaign as ruled (D1144): 15 agents in one room, one publisher at 2 messages a
 * second for 5 minutes, each payload the size of AR Eye's lane pose. The manifest pins no topology on the API: the
 * room's owner reads the room's effective config, which must be the API's own defaults, and the settled room's
 * layout, which those defaults plan as a tree at 15 sessions. Its agents run on machines of their own, so each measures
 * its clock against the API's, which stamps and ages are then read on.
 */
const FIRST_RUNG_PARAMETERS: Omit<PublicationWorkloadParameters, 'carrier' | 'loss'> = {
    groups: [HETZNER_DISTRIBUTED_MANIFEST_GROUP],
    participantCount: 15,
    publisherCount: 1,
    publishIntervalMs: 500,
    windowMs: 300_000,
    publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
    payloadBytes: PUBLICATION_WORKLOAD_GAME_FRAME_BYTES.arEyeHunter.playerPose.payloadBytes,
    ttlMs: 5_000,
    minReceiveRatio: 0.95,
    minSendSuccessRatio: 0.95,
    readyTimeoutMs: 45_000,
    arrival: { kind: 'together' },
    churn: { kind: 'none' },
    topic: { kind: 'room' },
    subscriberAlmDiagnostics: 'admissions',
    lateness: { kind: 'not-measured' },
    topology: { kind: 'stated', effective: PUBLICATION_WORKLOAD_API_DEFAULT_TOPOLOGY_CONFIG, layout: 'tree' },
    clock: { kind: 'api-time' }
};

/** Fault 2 of the campaign: a tenth of the publisher's frames, drawn from the seed the lane's own loss draws from. */
const FIRST_RUNG_LOSS: PublicationWorkloadLoss = { kind: 'seeded', ratio: 0.1, seed: 7 };

/** Fault 1 of the campaign: one of the API's three replicas down for 30 s, from a minute into the five of the window. */
const FIRST_RUNG_REPLICA_FAULT: PublicationWorkloadReplicaFault = {
    unit: 'rallar-api-v1-2.service',
    holdSeconds: 30,
    secondsAfterWindowOpens: 60
};

/**
 * Steady state and the seeded loss, each on the three carriers, the headline carrier first, then the stopped replica
 * on the two RTC carriers.
 */
const FIRST_RUNG_LEGS: readonly FirstRungLeg[] = [
    { orderIndex: 25, carrier: 'rtc', loss: { kind: 'none' }, apiReplicaFault: null },
    { orderIndex: 26, carrier: 'ws', loss: { kind: 'none' }, apiReplicaFault: null },
    { orderIndex: 27, carrier: 'rtc-with-ws-fallback', loss: { kind: 'none' }, apiReplicaFault: null },
    { orderIndex: 28, carrier: 'rtc', loss: FIRST_RUNG_LOSS, apiReplicaFault: null },
    { orderIndex: 29, carrier: 'ws', loss: FIRST_RUNG_LOSS, apiReplicaFault: null },
    { orderIndex: 30, carrier: 'rtc-with-ws-fallback', loss: FIRST_RUNG_LOSS, apiReplicaFault: null },
    { orderIndex: 31, carrier: 'rtc', loss: { kind: 'none' }, apiReplicaFault: FIRST_RUNG_REPLICA_FAULT },
    {
        orderIndex: 32,
        carrier: 'rtc-with-ws-fallback',
        loss: { kind: 'none' },
        apiReplicaFault: FIRST_RUNG_REPLICA_FAULT
    }
];

/**
 * The stretch rung of the campaign (D643): 50 agents as five rooms of ten, each with one publisher at the first rung's
 * rate, payload and window. The API's defaults plan a room of ten as a tree too.
 */
const STRETCH_RUNG_PARAMETERS: PublicationWorkloadParameters = {
    ...FIRST_RUNG_PARAMETERS,
    groups: [
        HETZNER_DISTRIBUTED_MANIFEST_GROUP,
        ...[2, 3, 4, 5].map((roomNumber) => ({
            ...HETZNER_DISTRIBUTED_MANIFEST_GROUP,
            groupId: `${HETZNER_DISTRIBUTED_MANIFEST_GROUP.groupId}-${roomNumber}`
        }))
    ],
    participantCount: 10,
    carrier: 'rtc',
    loss: { kind: 'none' }
};

/** The sizes of one large room whose live values go over the WebSocket, and where their manifests stand in the order. */
const LARGE_ROOM_WS_SIZES = [
    { orderIndex: 34, participantCount: 50 },
    { orderIndex: 35, participantCount: 75 },
    { orderIndex: 36, participantCount: 100 }
] as const;

/** The subscribers of a large room arrive in waves, and each request of a room join may be asked again after a 503. */
const LARGE_ROOM_ARRIVAL: PublicationWorkloadArrivalWaves = {
    kind: 'waves',
    size: 15,
    intervalMs: 12_000,
    roomJoinAttempts: 4
};

/**
 * The hosted points of the family. A point of several rooms gives the rooms after the manifest's group in
 * `metadata.furtherRooms`, which the materializer moves with the group and the judge reads. A granted point's grantees are
 * named `{principal:<agentId>}`, which the materializer resolves from the run's principals file; a point on the room
 * topic grants nothing and needs no such file.
 */
export const PUBLICATION_WORKLOAD_HOSTED_POINTS: readonly PublicationWorkloadHostedPoint[] = [
    {
        filePath: HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER[24],
        title: 'Publication workload granted 5-agent 30s',
        distributedRunId: 'hetzner-publication-workload-granted-5-agent-30s',
        point: PUBLICATION_WORKLOAD_GRANTED_ONE_ROOM_POINT,
        apiReplicaFault: null
    },
    ...FIRST_RUNG_LEGS.map(toFirstRungHostedPoint),
    {
        filePath: HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER[33],
        title: 'Publication workload rtc five rooms 50-agent 5m 2hz',
        distributedRunId: 'hetzner-publication-workload-rtc-five-rooms-50-agent-5m-2hz',
        point: {
            name: 'stretch-rung-rtc',
            description:
                'The first hosted campaign\'s stretch rung on rtc, in steady state: five rooms of ten on the ' +
                'API\'s default topology, which each room\'s owner checks before the first frame.',
            parameters: STRETCH_RUNG_PARAMETERS
        },
        apiReplicaFault: null
    },
    ...LARGE_ROOM_WS_SIZES.map(({ orderIndex, participantCount }) =>
        toLargeRoomWsHostedPoint(orderIndex, participantCount)
    )
];

export function createPublicationWorkloadManifestEntries(): readonly HetznerDistributedManifestEntry[] {
    return PUBLICATION_WORKLOAD_HOSTED_POINTS.map((hosted) => {
        const recipes = createPublicationWorkloadRecipes(hosted.point.parameters).fold((issues) => {
            throw new Error(`The ${hosted.point.name} point is no point of the family: ${JSON.stringify(issues)}`);
        }, (valid) => valid);
        return createPublicationWorkloadManifestEntry({ ...hosted, recipes });
    });
}

/** One room on `ws` with the first rung's rate, payload and window. The API's defaults plan these sizes as a mesh. */
function toLargeRoomWsHostedPoint(orderIndex: number, participantCount: number): PublicationWorkloadHostedPoint {
    return {
        filePath: HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER[orderIndex],
        title: `Publication workload ws ${participantCount}-agent 5m 2hz`,
        distributedRunId: `hetzner-publication-workload-ws-${participantCount}-agent-5m-2hz`,
        point: {
            name: `large-room-${participantCount}-ws`,
            description: `One room of ${participantCount} on ws, in steady state, on the API's default topology, ` +
                'which its owner checks before the first frame. Its subscribers connect ' +
                `${LARGE_ROOM_ARRIVAL.size} at a time, ${
                    LARGE_ROOM_ARRIVAL.intervalMs / 1_000
                } s apart, and the wait ` +
                `for all to be connected is ${toArrivalSpreadMs(participantCount) / 1_000} s longer for it. ` +
                `Each request of a room join that the server answers 503 is asked again with the same request id, ` +
                `${LARGE_ROOM_ARRIVAL.roomJoinAttempts} times in all at most; the verdict states every 503.`,
            parameters: {
                ...FIRST_RUNG_PARAMETERS,
                participantCount,
                carrier: 'ws',
                arrival: LARGE_ROOM_ARRIVAL,
                loss: { kind: 'none' },
                topology: {
                    kind: 'stated',
                    effective: PUBLICATION_WORKLOAD_API_DEFAULT_TOPOLOGY_CONFIG,
                    layout: 'mesh'
                }
            }
        },
        apiReplicaFault: null
    };
}

/** From the first wave to the last. */
function toArrivalSpreadMs(participantCount: number): number {
    const subscriberCount = participantCount - FIRST_RUNG_PARAMETERS.publisherCount;
    return computePublicationWorkloadArrivalWaves(LARGE_ROOM_ARRIVAL, subscriberCount).at(-1)!.delayMs;
}

function toFirstRungHostedPoint(
    { orderIndex, carrier, loss, apiReplicaFault }: FirstRungLeg
): PublicationWorkloadHostedPoint {
    const { suffix, condition } = toFirstRungCondition(loss, apiReplicaFault);
    const leg = `${carrier}${suffix}`;
    return {
        filePath: HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER[orderIndex],
        title: `Publication workload ${leg} 15-agent 5m 2hz`,
        distributedRunId: `hetzner-publication-workload-${leg}-15-agent-5m-2hz`,
        point: {
            name: `first-rung-${leg}`,
            description: `The first hosted campaign's first rung on ${carrier}, ${condition}: one room on the API's ` +
                'default topology, which its owner checks before the first frame.',
            parameters: { ...FIRST_RUNG_PARAMETERS, carrier, loss }
        },
        apiReplicaFault
    };
}

/** What a leg runs under: the end of its name, and the words of its description. */
interface FirstRungCondition {
    readonly suffix: string;
    readonly condition: string;
}

function toFirstRungCondition(
    loss: PublicationWorkloadLoss,
    apiReplicaFault: PublicationWorkloadReplicaFault | null
): FirstRungCondition {
    if (apiReplicaFault !== null) {
        return { suffix: '-replica-fault', condition: 'while one API replica is stopped' };
    }
    return loss.kind === 'none'
        ? { suffix: '', condition: 'in steady state' }
        : { suffix: '-loss', condition: 'under seeded loss' };
}

/**
 * A role-map manifest whose roles are the recipe ids: each recipe runs on its own agents and on no other. The entry's
 * own pattern gives every agent every recipe and names no role, so the roles are written here. The entry names no event
 * history of its own: a manifest's history replaces the `full` one a subscriber's recipe asks for. Each grantee the
 * family names by its place in its room is named by the agent the role map hands that place, `{principal:<agentId>}`.
 */
export function createPublicationWorkloadManifestEntry(
    input: PublicationWorkloadManifestEntryInput
): HetznerDistributedManifestEntry {
    const agentIdsByRecipeId = toAgentIdsByRecipeId(input.recipes.rooms.flatMap((room) => room.roles));
    const recipes = resolvePublicationWorkloadPrincipals(
        input.recipes,
        input.recipes.rooms.map((room) =>
            room.roles.flatMap((role) => agentIdsByRecipeId[role.recipe.recipeId]).map(toPrincipalPlaceholder)
        )
    );
    const roles = recipes.rooms.flatMap((room) => room.roles);
    const targetAgentIds = Object.values(agentIdsByRecipeId).flat();
    const furtherRooms = input.point.parameters.groups.slice(1).map((group) => group.groupId);
    const entry = createBudgetedManifestEntry({
        filePath: input.filePath,
        title: input.title,
        description: input.point.description,
        distributedRunId: input.distributedRunId,
        recipes: roles.map((role) => role.recipe),
        agentCount: targetAgentIds.length,
        profiles: ['alm', `messages.${input.point.parameters.carrier}`, 'publication-workload', input.point.name],
        live: true,
        targetAgentIds,
        targetPolicyMode: 'role-map',
        rolePattern: 'all-agents',
        mainline: false,
        diagnostic: false,
        expectedFailure: false,
        stress: false,
        barrier: true,
        groupAssertions: [],
        metadata: {
            family: 'publication-workload',
            point: input.point.name,
            ...(furtherRooms.length === 0 ? {} : { furtherRooms }),
            ...(input.apiReplicaFault === null ? {} : { apiReplicaFault: { ...input.apiReplicaFault } })
        }
    });
    return toRoleMapEntry(entry, agentIdsByRecipeId);
}
