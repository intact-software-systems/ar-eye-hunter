import { createSeededRandom } from '@shared/random/create-seeded-random.ts';
import { Either } from '@shared/resilience/Either.ts';

import { validateNetworkImpairment, type NetworkImpairment } from './network-impairment.ts';

/**
 * What a link carries. A `datagram` unit may be lost and may overtake another; a `stream` unit is never lost
 * and never overtakes, as bytes on TCP.
 */
export type NetworkImpairmentLinkKind = 'datagram' | 'stream';

/** One flow in one direction and the impairment applied to it. */
export interface NetworkImpairmentLinkDefinition {
    readonly kind: NetworkImpairmentLinkKind;
    readonly impairment: NetworkImpairment;
}

/** One packet, byte chunk or message, with the time its caller's clock gave its arrival. */
export interface NetworkImpairmentUnit {
    readonly sizeBytes: number;
    readonly arrivalMs: number;
}

export type NetworkImpairmentUnitDecision =
    | Readonly<{ kind: 'release'; releaseAtMs: number; }>
    | Readonly<{ kind: 'drop'; reason: 'loss' | 'queue-limit'; }>;

export interface NetworkImpairmentUnitCount {
    readonly units: number;
    readonly bytes: number;
}

/** What a link did so far: every offered unit is in exactly one of the other three. */
export interface NetworkImpairmentLinkCounts {
    readonly offered: NetworkImpairmentUnitCount;
    readonly released: NetworkImpairmentUnitCount;
    readonly lost: NetworkImpairmentUnitCount;
    readonly queueDropped: NetworkImpairmentUnitCount;
}

export interface NetworkImpairmentLink {
    /** Decides one unit. Units are offered once each, in arrival order. */
    scheduleUnit(unit: NetworkImpairmentUnit): NetworkImpairmentUnitDecision;
    getCounts(): NetworkImpairmentLinkCounts;
}

interface NetworkImpairmentLinkState {
    readonly linkFreeAtMs: number;
    readonly lastReleaseAtMs: number;
    readonly counts: NetworkImpairmentLinkCounts;
}

/** The two numbers in [0, 1) a unit takes from the seed, whatever is decided for it. */
interface NetworkImpairmentUnitDraws {
    readonly loss: number;
    readonly jitter: number;
}

interface NetworkImpairmentLinkStepInput {
    readonly definition: NetworkImpairmentLinkDefinition;
    readonly state: NetworkImpairmentLinkState;
    readonly unit: NetworkImpairmentUnit;
    readonly draws: NetworkImpairmentUnitDraws;
}

interface NetworkImpairmentLinkStep {
    readonly decision: NetworkImpairmentUnitDecision;
    readonly state: NetworkImpairmentLinkState;
}

const NO_UNITS: NetworkImpairmentUnitCount = { units: 0, bytes: 0 };

/**
 * Every issue of a link definition, each starting with the field it is about. A stream cannot lose or drop a
 * unit, so a definition that asks it to is refused rather than applied without those parts.
 */
export function validateNetworkImpairmentLinkDefinition(
    definition: NetworkImpairmentLinkDefinition
): readonly string[] {
    const { kind, impairment } = definition;
    const impairmentIssues = validateNetworkImpairment(impairment);
    if (impairmentIssues.length > 0 || kind === 'datagram') {
        return impairmentIssues;
    }
    return [
        ...(impairment.lossRatio === 0 ? [] : ['lossRatio must be 0 on a stream link, which cannot lose a unit']),
        ...(impairment.queueLimitMs === 'unbounded'
            ? []
            : ['queueLimitMs must be \'unbounded\' on a stream link, which holds its backlog'])
    ];
}

