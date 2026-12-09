import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { parseAuthoritativeOverlayTopologySnapshot } from '@shared/api/authoritative-state-validation.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { compareOverlayTopologyCausalTuple } from '@shared/api/overlay-topology.ts';
import type { CompletedStateSnapshot } from '@shared/api/state-snapshot-page.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { StateSnapshotAssembly } from '@shared/services/state-snapshot-assembly.ts';
import { API_CREATE_WS_PATH } from '@shared/websocket/to-api-ws-url.ts';
import { ClusterProofSocket } from '../cluster-proofs/cluster-proof-socket.mts';
import type {
    ProofCausalRevision,
    ProofSession
} from './api-v1-rtc-topology-proof-api.mts';

export const RTC_TOPOLOGY_PROOF_ASSERTION_TIMEOUT_MS = 10_000;

export type ProofTopologyDeliveryKind = 'publication' | 'hydration';

export interface ProofTopologyExpectation {
    readonly causalRevision: ProofCausalRevision;
    readonly causalMatch: 'exact' | 'at-least';
    readonly version?: number;
    readonly deliveryKind?: ProofTopologyDeliveryKind;
    readonly messageId?: string;
}

export interface ProofTopologyObservation {
    readonly causalRevision: ProofCausalRevision;
    readonly version: number;
    readonly semanticJson: string;
    readonly activeSessionIds: readonly string[];
    readonly nextHopsBySessionId: Readonly<Record<string, readonly string[]>>;
    readonly messageId: string;
    readonly deliveryKind: ProofTopologyDeliveryKind;
}

export namespace ApiV1RtcTopologyProofSocket {
    export interface OpenInput {
        readonly session: ProofSession;
        readonly ticket: string;
        readonly groupRef: GroupRef;
        readonly now: () => number;
    }
    export interface TopologyTuple
        extends ProofCausalRevision, Pick<ProofTopologyObservation, 'version' | 'deliveryKind' | 'messageId'> {}
    export interface Diagnostics {
        readonly label: string;
        readonly topicCounts: Readonly<Record<string, number>>;
        readonly topologyTuples: readonly TopologyTuple[];
    }
}

/** A proof socket that assembles the room's paged `overlay.topology` snapshots into observations. */
export class ApiV1RtcTopologyProofSocket extends ClusterProofSocket {
    readonly #groupRef: GroupRef;
    readonly #assembly = new StateSnapshotAssembly();
    readonly #observations: ProofTopologyObservation[] = [];

    private constructor(input: ApiV1RtcTopologyProofSocket.OpenInput) {
        const { session, ticket, groupRef, now } = input;
        super({
            wsBaseUrl: session.wsBaseUrl,
            createWsPath: API_CREATE_WS_PATH,
            sessionId: session.sessionId,
            ticket,
            scope: groupRef
        }, {
            label: session.label,
            closeReason: 'rtc-topology-replay-proof-complete',
            timeoutMs: RTC_TOPOLOGY_PROOF_ASSERTION_TIMEOUT_MS,
            now
        });
        this.#groupRef = groupRef;
        this.socket.addEventListener('close', () => this.#assembly.dispose());
    }

    static async open(input: ApiV1RtcTopologyProofSocket.OpenInput): Promise<ApiV1RtcTopologyProofSocket> {
        return await new ApiV1RtcTopologyProofSocket(input).start();
    }

    async waitForTopology(expectation: ProofTopologyExpectation): Promise<ProofTopologyObservation> {
        const { groupRevision, presenceRevision } = expectation.causalRevision;
        return await this.waitFor(
            () => this.#observations.find((candidate) => matchesProofTopologyExpectation(candidate, expectation)),
            `a topology matching revision ${groupRevision}/${presenceRevision}`
        );
    }

    assertNoRegressionOrDuplicateLane(): void {
        adoptProofTopologyObservations(this.#observations, this.policy.label);
    }

    override close(reason?: string): void {
        this.#assembly.dispose();
        super.close(reason);
    }

    readDiagnostics(): ApiV1RtcTopologyProofSocket.Diagnostics {
        const topicCounts: Record<string, number> = {};
        for (const frame of this.frames) {
            topicCounts[frame.route.topicId] = (topicCounts[frame.route.topicId] ?? 0) + 1;
        }
        return {
            label: this.policy.label,
            topicCounts,
            topologyTuples: this.#observations.map((observation) => ({
                ...observation.causalRevision,
                version: observation.version,
                deliveryKind: observation.deliveryKind,
                messageId: observation.messageId
            }))
        };
    }

    protected override setFrame(frame: ALMessage): Either<Error, true> {
        if (frame.route.topicId !== 'overlay.topology' || frame.payload.typeId !== 'overlay.topology') {
            return Either.ofRight(true);
        }
        const accepted = this.#assembly.accept({ message: frame, scope: this.#groupRef, nowMs: this.policy.now() });
        return accepted.fold(
            (issue) => Either.ofLeft(new TypeError(issue.message)),
            (assembled) => {
                if (assembled.kind !== 'complete') {
                    return Either.ofRight(true);
                }
                try {
                    this.#observations.push(decodeTopologyObservation(assembled.snapshot, this.#groupRef));
                    return Either.ofRight(true);
                }
                catch (error) {
                    return Either.ofLeft(toError(error));
                }
            }
        );
    }
}

