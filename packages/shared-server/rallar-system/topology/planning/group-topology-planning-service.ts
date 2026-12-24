import { newALTraceId } from '@shared/al-contracts/trace/al-trace-id.ts';
import type { RttMeasurementInfo } from '@shared/api/api-config.ts';
import type {
    EffectiveGroupTopologyConfig,
    ReconfigureGroupTopologyResponse
} from '@shared/api/graph-topology-management-types.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import type { RallarOverlayTopologySnapshot } from '@shared/api/overlay-topology.ts';
import { UNGATED_TOPOLOGY_RESHAPE_PERMISSION } from '@shared/api/topology-plan/topology-reshape-gate.ts';
import type { GroupLifecyclePolicyRead } from '../../group-state/persistence/group-lifecycle-policy-repository.ts';

import { filterRtcRttMeasurementsForGroup } from '../../rtc-rtt/policy/rtc-rtt-measurement-policy.ts';
import type { GroupTopologyConfigQueryService } from '../config/group-topology-config-query-service.ts';
import type { GroupTopologyServerOptions } from '../config/group-topology-config.ts';
import { GroupTopologyValidationError } from '../group-topology-errors.ts';
import { RTC_TOPOLOGY_REPLAY_RETENTION_MS } from '../replay/consumer/rtc-topology-replay-policy.ts';
import {
    RallarRtcTopologyService,
    type RallarRtcTopologyUpdateResult
} from '../runtime/rallar-rtc-topology-service.ts';
import type { RtcTopologyPlanningObservation } from '../runtime/rtc-topology-metrics.ts';
import { toTopologyPlanningGroup } from './canonical-topology-planning-input.ts';
import {
    computeGroupTopologyFromAuthority,
    requireFrozenTopology,
    validateComputedGroupTopology
} from './compute-group-topology-from-authority.ts';
import { isCredibleLayoutTime } from './dead-link/is-credible-layout-time.ts';
import {
    resolveDeadLinkEndSessionIds,
    resolveDeadLinkReportsInForce,
    type TimedRtcDeadLinkReport
} from './dead-link/resolve-dead-link-reports-in-force.ts';
import type {
    GroupTopologyPlanningAuthority,
    ReadGroupTopologyPlanningAuthorityInput
} from './group-topology-planning-authority.ts';
import type {
    GroupTopologyGroupSnapshotReader,
    GroupTopologyPublisher,
    ReconcileGroupTopologyResult,
    ReconfigureGroupTopologyInput
} from './group-topology-planning-contracts.ts';
import { materializeRtcOverlayTopologyMessages } from './materialize-rtc-overlay-topology-messages.ts';
import { toTopologyReshapeBounds } from './reshape-gate/to-topology-reshape-bounds.ts';
import {
    consultsReplanningPolicy,
    resolveTopologyPlanAction,
    toGroupTopologyReplanningRead,
    type TopologyPlanAction,
    type TopologyWorkOrigin
} from './resolve-topology-plan-action.ts';
import { selectGroupTopologyPlanningSnapshot } from './select-group-topology-planning-snapshot.ts';

interface MeasuredGroupTopologyPlan {
    readonly computed: ReconcileGroupTopologyResult;
    readonly computeDurationMs: number;
}

export namespace GroupTopologyPlanningService {
    export interface Dependencies {
        readonly findGroupSnapshotByRef: GroupTopologyGroupSnapshotReader;
        readonly queryService: Pick<GroupTopologyConfigQueryService, 'readConfig' | 'readResolvedTopologyConfig'>;
        readonly topologyService: RallarRtcTopologyService;
        readonly readCurrentGroupSnapshot: (
            groupRef: GroupRef,
            knownGroup: GroupSnapshot | undefined
        ) => Promise<GroupSnapshot | undefined>;
        readonly readRttMeasurements: (
            group: GroupSnapshot
        ) => readonly RttMeasurementInfo[] | Promise<readonly RttMeasurementInfo[]>;
        /** The rows of the room's dead-link reports, ended ones included. */
        readonly readDeadLinkReports: (groupRef: GroupRef) => Promise<readonly TimedRtcDeadLinkReport[]>;
        readonly topologyMode: 'local' | 'persistent';
        /**
         * The stored lifecycle-policy read, for the stage-keyed planning gate
         * (plan slice 4b) — the same port every other topology consumer takes.
         * Absent means no policy store exists in this composition; the default
         * preset's mode then governs (`toGroupTopologyReplanningRead` owns that
         * fold).
         */
        readonly readLifecyclePolicy?: (ref: GroupRef) => Promise<GroupLifecyclePolicyRead>;
        readonly publisher?: GroupTopologyPublisher;
        readonly serverDefaults?: GroupTopologyServerOptions;
    }

