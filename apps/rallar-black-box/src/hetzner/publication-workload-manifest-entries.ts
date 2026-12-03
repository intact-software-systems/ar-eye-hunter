import {
    createPublicationWorkloadRecipes,
    resolvePublicationWorkloadPrincipals,
    type PublicationWorkloadRecipes,
    type PublicationWorkloadRoleRecipe
} from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/create-publication-workload-recipes.ts';
import type { PublicationWorkloadParameters } from '@shared-test/rallar-bb-test/conformance/alm/publication-workload/validate-publication-workload-parameters.ts';
import { toPrincipalPlaceholder } from '@shared-test/rallar-bb-test/conformance/alm/resolve-alm-conformance-principals.ts';

import {
    createBudgetedManifestEntry,
    HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER,
    HETZNER_DISTRIBUTED_MANIFEST_GROUP,
    toControllerAgentIds,
    type HetznerDistributedManifestEntry
} from './hetzner-manifest-entry.ts';

/** A point of the publication workload family, under the name a run picks it by. */
export interface PublicationWorkloadPoint {
    readonly name: string;
    readonly description: string;
    readonly parameters: PublicationWorkloadParameters;
}

export interface PublicationWorkloadManifestEntryInput {
    readonly filePath: string;
    readonly title: string;
    readonly distributedRunId: string;
    readonly point: PublicationWorkloadPoint;
    /** The point's recipes as the family creates them, each grantee named by its place in its room. */
    readonly recipes: PublicationWorkloadRecipes;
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
        loss: { kind: 'none' },
        churn: { kind: 'none' },
        topic: { kind: 'granted', unsubscribedHolderCount: 1, nonHolderCount: 1 },
        lateness: { kind: 'not-measured' }
    }
};

/**
 * The hosted points of the family. One room only: the materializer refuses a manifest that embeds a second group. Its
 * grantees are named `{principal:<agentId>}`, which the materializer resolves from the run's principals file.
 */
export function createPublicationWorkloadManifestEntries(): readonly HetznerDistributedManifestEntry[] {
    const point = PUBLICATION_WORKLOAD_GRANTED_ONE_ROOM_POINT;
    const recipes = createPublicationWorkloadRecipes(point.parameters).fold((issues) => {
        throw new Error(`The ${point.name} point is no point of the family: ${JSON.stringify(issues)}`);
    }, (valid) => valid);
    return [
        createPublicationWorkloadManifestEntry({
            filePath: HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER[24],
            title: 'Publication workload granted 5-agent 30s',
            distributedRunId: 'hetzner-publication-workload-granted-5-agent-30s',
            point,
            recipes
        })
    ];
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
    const agentCount = computeSum(roles.map((role) => role.agentCount));
    const entry = createBudgetedManifestEntry({
        filePath: input.filePath,
        title: input.title,
        description: input.point.description,
        distributedRunId: input.distributedRunId,
        recipes: roles.map((role) => role.recipe),
        agentCount,
        profiles: ['alm', 'messages.rtc', 'publication-workload', input.point.name],
        live: true,
        targetAgentIds: toControllerAgentIds(agentCount),
        targetPolicyMode: 'role-map',
        rolePattern: 'all-agents',
        mainline: false,
        diagnostic: false,
        expectedFailure: false,
        stress: false,
        barrier: true,
        groupAssertions: [],
        metadata: { family: 'publication-workload', point: input.point.name }
    });
    return {
        ...entry,
        manifest: {
            ...entry.manifest,
            recipes: entry.manifest.recipes.map((selection) => ({ ...selection, role: selection.recipeId })),
            targetPolicy: { mode: 'role-map', roles: agentIdsByRecipeId, expectedParticipantCount: agentCount }
        }
    };
}

/**
 * The agents are handed out in the order the rooms and their roles come, so the run's first agent writes the first
 * room's group.
 */
function toAgentIdsByRecipeId(
    roles: readonly PublicationWorkloadRoleRecipe[]
): Readonly<Record<string, readonly string[]>> {
    const agentIds = toControllerAgentIds(computeSum(roles.map((role) => role.agentCount)));
    return Object.fromEntries(roles.map((role, index) => {
        const firstAgent = computeSum(roles.slice(0, index).map((earlier) => earlier.agentCount));
        return [role.recipe.recipeId, agentIds.slice(firstAgent, firstAgent + role.agentCount)];
    }));
}

function computeSum(counts: readonly number[]): number {
    return counts.reduce((sum, count) => sum + count, 0);
}