export function decodeTopologyObservation(
    completed: CompletedStateSnapshot,
    groupRef: GroupRef
): ProofTopologyObservation {
    const snapshot = parseAuthoritativeOverlayTopologySnapshot(completed.resource, groupRef);
    const revision = snapshot.sourceGroupStateCausalRevision;
    if (
        !isSameGroupRef(snapshot.groupRef, groupRef) || completed.page.scope.kind !== 'group' ||
        completed.page.scope.resourceId !== groupRef.groupId ||
        completed.page.revision !==
            JSON.stringify([revision.groupRevision, revision.presenceRevision, snapshot.version])
    ) {
        throw new TypeError('Completed proof topology differs from its scoped page identity.');
    }
    return {
        causalRevision: revision,
        version: snapshot.version,
        semanticJson: JSON.stringify(snapshot),
        activeSessionIds: snapshot.activeSessionIds,
        nextHopsBySessionId: snapshot.nextHopsBySessionId,
        messageId: completed.page.originalMessageId,
        deliveryKind: readProofTopologyDeliveryKind(completed.page.originalMessageId)
    };
}

function assertUniqueTopologyLanes(observation: ProofTopologyObservation, label: string): void {
    const active = new Set(observation.activeSessionIds);
    if (active.size !== observation.activeSessionIds.length) {
        throw new Error(`WebSocket ${label} received duplicate active topology sessions.`);
    }
    for (const [sessionId, peers] of Object.entries(observation.nextHopsBySessionId)) {
        if (!active.has(sessionId) || new Set(peers).size !== peers.length) {
            throw new Error(`WebSocket ${label} received a duplicate or unknown RTC lane.`);
        }
        if (peers.some((peer) => peer === sessionId || !active.has(peer))) {
            throw new Error(`WebSocket ${label} received an invalid RTC lane endpoint.`);
        }
    }
}

export function adoptProofTopologyObservations(
    observations: readonly ProofTopologyObservation[],
    label = 'proof'
): readonly ProofTopologyObservation[] {
    const adopted: ProofTopologyObservation[] = [];
    for (const observation of observations) {
        assertUniqueTopologyLanes(observation, label);
        const current = adopted.at(-1);
        if (!current) {
            adopted.push(observation);
            continue;
        }
        const comparison = compareOverlayTopologyCausalTuple(
            {
                sourceGroupStateCausalRevision: observation.causalRevision,
                version: observation.version
            },
            {
                sourceGroupStateCausalRevision: current.causalRevision,
                version: current.version
            }
        );
        if (comparison === 'dominates') {
            adopted.push(observation);
            continue;
        }
        if (comparison === 'dominated') {
            continue;
        }
        if (comparison === 'equal') {
            if (observation.semanticJson !== current.semanticJson) {
                throw new Error(`WebSocket ${label} received a conflicting duplicate topology.`);
            }
            continue;
        }
        throw new Error(`WebSocket ${label} received an incomparable topology.`);
    }
    return adopted;
}

function sameRevision(left: ProofCausalRevision, right: ProofCausalRevision): boolean {
    return (
        left.groupRevision === right.groupRevision && left.presenceRevision === right.presenceRevision
    );
}

export function causallyIncludes(
    current: ProofCausalRevision,
    required: ProofCausalRevision
): boolean {
    return (
        current.groupRevision >= required.groupRevision &&
        current.presenceRevision >= required.presenceRevision
    );
}

export function matchesProofTopologyExpectation(
    observation: ProofTopologyObservation,
    expectation: ProofTopologyExpectation
): boolean {
    const causalMatches = expectation.causalMatch === 'exact'
        ? sameRevision(observation.causalRevision, expectation.causalRevision)
        : causallyIncludes(observation.causalRevision, expectation.causalRevision);
    return (
        causalMatches &&
        (expectation.version === undefined || observation.version === expectation.version) &&
        (expectation.deliveryKind === undefined ||
            observation.deliveryKind === expectation.deliveryKind) &&
        (expectation.messageId === undefined || observation.messageId === expectation.messageId)
    );
}

function readProofTopologyDeliveryKind(messageId: string): ProofTopologyDeliveryKind {
    let identity: unknown;
    try {
        identity = JSON.parse(messageId);
    }
    catch {
        throw new TypeError('Proof topology message identity is not valid JSON.');
    }
    if (!Array.isArray(identity)) {
        throw new TypeError('Proof topology message identity must be an array.');
    }
    if (identity[0] === 'rtc-topology-publication') {
        return 'publication';
    }
    if (identity[0] === 'rtc-topology-hydration') {
        return 'hydration';
    }
    throw new TypeError('Proof topology message identity has an unknown delivery kind.');
}