    export interface RttMeasurementInput {
        readonly group: GroupSnapshot;
        readonly rttMeasurements: readonly RttMeasurementInfo[];
        readonly topologyOptions: EffectiveGroupTopologyConfig;
        readonly overlaySnapshot: RallarOverlayTopologySnapshot | undefined;
    }
    export interface PublicationInput {
        readonly group: GroupSnapshot;
        readonly result: RallarRtcTopologyUpdateResult;
        readonly publisher: GroupTopologyPublisher | undefined;
        readonly publish: boolean;
    }
}

export class GroupTopologyPlanningService {
    private readonly dependencies: GroupTopologyPlanningService.Dependencies;

    constructor(dependencies: GroupTopologyPlanningService.Dependencies) {
        this.dependencies = dependencies;
    }

    recordTopologyPublication(published: boolean): void {
        this.dependencies.topologyService.recordTopologyPublishResult(published);
    }

    recordTopologyPlanningObservation(
        observation: RtcTopologyPlanningObservation,
        topologyWorkComputeDurationMs: number
    ): void {
        this.dependencies.topologyService.recordTopologyPlanningObservation(
            observation,
            topologyWorkComputeDurationMs
        );
    }

    readDurationNowMs(): number {
        return this.dependencies.topologyService.readDurationNowMs();
    }

    recordTopologyRebuildSkippedFingerprint(): void {
        this.dependencies.topologyService.recordTopologyRebuildSkippedFingerprint();
    }

    recordTopologyPlanFrozen(): void {
        this.dependencies.topologyService.recordTopologyPlanFrozen();
    }

    async readTopologyPlanningAuthority(
        input: ReadGroupTopologyPlanningAuthorityInput
    ): Promise<GroupTopologyPlanningAuthority> {
        return requireGroupTopologyPlanningAuthority(
            input.groupRef,
            await this.readTopologyPlanningAuthorityIfPresent(input)
        );
    }

    /** The planning authority, or null when neither the store nor the caller holds the group: nothing to plan for. */
    async readTopologyPlanningAuthorityIfPresent(
        input: ReadGroupTopologyPlanningAuthorityInput
    ): Promise<GroupTopologyPlanningAuthority | null> {
        const currentGroup = await this.dependencies.readCurrentGroupSnapshot(
            input.groupRef,
            input.knownGroup
        );
        const group = input.knownGroup
            ? selectGroupTopologyPlanningSnapshot(input.knownGroup, currentGroup)
            : currentGroup;
        if (group === undefined) {
            return null;
        }
        const [config, rttMeasurements, lifecyclePolicy, deadLinkReports] = await Promise.all([
            this.dependencies.queryService.readResolvedTopologyConfig(group.group, input.requestOptions),
            this.dependencies.readRttMeasurements(group),
            this.readTopologyLifecyclePolicy(group),
            this.dependencies.readDeadLinkReports(group.group)
        ]);
        const replanning = toGroupTopologyReplanningRead(lifecyclePolicy);
        const nowEpochMs = this.dependencies.topologyService.readNowEpochMs();
        const storedAtEpochMs = input.layoutUpdatedAtEpochMs ?? nowEpochMs;
        const layoutUpdatedAtEpochMs = isCredibleLayoutTime(storedAtEpochMs, nowEpochMs) ? storedAtEpochMs : nowEpochMs;
        const reportsRead = {
            reports: deadLinkReports,
            group,
            replanning,
            atEpochMs: Math.max(nowEpochMs, layoutUpdatedAtEpochMs)
        };
        return {
            group,
            config,
            kindHysteresisWidths: this.dependencies.topologyService.readKindHysteresisWidths(),
            rttReportingDegreeLimit: this.dependencies.topologyService.readRttReportingDegreeLimit({
                ...config.effective,
                rttReportingDegreeLimit: this.dependencies.serverDefaults?.rttReportingDegreeLimit
            }),
            rttMeasurements,
            deadLinkReports: resolveDeadLinkReportsInForce(reportsRead),
            deadLinkEndSessionIds: input.layoutUpdatedAtEpochMs === undefined
                ? []
                : resolveDeadLinkEndSessionIds({ ...reportsRead, layoutUpdatedAtEpochMs }),
            rttReplanMinimumLayoutAgeMs: this.dependencies.topologyService.readRttReplanMinimumLayoutAgeMs(),
            replanning,
            reshapeBounds: toTopologyReshapeBounds(lifecyclePolicy),
            nowEpochMs
        };
    }

