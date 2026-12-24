import type { ApiJsonObject } from './api-json-value.ts';
import type { GroupRef, GroupStateCausalRevision } from './group-types.ts';
import type { RallarOverlayTopologySnapshot, RallarRtcTopologyKind } from './overlay-topology.ts';

export type SerializedWeightedGraphNode = Readonly<{
    key: string;
    attributes?: ApiJsonObject;
}>;

export type SerializedWeightedGraphEdge = Readonly<{
    key?: string;
    source: string;
    target: string;
    attributes?: ApiJsonObject;
    undirected?: boolean;
}>;

export type SerializedWeightedGraph = Readonly<{
    attributes?: ApiJsonObject;
    options?: ApiJsonObject;
    nodes: readonly SerializedWeightedGraphNode[];
    edges: readonly SerializedWeightedGraphEdge[];
}>;

export type SerializedGraphInfo = Readonly<{
    groupRef: GroupRef;
    graph: SerializedWeightedGraph;
    groupGraph: SerializedWeightedGraph;
    coreNodes: readonly string[];
}>;

export type SerializedGraphInfoSnapshot = Readonly<{
    groupRef: GroupRef;
    measured?: SerializedGraphInfo;
    predicted: SerializedGraphInfo;
    createdAtEpochMs: number;
    version: number;
}>;

export type GraphDiagnosticRefreshMode = 'never' | 'if-missing' | 'always';

export type GraphDiagnosticReadOptions = Readonly<{
    includeMeasured?: boolean;
    refresh?: GraphDiagnosticRefreshMode;
}>;

export type GraphDiagnosticReadResponse = Readonly<{
    groupRef: GroupRef;
    snapshot: SerializedGraphInfoSnapshot;
    cache: Readonly<{
        hit: boolean;
        refreshed: boolean;
    }>;
}>;

export type GroupTopologyKindSetting = 'auto' | 'star' | 'tree' | 'mesh';

export type GroupTopologyConfigPatch = Readonly<{
    topologyKind?: GroupTopologyKindSetting | null;
    degreeLimit?: number | null;
    treeMinSize?: number | null;
    meshMinSize?: number | null;
    meshParamK?: number | null;
}>;

export type CanonicalGroupTopologyConfigField<T> =
    | Readonly<{ action: 'preserve'; }>
    | Readonly<{ action: 'set'; value: T; }>
    | Readonly<{ action: 'clear'; }>;

/**
 * Mandatory JSON representation used after a sparse topology request crosses a
 * durable queue boundary. Absence is represented explicitly by `preserve`.
 */
export type CanonicalGroupTopologyConfigPatch = Readonly<{
    topologyKind: CanonicalGroupTopologyConfigField<GroupTopologyKindSetting>;
    degreeLimit: CanonicalGroupTopologyConfigField<number>;
    treeMinSize: CanonicalGroupTopologyConfigField<number>;
    meshMinSize: CanonicalGroupTopologyConfigField<number>;
    meshParamK: CanonicalGroupTopologyConfigField<number>;
}>;

export type EffectiveGroupTopologyConfig = Readonly<{
    topologyKind: GroupTopologyKindSetting;
    degreeLimit: number;
    treeMinSize: number;
    meshMinSize: number;
    meshParamK: number;
}>;

export type StoredGroupTopologyConfig = Readonly<{
    groupRef: GroupRef;
    config: EffectiveGroupTopologyConfig;
    version: number;
    createdAtEpochMs: number;
    updatedAtEpochMs: number;
    updatedByPrincipalId: string;
    requestId: string | null;
}>;

export type StoredGroupTopologyOverride =
    & StoredGroupTopologyConfig
    & Readonly<{
        expiresAtEpochMs: number;
    }>;

export type GroupTopologyConfigMutationOperation =
    | 'putConfig'
    | 'deleteConfig'
    | 'putOverride'
    | 'deleteOverride';

export type GroupTopologyConfigAcceptedCausalRevision = Readonly<{
    causalRevision: GroupStateCausalRevision;
    snapshotVersion: number;
    metadataVersion: number;
    rosterVersion: number;
    presenceVersion: number;
}>;

