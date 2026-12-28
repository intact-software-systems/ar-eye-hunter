import type {
    ControlBarrierFailureReason,
    ControlBarrierResolution
} from '@shared-test/rallar-bb-test/barrier/control-barrier-protocol.ts';
import type {
    ControlCommandEnvelope,
    ControlEventEnvelope,
    ControlHeartbeatEnvelope,
    ControlResultEnvelope
} from '@shared-test/rallar-bb-test/control-protocol.ts';
import type {
    ControlDistributedRunCommandLink,
    ControlDistributedRunSnapshot
} from '@shared-test/rallar-bb-test/control-snapshots.ts';
import type { ControlRunCompletion } from '@shared-test/rallar-bb-test/control/control-run-completion.ts';
import type { LayoutObservation } from '@shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-layout-agreement.ts';
import type {
    RallarBlackBoxControlAgentIdentity,
    RallarBlackBoxDistributedRunManifest,
    RallarBlackBoxDistributedRunState,
    RallarBlackBoxDistributedTargetResolution
} from '@shared-test/rallar-bb-test/distributed-run.ts';
import type {
    RallarBlackBoxDistributedRunRollup
} from '@shared-test/rallar-bb-test/distributed/distributed-run-rollup.ts';

export interface ControlCommandState {
    envelope: ControlCommandEnvelope;
    fingerprint: string;
    queuedAtEpochMs: number;
    dispatchedAtEpochMs?: number;
    completedAtEpochMs?: number;
    dispatchCount: number;
    lastDispatchedConnectionSequence?: number;
}

export interface ControlAgentState {
    runId: string;
    agentId: string;
    connected: boolean;
    registeredAtEpochMs?: number;
    disconnectedAtEpochMs?: number;
    lastSeenAtEpochMs?: number;
    lastHeartbeatAtEpochMs?: number;
    status?: string;
    identity?: RallarBlackBoxControlAgentIdentity;
    connectionSequence: number;
    reconnectCount: number;
    receivedResultCount: number;
    receivedEventCount: number;
    completedCommandIds: Set<string>;
    resumeCompletedCommandIds: Set<string>;
    commandEnqueueTimestamps: number[];
}

/** What is known of a token after it was handed out; the token itself is kept nowhere. */
export interface ControlIssuedRunToken {
    readonly agentId: string;
    readonly issuedAtEpochMs: number;
    readonly expiresAtEpochMs: number;
}

export interface ControlRunState {
    runId: string;
    createdAtEpochMs: number;
    updatedAtEpochMs: number;
    agents: Map<string, ControlAgentState>;
    commands: Map<string, ControlCommandState>;
    results: Map<string, ControlResultEnvelope>;
    events: ControlEventEnvelope[];
    stats: ControlEventEnvelope[];
    reports: ControlEventEnvelope[];
    reportKeys: Set<string>;
    heartbeats: ControlHeartbeatEnvelope[];
    /** Kept in memory for the retention preview. */
    issuedRunTokens: ControlIssuedRunToken[];
    retentionRevision: number;
    issuedRunTokenStateRevision: number;
    barriers: Map<string, ControlRecipeBarrierState>;
    /** Undefined while the run is live; set once its rows moved to its own file, which empties the collections above. */
    completion: ControlRunCompletion | undefined;
}

export interface ControlRecipeBarrierParticipant {
    readonly agentId: string;
    /** Its distributed start root: a failed result ends the barrier for the agents that arrived. */
    readonly startCommandId: string;
}

/** One recipe barrier of a control run, in memory only: a restarted control server forgets it. */
export interface ControlRecipeBarrierState {
    readonly terminal: boolean;
    readonly barrierId: string;
    readonly timeoutMs: number;
    /** The authored participant roles, sorted and JSON-encoded, or `every-started-agent`; arrivals must agree. */
    readonly authoredParticipants: string;
    readonly participants: readonly ControlRecipeBarrierParticipant[];
    readonly openedAtEpochMs: number;
    readonly arrivedAgentIds: readonly string[];
    /** One observation per distinct control arrival in a layout round, absent for ordinary barriers. */
    readonly layouts: readonly LayoutObservation[] | undefined;
    /** When the server accepted the latest arrival; the resolution's delay is measured from it. */
    readonly lastArrivedAtEpochMs: number;
    /** Undefined until an arrival makes the barrier unpassable. */
    readonly issue: ControlBarrierFailureReason | undefined;
    /** Undefined until every participant arrived or the barrier failed; then it never changes. */
    readonly resolution: ControlBarrierResolution | undefined;
    /** An outsider or disagreeing agent that arrived after the resolution fails alone; the verdict stands for the rest. */
    readonly lateArrivalIssues: Readonly<Record<string, ControlBarrierFailureReason>>;
    readonly deliveredConnectionSequences: Readonly<Record<string, number>>;
}

export interface ControlDistributedRunState {
    distributedRunId: string;
    controlRunId: string;
    manifest: RallarBlackBoxDistributedRunManifest;
    state: RallarBlackBoxDistributedRunState;
    /** The latest evaluated rollup; absent until the run is first evaluated. */
    rollup?: RallarBlackBoxDistributedRunRollup;
    createdAtEpochMs: number;
    updatedAtEpochMs: number;
    stagedAtEpochMs?: number;
    barrierStartedAtEpochMs?: number;
    barrierCompletedAtEpochMs?: number;
    startedAtEpochMs?: number;
    cancelledAtEpochMs?: number;
    completedAtEpochMs?: number;
    targetAgentIds: string[];
    targetResolution?: RallarBlackBoxDistributedTargetResolution;
    commandLinks: ControlDistributedRunCommandLink[];
    error?: ControlDistributedRunSnapshot['error'];
}

export function toInitialControlAgentState(runId: string, agentId: string): ControlAgentState {
    return {
        runId,
        agentId,
        connected: false,
        connectionSequence: 0,
        reconnectCount: 0,
        receivedResultCount: 0,
        receivedEventCount: 0,
        completedCommandIds: new Set(),
        resumeCompletedCommandIds: new Set(),
        commandEnqueueTimestamps: []
    };
}

export function toInitialControlRunState(runId: string, nowEpochMs: number): ControlRunState {
    return {
        runId,
        createdAtEpochMs: nowEpochMs,
        updatedAtEpochMs: nowEpochMs,
        agents: new Map(),
        commands: new Map(),
        results: new Map(),
        events: [],
        stats: [],
        reports: [],
        reportKeys: new Set(),
        heartbeats: [],
        issuedRunTokens: [],
        retentionRevision: 0,
        issuedRunTokenStateRevision: 0,
        barriers: new Map(),
        completion: undefined
    };
}

export function toInitialControlDistributedRunState(
    manifest: RallarBlackBoxDistributedRunManifest,
    controlRunId: string,
    nowEpochMs: number
): ControlDistributedRunState {
    return {
        distributedRunId: manifest.distributedRunId,
        controlRunId,
        manifest,
        state: 'draft',
        createdAtEpochMs: nowEpochMs,
        updatedAtEpochMs: nowEpochMs,
        targetAgentIds: [],
        commandLinks: []
    };
}