    private async readAndComputeGroupTopology(
        group: GroupSnapshot,
        previous: RallarOverlayTopologySnapshot | undefined
    ): Promise<MeasuredGroupTopologyPlan> {
        const authority = await this.readTopologyPlanningAuthority({
            groupRef: group.group,
            knownGroup: group
        });
        // The machinery's own reconcile sweep: automatic by definition.
        const startedAtMs = this.readDurationNowMs();
        const computed = computeGroupTopologyFromAuthority(authority, previous, {
            intent: 'full-rebuild',
            origin: 'automatic',
            reshape: UNGATED_TOPOLOGY_RESHAPE_PERMISSION
        });
        this.validateComputedGroupTopology(computed);
        return {
            computed,
            computeDurationMs: this.readDurationNowMs() - startedAtMs
        };
    }

    async reconfigureGroupTopology(
        input: ReconfigureGroupTopologyInput
    ): Promise<ReconfigureGroupTopologyResponse> {
        this.requireLocalTopology('Topology reconfiguration requires AppInbox execution');
        const group = await this.readReconfigureGroup(input);
        const config = await this.dependencies.queryService.readResolvedTopologyConfig(
            input.groupRef,
            input.requestOptions
        );
        const previous = this.dependencies.topologyService.readSnapshot(group);
        // Only freeze gates the explicit reconfigure; a removal-disposition
        // stage keeps today's local planning (a skip has no snapshot to
        // answer with — recorded residue, api-v1 converges on the handler).
        if (await this.readLocalTopologyPlanAction(group, previous, 'commanded') === 'freeze') {
            this.dependencies.topologyService.recordTopologyPlanFrozen();
            return toReconfigureGroupTopologyResponse({
                groupRef: input.groupRef,
                result: { snapshot: requireFrozenTopology(previous), previous: previous ?? null, changed: false },
                config,
                published: false
            });
        }
        const planningGroup = toTopologyPlanningGroup(group);
        const result = this.dependencies.topologyService.updateGroupTopology(
            planningGroup,
            this.filterRttMeasurementsForGroup({
                group: planningGroup,
                rttMeasurements: await this.dependencies.readRttMeasurements(group),
                topologyOptions: config.effective,
                overlaySnapshot: previous
            }),
            { previous, topologyOptions: config.effective }
        );
        this.validateComputedGroupTopology({
            ...result,
            action: 'planned',
            planningObservation: null
        });
        const published = await this.publishIfRequested({
            group,
            result,
            publisher: input.publisher,
            publish: input.publish ?? true
        });
        return toReconfigureGroupTopologyResponse({
            groupRef: input.groupRef,
            result,
            config,
            published
        });
    }

    async reconcileGroupTopology(group: GroupSnapshot): Promise<ReconcileGroupTopologyResult> {
        if (this.dependencies.topologyMode === 'persistent') {
            throw new TypeError('Persistent topology reconciliation requires APP_OUTBOX');
        }
        const previous = this.dependencies.topologyService.readSnapshot(group);
        const measured = await this.readAndComputeGroupTopology(group, previous);
        const result = measured.computed;
        if (result.action === 'frozen') {
            return result;
        }
        this.observeCommittedTopology(group, result.snapshot);
        if (result.planningObservation !== null) {
            this.recordTopologyPlanningObservation(
                result.planningObservation,
                measured.computeDurationMs
            );
        }
        return result;
    }

    observeCommittedTopology(group: GroupSnapshot, snapshot: RallarOverlayTopologySnapshot): void {
        if (snapshot.state === 'removed') {
            this.dependencies.topologyService.removeGroupTopology(group);
            return;
        }
        this.dependencies.topologyService.observeCommittedTopologySnapshot(snapshot);
    }

    removeGroupTopology(group: GroupSnapshot): Promise<void> {
        if (this.dependencies.topologyMode === 'local') {
            this.dependencies.topologyService.removeGroupTopology(group);
        }
        return Promise.resolve();
    }

    private validateComputedGroupTopology(computed: ReconcileGroupTopologyResult): void {
        const issues = validateComputedGroupTopology(computed);
        if (issues.length > 0) {
            throw new GroupTopologyValidationError(issues);
        }
    }

