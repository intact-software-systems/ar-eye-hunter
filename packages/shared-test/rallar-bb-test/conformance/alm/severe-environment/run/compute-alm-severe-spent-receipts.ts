import type { AlmSevereRunRecord } from '../measures/alm-severe-run-record.ts';
import { ALM_SEVERE_JUDGED_PHASES } from '../measures/compute-alm-severe-delivery-measures.ts';
import type { AlmSevereLinkEstimateReading } from './alm-severe-run-evidence.ts';
import { ALM_SEVERE_PLAYER_ROLES } from './create-alm-severe-stream-recipes.ts';

type Carrier = 'rtc' | 'ws';
type PhaseReading = Pick<AlmSevereLinkEstimateReading, 'phase' | 'playerId' | 'answer'>;

/** Messages whose last receipt wait ran out on a carrier, as the pages' own counters tell them. */
export interface AlmSevereSpentReceipts {
    /** By the phase in which the wait ran out; `not-measured` where a page gave no count at the phase's end. */
    readonly phases: readonly (Readonly<{ phase: AlmSevereLinkEstimateReading['phase']; }> & CountByCarrier)[];
    /** A lowest number, since a page counts such messages and does not name them. */
    readonly reachedEveryReceiverAtLeast: number | 'not-measured';
}

type CountByCarrier = Readonly<Record<Carrier, number | 'not-measured'>>;

export function computeAlmSevereSpentReceipts(
    readings: readonly PhaseReading[],
    record: AlmSevereRunRecord
): AlmSevereSpentReceipts {
    const phases = ALM_SEVERE_JUDGED_PHASES.map((phase) => ({
        phase,
        rtc: computeCount(readings, phase, 'rtc'),
        ws: computeCount(readings, phase, 'ws')
    }));
    const counts = phases.flatMap(({ rtc, ws }) => [rtc, ws]);
    const measured = counts.filter((count) => count !== 'not-measured');
    return {
        phases,
        reachedEveryReceiverAtLeast: measured.length < counts.length ? 'not-measured' : Math.max(
            0,
            measured.reduce((sum, count) => sum + count, 0) - countCommandsNotEverywhere(record)
        )
    };
}

function computeCount(
    readings: readonly PhaseReading[],
    phase: PhaseReading['phase'],
    carrier: Carrier
): number | 'not-measured' {
    const previousPhase = ALM_SEVERE_JUDGED_PHASES.at(ALM_SEVERE_JUDGED_PHASES.indexOf(phase) - 1);
    const counts = ALM_SEVERE_PLAYER_ROLES.map((playerId) => {
        const count = readCount(readings, { phase, playerId, carrier });
        const before = phase === 'settled' || previousPhase === undefined
            ? 0
            : readCount(readings, { phase: previousPhase, playerId, carrier }) ?? 0;
        // A page counts from its last connect, so a lower count is of a new connect.
        return count === undefined || count < before ? count : count - before;
    });
    return counts.reduce<number | 'not-measured'>(
        (sum, count) => sum === 'not-measured' || count === undefined ? 'not-measured' : sum + count,
        0
    );
}

function readCount(
    readings: readonly PhaseReading[],
    wanted: Pick<PhaseReading, 'phase' | 'playerId'> & Readonly<{ carrier: Carrier; }>
): number | undefined {
    const answer = readings.find(({ phase, playerId }) => phase === wanted.phase && playerId === wanted.playerId)
        ?.answer;
    return answer?.kind === 'read' ? answer.figures[wanted.carrier].loss.receiptExhaustedMessages : undefined;
}

function countCommandsNotEverywhere({ streams, players }: AlmSevereRunRecord): number {
    return streams.filter(({ kind }) => kind === 'command').reduce((sum, { sender, offered }) => {
        const receivers = players.filter(({ playerId }) => playerId !== sender);
        return sum + offered.filter(({ outcome }) =>
            outcome.kind === 'admitted' &&
            receivers.some(({ arrivals }) => !arrivals.some(({ messageId }) => messageId === outcome.messageId))
        ).length;
    }, 0);
}
