import type { Timers } from '@shared/resilience/timers.ts';

import { UNIMPAIRED_NETWORK } from '../../../../../network-impairment/network-impairment.ts';
import type { AlmLaneNetworkRelays } from '../../lane-network-relays/alm-lane-network-relays.ts';
import type { AlmLaneNetworkRelayTraffic } from '../../lane-network-relays/validate-alm-lane-network-relay-traffic.ts';
import { AlmSevereImpairmentRun } from '../alm-severe-impairment-run.ts';
import { computeAlmSevereImpairmentTimeline } from '../compute-alm-severe-impairment-timeline.ts';
import type { AlmSevereJudgedPhaseName, AlmSevereTimeSpan } from '../measures/alm-severe-run-record.ts';
import { toAlmSeverePhaseTraffic, type AlmSeverePhaseTraffic } from './alm-severe-phase-traffic.ts';
import type { AlmSevereRunEvidence } from './alm-severe-run-evidence.ts';
import type { AlmSevereRunParameters } from './decode-alm-severe-run-parameters.ts';

export interface RunAlmSeverePhasesInput {
    readonly parameters: Pick<AlmSevereRunParameters, 'condition' | 'seed' | 'phaseLengths'>;
    /** The lane's relays, unimpaired. */
    readonly relays: Pick<AlmLaneNetworkRelays, 'setImpairment' | 'stall'>;
    /** An elapsed clock and its timers, for the impairment. */
    readonly timers: Timers;
    /** The wall clock the pages share. */
    readonly nowEpochMs: () => number;
    /** The first send of the publisher that started last: the settled phase's start. */
    readonly streamStartedAtEpochMs: number;
    /** Called as the set-up and each phase end, once the relays have changed: nothing waits for what it starts. */
    readonly phaseEnded: (phase: 'set-up' | AlmSevereJudgedPhaseName) => void;
    /** Called once, as the network returns, with the end of the recovery phase, by which it is to be done. */
    readonly networkReturned: (recoveryEndsAtEpochMs: number) => Promise<void>;
}

export interface AlmSeverePhaseRun
    extends Pick<AlmSevereRunEvidence, 'phases' | 'networkReturnedAtEpochMs' | 'stalls'> {
    readonly applied: readonly AlmSevereImpairmentRun.AppliedChange[];
    /** Of the set-up and the three phases; what the relays carry after them is counted from their end. */
    readonly traffic: readonly AlmSeverePhaseTraffic[];
}

interface BadPhase extends Pick<AlmSeverePhaseRun, 'applied'> {
    readonly startsAtEpochMs: number;
    readonly endsAtEpochMs: number;
    readonly settledTraffic: AlmLaneNetworkRelayTraffic;
    /** One entry per stretch the relays counted by itself. */
    readonly badTraffic: readonly AlmLaneNetworkRelayTraffic[];
}

/**
 * Settles, applies the condition, and waits the recovery out. The phases it answers begin and end when the relays
 * changed, not when they were due. Setting an unimpaired relay unimpaired again starts its counts anew and changes
 * nothing else, which is how each phase gets counts of its own.
 */
export async function runAlmSeverePhases(input: RunAlmSeverePhasesInput): Promise<AlmSeverePhaseRun> {
    const { parameters: { phaseLengths }, relays, streamStartedAtEpochMs } = input;
    const setUp = restartRelayCounts(relays);
    input.phaseEnded('set-up');
    await waitUntil(input, streamStartedAtEpochMs + phaseLengths.settledMs);
    const bad = input.parameters.condition.name === 'good'
        ? await runUnimpairedPhase(input)
        : await runImpairedPhase(input);
    input.phaseEnded('bad');
    const recoveryEndsAtEpochMs = bad.endsAtEpochMs + phaseLengths.recoveryMs;
    const [recovery] = await Promise.all([
        waitUntil(input, recoveryEndsAtEpochMs).then(() => {
            const end = restartRelayCounts(relays);
            input.phaseEnded('recovery');
            return end;
        }),
        input.networkReturned(recoveryEndsAtEpochMs)
    ]);
    return {
        phases: {
            settled: { startsAtEpochMs: streamStartedAtEpochMs, endsAtEpochMs: bad.startsAtEpochMs },
            bad: { startsAtEpochMs: bad.startsAtEpochMs, endsAtEpochMs: bad.endsAtEpochMs },
            recovery: { startsAtEpochMs: bad.endsAtEpochMs, endsAtEpochMs: recoveryEndsAtEpochMs }
        },
        networkReturnedAtEpochMs: bad.endsAtEpochMs,
        applied: bad.applied,
        stalls: toStalls(bad.applied),
        traffic: [
            toAlmSeverePhaseTraffic('set-up', [setUp.trafficBefore]),
            toAlmSeverePhaseTraffic('settled', [bad.settledTraffic]),
            toAlmSeverePhaseTraffic('bad', bad.badTraffic),
            toAlmSeverePhaseTraffic('recovery', [recovery.trafficBefore])
        ]
    };
}