    /**
     * Only stages whose disposition is `follow-replanning-policy` consult
     * the policy (the gate is spelled off the registry so the two cannot
     * drift); every other stage reads as absent and so carries the default
     * preset's mode and reshape bounds, which its disposition row never reads.
     */
    private async readTopologyLifecyclePolicy(group: GroupSnapshot): Promise<GroupLifecyclePolicyRead> {
        const readLifecyclePolicy = this.dependencies.readLifecyclePolicy;
        if (!readLifecyclePolicy || !consultsReplanningPolicy(group.group.lifecycleState)) {
            return { status: 'absent' };
        }
        return await readLifecyclePolicy(group.group);
    }

    /** The local paths' share of the 4b gate, resolved by the one owner. */
    private async readLocalTopologyPlanAction(
        group: GroupSnapshot,
        previous: RallarOverlayTopologySnapshot | undefined,
        workOrigin: TopologyWorkOrigin
    ): Promise<TopologyPlanAction> {
        return resolveTopologyPlanAction({
            lifecycleState: group.group.lifecycleState,
            replanning: toGroupTopologyReplanningRead(await this.readTopologyLifecyclePolicy(group)),
            workOrigin,
            previous
        });
    }

    private async readReconfigureGroup(input: ReconfigureGroupTopologyInput): Promise<GroupSnapshot> {
        const group = input.groupSnapshot ?? (await this.dependencies.findGroupSnapshotByRef(input.groupRef));
        if (!group) {
            throw new Error(`Group snapshot not found: ${input.groupRef.groupId}`);
        }
        return group;
    }

    private filterRttMeasurementsForGroup(
        input: GroupTopologyPlanningService.RttMeasurementInput
    ): readonly RttMeasurementInfo[] {
        const { group, rttMeasurements, topologyOptions, overlaySnapshot } = input;
        if (rttMeasurements.length === 0) {
            return rttMeasurements;
        }
        return filterRtcRttMeasurementsForGroup({
            group,
            rttMeasurements,
            overlaySnapshot,
            degreeLimit: this.dependencies.topologyService.readRttReportingDegreeLimit({
                ...topologyOptions,
                rttReportingDegreeLimit: this.dependencies.serverDefaults?.rttReportingDegreeLimit
            })
        });
    }

    private async publishIfRequested(
        input: GroupTopologyPlanningService.PublicationInput
    ): Promise<boolean> {
        const { group, result, publisher, publish } = input;
        if (!publish) {
            return false;
        }
        const resolvedPublisher = publisher ?? this.dependencies.publisher;
        if (!resolvedPublisher) {
            this.recordTopologyPublication(false);
            return false;
        }
        const createdAtEpochMs = this.dependencies.topologyService.readNowEpochMs();
        const pages = materializeRtcOverlayTopologyMessages({
            snapshot: result.snapshot,
            targetGroupSnapshotVersion: group.group.snapshotVersion,
            workId: crypto.randomUUID(),
            createdAtEpochMs,
            expiresAtEpochMs: createdAtEpochMs + RTC_TOPOLOGY_REPLAY_RETENTION_MS,
            traceId: newALTraceId()
        });
        let published = false;
        for (const page of pages) {
            const deliveredCount = await resolvedPublisher(page, result.snapshot);
            published = deliveredCount > 0 || published;
        }
        this.recordTopologyPublication(published);
        return published;
    }

    private requireLocalTopology(message: string): void {
        if (this.dependencies.topologyMode === 'persistent') {
            throw new TypeError(message);
        }
    }
}

function requireGroupTopologyPlanningAuthority(
    groupRef: GroupRef,
    authority: GroupTopologyPlanningAuthority | null
): GroupTopologyPlanningAuthority {
    if (authority === null) {
        throw new Error(`Group snapshot not found: ${groupRef.groupId}`);
    }
    return authority;
}

interface ReconfigureGroupTopologyResponseInput {
    readonly groupRef: GroupRef;
    readonly result: Pick<RallarRtcTopologyUpdateResult, 'snapshot' | 'changed' | 'previous'>;
    readonly config: Awaited<ReturnType<GroupTopologyConfigQueryService['readConfig']>>;
    readonly published: boolean;
}

function toReconfigureGroupTopologyResponse(
    input: ReconfigureGroupTopologyResponseInput
): ReconfigureGroupTopologyResponse {
    return {
        groupRef: input.groupRef,
        overlayId: input.result.snapshot.overlayId,
        changed: input.result.changed,
        snapshot: input.result.snapshot,
        previous: input.result.previous,
        config: input.config,
        published: input.published
    };
}