export type GroupTopologyConfigMutationReceipt = Readonly<{
    commandId: string;
    requestId: string | null;
    commandHash: string;
    operation: GroupTopologyConfigMutationOperation;
    outcome: 'applied' | 'no-op';
    attemptCount: number;
    groupRef: GroupRef;
    target: 'config' | 'override';
    acceptedVersion: number;
    acceptedStorageRevision: number | null;
    acceptedCreatedAtEpochMs: number | null;
    acceptedUpdatedAtEpochMs: number | null;
    acceptedExpiresAtEpochMs: number | null;
    acceptedConfig: EffectiveGroupTopologyConfig | null;
    acceptedCausalRevision: GroupTopologyConfigAcceptedCausalRevision | null;
    eventId: null;
    outboxIds: readonly string[];
}>;

export type GroupTopologyConfigView = Readonly<{
    serverDefaults: EffectiveGroupTopologyConfig;
    durable: StoredGroupTopologyConfig | null;
    temporary: StoredGroupTopologyOverride | null;
    requestOptions: GroupTopologyConfigPatch | null;
    effective: EffectiveGroupTopologyConfig;
}>;

/**
 * The configuration asks for a star, by name or by the room's size, and the layout is another kind because a star
 * would give every member more links than the degree limit.
 */
export interface GroupTopologyKindFallback {
    readonly reason: 'star-exceeds-degree-limit';
    readonly plannedKind: Exclude<RallarRtcTopologyKind, 'star'>;
}

export type GroupTopologyManagementView = Readonly<{
    groupRef: GroupRef;
    overlayId: string;
    snapshot: RallarOverlayTopologySnapshot | null;
    /**
     * The accepted layout — the one carrying traffic (product decisions
     * 24/42). Null until a first promotion; `snapshot` stays the planned
     * slot, which may run ahead of it as a held candidate.
     */
    acceptedSnapshot: RallarOverlayTopologySnapshot | null;
    config: GroupTopologyConfigView;
    /** Of the planned `snapshot`; null when it is the kind the configuration asks for, or there is no layout. */
    kindFallback: GroupTopologyKindFallback | null;
    pending: PendingTopologyReplan | null;
}>;

/**
 * Decision 11's transient half: a group-revision replan of the group is queued — the coalesced head, a replan parked
 * behind a settled head, an explicit reconfigure or a topology-config write. RTT-refresh work is not reported.
 */
export interface PendingTopologyReplan {
    readonly reconfigureQueued: boolean;
    /**
     * The earliest due coalesced row's due time, not a bound on when the room settles; null for a per-command row or a
     * head that no longer decodes.
     */
    readonly dueAtEpochMs: number | null;
    /**
     * The reported row's own coalescing count: the head's counts every merge into it, a parked replan starts at 1, so
     * it is not comparable across reads; null for a per-command row or a head that no longer decodes.
     */
    readonly generation: number | null;
}

export type PutGroupTopologyConfigRequest = Readonly<{
    requestId: string;
    config: GroupTopologyConfigPatch;
}>;

export type PutGroupTopologyOverrideRequest = Readonly<{
    requestId: string;
    config: GroupTopologyConfigPatch;
    ttlMs?: number;
    expiresAtEpochMs?: number;
}>;

export type ReconfigureGroupTopologyRequest = Readonly<{
    requestId: string;
    options?: GroupTopologyConfigPatch;
    publish?: boolean;
}>;

export type ReconfigureGroupTopologyResponse = Readonly<{
    groupRef: GroupRef;
    overlayId: string;
    changed: boolean;
    snapshot: RallarOverlayTopologySnapshot;
    previous: RallarOverlayTopologySnapshot | null;
    config: GroupTopologyConfigView;
    published: boolean;
}>;

export type QueuedGroupTopologyReconfigureResponse = Readonly<{
    status: 'queued';
    groupRef: GroupRef;
    requestId: string;
    outboxId: string;
}>;

export type GroupTopologyValidationIssue = Readonly<{
    code: string;
    path?: readonly (string | number)[];
    message: string;
    details?: ApiJsonObject;
}>;

export type GroupTopologyValidationErrorResponse = Readonly<{
    error: string;
    code: 'group-topology-validation-failed';
    issues: readonly GroupTopologyValidationIssue[];
}>;