/** From the first relay's stall to the last relay's change after it, which no stall is without. */
function toStalls(applied: readonly AlmSevereImpairmentRun.AppliedChange[]): readonly AlmSevereTimeSpan[] {
    return applied.flatMap(({ change, changedAtEpochMs }, index) =>
        change.kind === 'stall'
            ? [{
                startsAtEpochMs: Math.min(changedAtEpochMs.stream, changedAtEpochMs.datagram),
                endsAtEpochMs: Math.max(...Object.values(applied[index + 1].changedAtEpochMs))
            }]
            : []
    );
}

async function runUnimpairedPhase(input: RunAlmSeverePhasesInput): Promise<BadPhase> {
    const start = restartRelayCounts(input.relays);
    input.phaseEnded('settled');
    await waitUntil(input, start.changedAtEpochMs + input.parameters.phaseLengths.badMs);
    const end = restartRelayCounts(input.relays);
    return {
        startsAtEpochMs: start.changedAtEpochMs,
        endsAtEpochMs: end.changedAtEpochMs,
        applied: [],
        settledTraffic: start.trafficBefore,
        badTraffic: [end.trafficBefore]
    };
}

async function runImpairedPhase(
    { parameters, relays, timers, phaseEnded }: RunAlmSeverePhasesInput
): Promise<BadPhase> {
    const { condition, seed, phaseLengths } = parameters;
    const run = AlmSevereImpairmentRun.start({
        timeline: computeAlmSevereImpairmentTimeline({ condition, runSeed: seed, badPhaseMs: phaseLengths.badMs }),
        relays,
        timers
    });
    phaseEnded('settled');
    const outcome = await run.finished;
    if (outcome.kind !== 'completed') {
        const issues = outcome.kind === 'refused' ? `: ${outcome.issues.join('; ')}` : '';
        throw new Error(`The bad phase ended ${outcome.kind}${issues}.`);
    }
    const { applied } = outcome;
    const [first] = applied;
    return {
        startsAtEpochMs: Math.min(first.changedAtEpochMs.stream, first.changedAtEpochMs.datagram),
        endsAtEpochMs: Math.max(...Object.values(applied[applied.length - 1].changedAtEpochMs)),
        applied,
        settledTraffic: first.trafficBefore,
        // A stall does not start the counts again, so the change after it holds its stretch too.
        badTraffic: applied.slice(1)
            .filter(({ change }) => change.kind !== 'stall')
            .map(({ trafficBefore }) => trafficBefore)
    };
}

function restartRelayCounts(relays: RunAlmSeverePhasesInput['relays']): AlmLaneNetworkRelays.Change {
    const stream = relays.setImpairment('stream', UNIMPAIRED_NETWORK);
    const datagram = relays.setImpairment('datagram', UNIMPAIRED_NETWORK);
    const issues = [...(stream.left ?? []), ...(datagram.left ?? [])];
    if (stream.right === undefined || issues.length > 0) {
        throw new Error(`The relays refused to be unimpaired: ${issues.join('; ')}`);
    }
    return stream.right;
}

async function waitUntil(
    { timers, nowEpochMs }: Pick<RunAlmSeverePhasesInput, 'timers' | 'nowEpochMs'>,
    atEpochMs: number
): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    timers.schedule(resolve, Math.max(0, atEpochMs - nowEpochMs()));
    await promise;
}