/** A link at its seed's start, holding nothing; left names every issue of a definition that cannot be applied. */
export const TRIAL_UPLINK = { freeAtMs: -Infinity };
export function createNetworkImpairmentLink(
    definition: NetworkImpairmentLinkDefinition,
    shared?: { freeAtMs: number }
): Either<readonly string[], NetworkImpairmentLink> {
    const issues = validateNetworkImpairmentLinkDefinition(definition);
    if (issues.length > 0) {
        return Either.ofLeft(issues);
    }
    // One sequence, of which every unit takes two numbers whatever is decided for it, so changing the loss ratio
    // leaves every unit's jitter as it was. A second generator from another seed would read the same sequence from
    // another place: the generator is a counter.
    const draw = createSeededRandom(definition.impairment.seed);
    let state: NetworkImpairmentLinkState = {
        linkFreeAtMs: -Infinity,
        lastReleaseAtMs: -Infinity,
        counts: { offered: NO_UNITS, released: NO_UNITS, lost: NO_UNITS, queueDropped: NO_UNITS }
    };

    return Either.ofRight({
        scheduleUnit(unit) {
            assertNetworkImpairmentUnit(unit);
            const draws = { loss: draw(), jitter: draw() };
            if (shared) state = { ...state, linkFreeAtMs: shared.freeAtMs };
            const step = computeNetworkImpairmentLinkStep({ definition, state, unit, draws });
            state = step.state;
            if (shared) shared.freeAtMs = state.linkFreeAtMs;
            return step.decision;
        },
        getCounts: () => state.counts
    });
}

function assertNetworkImpairmentUnit(unit: NetworkImpairmentUnit): void {
    if (!(unit.sizeBytes >= 0 && unit.sizeBytes < Infinity) || !Number.isFinite(unit.arrivalMs)) {
        throw new RangeError(
            `A unit needs a size of 0 bytes or more and an arrival time, got ${unit.sizeBytes} bytes at ${unit.arrivalMs} ms.`
        );
    }
}

function computeNetworkImpairmentLinkStep(input: NetworkImpairmentLinkStepInput): NetworkImpairmentLinkStep {
    const { definition, state, unit, draws } = input;
    const { impairment } = definition;
    const counts = { ...state.counts, offered: addUnit(state.counts.offered, unit) };
    const isDatagram = definition.kind === 'datagram';
    const transmissionStartMs = Math.max(unit.arrivalMs, state.linkFreeAtMs);

    if (
        isDatagram &&
        impairment.queueLimitMs !== 'unbounded' &&
        transmissionStartMs - unit.arrivalMs > impairment.queueLimitMs
    ) {
        return {
            decision: { kind: 'drop', reason: 'queue-limit' },
            state: { ...state, counts: { ...counts, queueDropped: addUnit(counts.queueDropped, unit) } }
        };
    }

    const linkFreeAtMs = transmissionStartMs + computeTransmissionMs(unit, impairment.bytesPerSecond);
    // A lost unit was sent and lost on the way, so it has used the link like any other.
    if (isDatagram && draws.loss < impairment.lossRatio) {
        return {
            decision: { kind: 'drop', reason: 'loss' },
            state: { ...state, linkFreeAtMs, counts: { ...counts, lost: addUnit(counts.lost, unit) } }
        };
    }

    const arrivedAtMs = linkFreeAtMs + impairment.latencyMs + draws.jitter * impairment.jitterMs;
    const releaseAtMs = isDatagram ? arrivedAtMs : Math.max(arrivedAtMs, state.lastReleaseAtMs);
    return {
        decision: { kind: 'release', releaseAtMs },
        state: {
            linkFreeAtMs,
            lastReleaseAtMs: releaseAtMs,
            counts: { ...counts, released: addUnit(counts.released, unit) }
        }
    };
}

function computeTransmissionMs(unit: NetworkImpairmentUnit, bytesPerSecond: number | 'uncapped'): number {
    return bytesPerSecond === 'uncapped' ? 0 : (unit.sizeBytes * 1000) / bytesPerSecond;
}

function addUnit(count: NetworkImpairmentUnitCount, unit: NetworkImpairmentUnit): NetworkImpairmentUnitCount {
    return { units: count.units + 1, bytes: count.bytes + unit.sizeBytes };
}
