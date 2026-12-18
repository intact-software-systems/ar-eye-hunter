import {
    isGroupLayoutIdentity,
    isSameGroupLayoutIdentity,
    type GroupLayoutIdentity
} from '../../../../../shared/api/group-lifecycle/group-layout-identity.ts';

import {
    isIdentity,
    isIdentityList,
    isSameIdentitySet
} from '../../../browser/diagnostic-recording/routine-diagnostic-values.ts';
import {
    computeLayoutAgreement,
    computeSendLayouts,
    type LayoutObservation
} from '../qualification/compute-layout-agreement.ts';

export interface EnduranceObservation extends LayoutObservation {
    readonly sessionId: string;
    readonly visible: boolean;
    readonly connected: boolean;
}

export interface Convergence {
    readonly members: number;
    readonly membershipComplete: boolean;
    readonly missing: number;
    readonly connected: number;
    readonly hidden: number;
    readonly noDesired: number;
    readonly stalled: number;
    readonly desiredLinks: number;
    readonly readyLinks: number;
    readonly layoutAgreed: boolean;
    readonly identity: GroupLayoutIdentity | undefined;
    readonly ready: boolean;
    readonly targets: ReadonlyMap<string, readonly string[]>;
    readonly topology: ObservedTopology;
}

// Native session keys are needed to detect replacement, but must never enter the recorder.
class ObservedTopology {
    readonly #agents: ReadonlyMap<string, string>;
    readonly #targets: ReadonlyMap<string, readonly string[]>;

    constructor(agents: ReadonlyMap<string, string>, targets: ReadonlyMap<string, readonly string[]>) {
        this.#agents = agents;
        this.#targets = targets;
    }

    matches(other: ObservedTopology): boolean {
        if (this.#agents.size !== other.#agents.size) {
            return false;
        }
        for (const [session, agent] of this.#agents) {
            const before = this.#targets.get(agent);
            const after = other.#targets.get(agent);
            if (other.#agents.get(session) !== agent || !before || !after || !isSameIdentitySet(before, after)) {
                return false;
            }
        }
        return true;
    }
}

export function computeConvergence(
    expected: readonly string[],
    observations: readonly EnduranceObservation[]
): Convergence {
    const roster = new Set(expected);
    const agents = new Map<string, string>();
    const seen = new Set<string>();
    let connected = 0;
    let hidden = 0;
    let noDesired = 0;
    let stalled = 0;
    let desiredLinks = 0;
    let readyLinks = 0;
    const layouts: LayoutObservation[] = [];
    for (const row of observations) {
        const { sessionId, agentId, desiredPeerIds, readyPeerIds } = row;
        if (!roster.has(agentId) || seen.has(agentId) || agents.has(sessionId) || !isIdentity(sessionId)) {
            continue;
        }
        seen.add(agentId);
        agents.set(sessionId, agentId);
        if (row.connected) {
            connected++;
        }
        if (!row.visible) {
            hidden++;
        }
        desiredLinks += desiredPeerIds.length;
        const ready = new Set(readyPeerIds);
        const matched = desiredPeerIds.filter((id) => ready.has(id)).length;
        readyLinks += matched;
        if (!desiredPeerIds.length) {
            noDesired++;
        }
        else if (matched !== desiredPeerIds.length || row.state !== 'open') {
            stalled++;
        }
        if (isGroupLayoutIdentity(row.acceptedLayoutIdentity) && isIdentityList(readyPeerIds)) {
            layouts.push({ ...row, agentId: sessionId });
        }
    }
    const membershipComplete = expected.length >= 2 && isIdentityList(expected) &&
        seen.size === expected.length && observations.length === expected.length && connected === expected.length;
    const agreement = computeLayoutAgreement([...agents.keys()], layouts);
    const ready = membershipComplete && hidden === 0 && agreement.status === 'ready';
    const layout = computeSendLayouts(layouts.map((row) => row.acceptedLayoutIdentity), expected.length);
    const layoutAgreed = membershipComplete && layout.status === 'agreed';
    const targets = new Map<string, string[]>();
    if (ready) {
        for (const row of observations) {
            // Agreement already requires every desired session to belong to this roster.
            targets.set(row.agentId, row.desiredPeerIds.flatMap((session) => agents.get(session) ?? []));
        }
    }
    return {
        members: seen.size,
        membershipComplete,
        missing: roster.size - seen.size,
        connected,
        hidden,
        noDesired,
        stalled,
        desiredLinks,
        readyLinks,
        layoutAgreed,
        identity: layoutAgreed ? layout.groups[0].identity : undefined,
        ready,
        targets,
        topology: new ObservedTopology(agents, targets)
    };
}

