import type { DistributedRecipeCatalogItem } from '@shared-test/rallar-bb-test/distributed-recipe-catalog.ts';
import { computeDistributedRunTerminalTimeoutSeconds } from '@shared-test/rallar-bb-test/distributed-recipe-targeting/compute-distributed-run-terminal-timeout-seconds.ts';
import { createDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-recipe-targeting/create-distributed-run-manifest.ts';
import { computeRootBoundTerminalTimeoutSeconds } from '@shared-test/rallar-bb-test/distributed-recipe-targeting/distributed-run-root-budget.ts';
import type {
    RallarBlackBoxDistributedBarrierPolicy,
    RallarBlackBoxDistributedGroupRef,
    RallarBlackBoxDistributedRolePattern,
    RallarBlackBoxDistributedRunManifest,
    RallarBlackBoxDistributedTargetPolicyMode
} from '@shared-test/rallar-bb-test/distributed-run.ts';
import type {
    RallarBlackBoxDistributedGroupAssertion
} from '@shared-test/rallar-bb-test/distributed/group-assertions.ts';
import type {
    RallarBlackBoxTestRecipe,
    RallarBlackBoxTestRecord
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import type { RallarBlackBoxEventHistoryPolicy } from '@shared-test/rallar-bb-test/runtime/event-history.ts';

export const HETZNER_DISTRIBUTED_MANIFEST_GROUP: RallarBlackBoxDistributedGroupRef = {
    applicationId: 'rallar-server',
    workspaceId: 'default',
    groupId: 'hetzner-headless-room'
};

export const HETZNER_DISTRIBUTED_MANIFEST_GREEN_ORDER = [
    'apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/02-composite-evidence-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/04-provider-parity-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/05a-rtc-realtime-stability-2-agent-5s.json'
] as const;

export const HETZNER_DISTRIBUTED_MANIFEST_EXTENDED_ORDER = [
    'apps/rallar-black-box/manifests/hetzner/05-rtc-realtime-2-agent-5s.json',
    'apps/rallar-black-box/manifests/hetzner/05b-rtc-realtime-stability-2-agent-30s.json',
    'apps/rallar-black-box/manifests/hetzner/05c-rtc-realtime-stability-2-agent-30s-10hz.json',
    'apps/rallar-black-box/manifests/hetzner/05d-rtc-realtime-stability-2-agent-30s-15hz.json',
    'apps/rallar-black-box/manifests/hetzner/05e-rtc-realtime-stability-2-agent-30s-20hz.json',
    'apps/rallar-black-box/manifests/hetzner/06-rtc-realtime-3-agent-15s.json',
    'apps/rallar-black-box/manifests/hetzner/07-rtc-messages-principal-50-agent-30s-20hz-tree.json',
    'apps/rallar-black-box/manifests/hetzner/08-rtc-messages-principal-50-agent-30s-20hz-mesh.json',
    'apps/rallar-black-box/manifests/hetzner/09-rtc-messages-all-peer-50-agent-30s-5hz-tree.json',
    'apps/rallar-black-box/manifests/hetzner/10-rtc-messages-principal-15-agent-30s-20hz-tree.json',
    'apps/rallar-black-box/manifests/hetzner/11-rtc-messages-principal-15-agent-30s-20hz-mesh.json',
    'apps/rallar-black-box/manifests/hetzner/12-rtc-messages-all-peer-15-agent-30s-5hz-tree.json',
    'apps/rallar-black-box/manifests/hetzner/13-rtc-messages-principal-30-agent-30s-20hz-tree.json',
    'apps/rallar-black-box/manifests/hetzner/14-rtc-messages-principal-30-agent-30s-20hz-mesh.json',
    'apps/rallar-black-box/manifests/hetzner/15-rtc-messages-all-peer-30-agent-30s-5hz-tree.json',
    'apps/rallar-black-box/manifests/hetzner/16-rtc-absence-wait-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/17-group-assertions-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/18-alm-conformance-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/19-alm-conformance-15-agent-30s.json',
    'apps/rallar-black-box/manifests/hetzner/20-alm-conformance-30-agent-30s.json',
    'apps/rallar-black-box/manifests/hetzner/21-alm-conformance-50-agent-30s.json',
    'apps/rallar-black-box/manifests/hetzner/22-alm-conformance-3-agent.json',
    'apps/rallar-black-box/manifests/hetzner/23-rtc-messages-principal-15-agent-78m-2hz-tree.json',
    'apps/rallar-black-box/manifests/hetzner/24-view-push-2-agent.json',
    'apps/rallar-black-box/manifests/hetzner/25-publication-workload-granted-5-agent-30s.json',
    'apps/rallar-black-box/manifests/hetzner/26-publication-workload-rtc-15-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/27-publication-workload-ws-15-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/28-publication-workload-rtc-with-ws-fallback-15-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/29-publication-workload-rtc-loss-15-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/30-publication-workload-ws-loss-15-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/31-publication-workload-rtc-with-ws-fallback-loss-15-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/32-publication-workload-rtc-replica-fault-15-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/33-publication-workload-rtc-with-ws-fallback-replica-fault-15-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/34-publication-workload-rtc-five-rooms-50-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/35-publication-workload-ws-50-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/36-publication-workload-ws-75-agent-5m-2hz.json',
    'apps/rallar-black-box/manifests/hetzner/37-publication-workload-ws-100-agent-5m-2hz.json'
] as const;

export interface HetznerDistributedManifestEntry {
    readonly filePath: string;
    readonly title: string;
    readonly description: string;
    readonly agentCount: number;
    readonly mainline: boolean;
    readonly diagnostic: boolean;
    readonly manifest: RallarBlackBoxDistributedRunManifest;
}

/**
 * One catalog entry as its author writes it. Every setting is explicit: the catalog is the
 * audited source of the checked-in manifests, so a run's targeting, barrier and classification
 * are read at the entry, not derived inside this factory.
 */
export interface ManifestCatalogInput {
    readonly filePath: string;
    readonly title: string;
    readonly description: string;
    readonly distributedRunId: string;
    readonly recipes: readonly RallarBlackBoxTestRecipe[];
    readonly agentCount: number;
    readonly profiles: readonly string[];
    readonly live: boolean;
    readonly targetAgentIds: readonly string[];
    readonly targetPolicyMode: RallarBlackBoxDistributedTargetPolicyMode;
    readonly rolePattern: RallarBlackBoxDistributedRolePattern;
    readonly mainline: boolean;
    readonly diagnostic: boolean;
    readonly expectedFailure: boolean;
    readonly stress: boolean;
    readonly barrier: boolean;
    readonly groupAssertions: readonly RallarBlackBoxDistributedGroupAssertion[];
    /** Absent when each agent keeps its configured history, `full` unless its launch chose otherwise. */
    readonly eventHistory?: RallarBlackBoxEventHistoryPolicy;
    readonly metadata: RallarBlackBoxTestRecord;
}

const ACK_TIMEOUT_MS = 30_000;

const BARRIER_TIMEOUT_MS = 15_000;

const TEMPLATE_CONTROL_RUN_ID = 'hetzner-manifest-template-control-run';

export function createManifestEntry(input: ManifestCatalogInput): HetznerDistributedManifestEntry {
    const manifest = createDistributedRunManifest({
        distributedRunId: input.distributedRunId,
        controlRunId: TEMPLATE_CONTROL_RUN_ID,
        displayName: input.title,
        group: HETZNER_DISTRIBUTED_MANIFEST_GROUP,
        recipes: toCatalogItems(input),
        targetAgentIds: input.targetAgentIds,
        targetPolicyMode: input.targetPolicyMode,
        rolePattern: input.rolePattern,
        ackTimeoutMs: ACK_TIMEOUT_MS,
        barrier: toBarrierPolicy(input),
        startMode: 'manual',
        expectedParticipantCount: input.agentCount,
        groupAssertions: input.groupAssertions,
        eventHistory: input.eventHistory,
        createdBy: 'rallar-black-box-hetzner-manifest-catalog'
    });

    return {
        filePath: input.filePath,
        title: input.title,
        description: input.description,
        agentCount: input.agentCount,
        mainline: input.mainline,
        diagnostic: input.diagnostic,
        manifest: {
            ...manifest,
            description: input.description,
            metadata: {
                ...manifest.metadata,
                manifestSuite: 'hetzner-distributed',
                diagnostic: input.diagnostic,
                expectedFailure: input.expectedFailure,
                ...(input.stress ? { stress: true } : {}),
                ...input.metadata
            }
        }
    };
}

/**
 * An entry whose terminal timeout is what its ack, its barrier and its slowest recipe add up to when every command uses
 * its whole budget, so the control's terminal wait never ends a run still inside its own budgets.
 */
export function createBudgetedManifestEntry(input: ManifestCatalogInput): HetznerDistributedManifestEntry {
    return createManifestEntry({
        ...input,
        metadata: {
            ...input.metadata,
            recommendedTerminalTimeoutSeconds: computeDistributedRunTerminalTimeoutSeconds({
                recipes: input.recipes,
                ackTimeoutMs: ACK_TIMEOUT_MS,
                barrier: toBarrierPolicy(input)
            })
        }
    });
}

/**
 * An entry whose roots the control server binds to its terminal timeout (the paired reload roots): its terminal timeout
 * is their execution budget after its ack and its barrier, so the roots end before the control's terminal wait does.
 */
export function createRootBoundManifestEntry(
    input: ManifestCatalogInput,
    rootBudgetMs: number
): HetznerDistributedManifestEntry {
    return createManifestEntry({
        ...input,
        metadata: {
            ...input.metadata,
            recommendedTerminalTimeoutSeconds: computeRootBoundTerminalTimeoutSeconds({
                rootBudgetMs,
                ackTimeoutMs: ACK_TIMEOUT_MS,
                barrier: toBarrierPolicy(input)
            })
        }
    });
}

function toBarrierPolicy({ barrier, agentCount }: ManifestCatalogInput): RallarBlackBoxDistributedBarrierPolicy {
    return barrier ? { enabled: true, timeoutMs: agentCount > 50 ? 60_000 : BARRIER_TIMEOUT_MS } : { enabled: false };
}

export function toControllerAgentIds(count: number): readonly string[] {
    return Array.from({ length: count }, (_value, index) => `controller-${String(index + 1).padStart(2, '0')}`);
}

/**
 * The fixed tree threshold for profiles of up to 50 agents.
 * A run that wants the tree to depend on its own size writes its participant count plus one.
 */
export const TREE_ONLY_MESH_MIN_SIZE = 51;

/** The RTC topology a multicast run pins, with the mesh threshold only the tree profile sets. */
export type MulticastTopologySelection =
    | Readonly<{ topologyProfile: 'tree'; treeMeshMinSize: number; }>
    | Readonly<{ topologyProfile: 'mesh'; }>;

export type MulticastManifestMetadataInput =
    & MulticastTopologySelection
    & Readonly<{
        participantCount: number;
        senderCount: number;
        durationSeconds: number;
        rateHz: number;
        minReceiveRatio: number;
        receiverExpectedFrames: number;
        catalogProfiles: readonly string[];
    }>;

const MESH_PROFILE_MESH_MIN_SIZE = '16';

export function toMulticastManifestMetadata(
    input: MulticastManifestMetadataInput
): RallarBlackBoxTestRecord {
    const streamFrames = input.durationSeconds * input.rateHz * input.senderCount;
    return {
        topologyProfile: input.topologyProfile,
        transport: 'messages.rtc',
        participantCount: input.participantCount,
        senderCount: input.senderCount,
        receiverCount: input.senderCount === input.participantCount
            ? input.participantCount
            : input.participantCount - input.senderCount,
        rateHz: input.rateHz,
        expectedDurationSeconds: input.durationSeconds,
        ...(input.catalogProfiles.length > 0 ? { catalogProfiles: input.catalogProfiles } : {}),
        rtcTopologyEnv: {
            RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: input.topologyProfile === 'tree'
                ? String(input.treeMeshMinSize)
                : MESH_PROFILE_MESH_MIN_SIZE
        },
        receiverDelivery: {
            expectedInboundMessages: input.receiverExpectedFrames,
            minExpectedInboundMessages: Math.floor(input.receiverExpectedFrames * input.minReceiveRatio),
            minReceiveRatio: input.minReceiveRatio
        },
        loadEstimate: {
            streamFrames,
            logicalFanoutMessages: streamFrames * (input.participantCount - 1)
        }
    };
}

function toCatalogItems(input: ManifestCatalogInput): readonly DistributedRecipeCatalogItem[] {
    return input.recipes.map((recipe, index) =>
        toCatalogItem({ input: input, recipe: recipe, index: index, total: input.recipes.length })
    );
}

function toCatalogItem(selection: ManifestRecipeSelection): DistributedRecipeCatalogItem {
    const { input, recipe, index, total } = selection;
    return {
        itemId: total > 1 ? `${input.distributedRunId}:${recipe.recipeId}` : input.distributedRunId,
        title: total > 1 ? `${input.title} ${index + 1}` : input.title,
        description: recipe.description ?? input.description,
        recipe,
        providerMode: input.live ? 'browser-rallar' : 'simulated',
        profiles: input.profiles,
        prerequisites: input.live
            ? [
                'connected browser control agents',
                'matching Hetzner headless room',
                'live Rallar backend'
            ]
            : ['connected browser control agents'],
        live: input.live,
        source: 'app-local'
    };
}

interface ManifestRecipeSelection {
    readonly input: ManifestCatalogInput;
    readonly recipe: RallarBlackBoxTestRecipe;
    readonly index: number;
    readonly total: number;
}