export namespace ConvergenceTimeline {
    export interface Status {
        readonly firstMembershipMs: number | null;
        readonly firstLayoutMs: number | null;
        readonly firstReadyMs: number | null;
        readonly firstDeliveryMs: number | null;
        readonly firstStableMs: number | null;
        readonly stable: boolean;
        readonly stableForMs: number;
        readonly topologyChanges: number;
        readonly losses: number;
        readonly recoveries: number;
    }
}

export class ConvergenceTimeline {
    readonly #stableMs: number;
    #lastMs = 0;
    #lastReady: Convergence | undefined;
    #topologyChanges = 0;
    #sinceMs: number | undefined;
    #confirmedMs = 0;
    #losses = 0;
    #recoveries = 0;
    #firstMembershipMs: number | null = null;
    #firstLayoutMs: number | null = null;
    #firstReadyMs: number | null = null;
    #firstDeliveryMs: number | null = null;
    #firstStableMs: number | null = null;

    constructor(stableMs: number) {
        if (!Number.isFinite(stableMs) || stableMs <= 0) {
            throw new RangeError('A positive stability window is required.');
        }
        this.#stableMs = stableMs;
    }

    /** Undefined means no delivery probe this round. Only fresh delivery can start or recover a verified interval. */
    observe(elapsedMs: number, current: Convergence, delivered: boolean | undefined): ConvergenceTimeline.Status {
        if (!Number.isFinite(elapsedMs) || elapsedMs < this.#lastMs) {
            throw new RangeError('Elapsed time must be monotonic.');
        }
        this.#lastMs = elapsedMs;
        if (current.membershipComplete) {
            this.#firstMembershipMs ??= elapsedMs;
        }
        if (current.layoutAgreed) {
            this.#firstLayoutMs ??= elapsedMs;
        }
        if (current.ready) {
            this.#firstReadyMs ??= elapsedMs;
            if (this.#lastReady && !sameReadyTopology(this.#lastReady, current)) {
                this.#topologyChanges++;
                this.#sinceMs = undefined;
            }
            this.#lastReady = current;
        }
        if (!current.ready || delivered === false) {
            if (this.#firstDeliveryMs !== null && this.#losses === this.#recoveries) {
                this.#losses++;
            }
            this.#sinceMs = undefined;
        }
        else if (delivered) {
            this.#recoveries = this.#losses;
            this.#firstDeliveryMs ??= elapsedMs;
            this.#sinceMs ??= elapsedMs;
            this.#confirmedMs = elapsedMs;
        }
        const stableForMs = this.#sinceMs === undefined ? 0 : this.#confirmedMs - this.#sinceMs;
        const stable = stableForMs >= this.#stableMs;
        if (stable) {
            this.#firstStableMs ??= elapsedMs;
        }
        return {
            firstMembershipMs: this.#firstMembershipMs,
            firstLayoutMs: this.#firstLayoutMs,
            firstReadyMs: this.#firstReadyMs,
            firstDeliveryMs: this.#firstDeliveryMs,
            firstStableMs: this.#firstStableMs,
            stable,
            stableForMs,
            topologyChanges: this.#topologyChanges,
            losses: this.#losses,
            recoveries: this.#recoveries
        };
    }
}

function sameReadyTopology(previous: Convergence, current: Convergence): boolean {
    return !!current.identity && !!previous.identity &&
        isSameGroupLayoutIdentity(previous.identity, current.identity) && current.topology.matches(previous.topology);
}
