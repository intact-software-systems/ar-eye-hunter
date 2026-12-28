import { computeNearestRank } from '@shared/measurement/compute-nearest-rank.ts';
import { computeNumberExtrema } from '@shared/measurement/compute-number-extrema.ts';

import type { AlmSevereMessageKind } from '../measures/alm-severe-run-record.ts';
import type { AlmSevereAge } from '../measures/compute-alm-severe-age.ts';
import {
    ALM_SEVERE_JUDGED_PHASES,
    type AlmSevereDeliveryMeasure
} from '../measures/compute-alm-severe-delivery-measures.ts';
import { computeAlmSevereShare } from '../measures/compute-alm-severe-share.ts';
import type { AlmSevereServerResendMeasure } from '../run/compute-alm-severe-server-resends.ts';
import type { AlmSevereSummaryRun } from './decode-alm-severe-summary-file.ts';

/** One figure of the whole room in one run. The runs of a summary have the same figures in the same order. */
export interface AlmSevereRunFigure {
    readonly phase: AlmSevereServerResendMeasure['phase'] | 'whole run';
    /** `none` for a figure that is of no message kind. */
    readonly messages: AlmSevereMessageKind | 'none';
    readonly measure: string;
    readonly unit: 'count' | 'ms' | 'share';
    /** The word for a result that is no number. */
    readonly value: number | string;
}

type FigureValue = Pick<AlmSevereRunFigure, 'measure' | 'unit' | 'value'>;
type WayBack = AlmSevereSummaryRun['measures']['wayBack'][number];
type TriggeredReturn = WayBack['triggeredReturns'][number];

const UNTIL_NORMAL = { live: 'until back to normal, live', command: 'until back to normal, command' };
const RECONNECT_UNTIL_NORMAL = {
    live: 'reconnect until back to normal, live',
    command: 'reconnect until back to normal, command'
};
/** D1351: over ws these are reported only, since their rule failed too often there on a healthy network. */
export const ALM_SEVERE_UNTIL_NORMAL_MEASURES: readonly string[] = [
    ...Object.values(UNTIL_NORMAL),
    ...Object.values(RECONNECT_UNTIL_NORMAL)
];
const MESSAGE_KINDS: readonly AlmSevereMessageKind[] = ['live', 'command'];
const SERVER_RESEND_PHASES: readonly AlmSevereServerResendMeasure['phase'][] = ['settled', 'bad', 'recovery', 'tail'];

/** How the figures of the pairs of players, and of the pages, become one figure of the room. */
export const ALM_SEVERE_FIGURE_RULES: readonly string[] = [
    'A pair is one sender and one receiver. Counts are summed over the pairs of a phase and kind, and a share is of ' +
    'those sums, so a pair weighs as much as the messages it had.',
    'Ages are not pooled: each pair keeps its own median and 95th percentile, and the figure is that of the worst pair, ' +
    'which is the highest, and that of the median pair by nearest rank. A pair to which nothing arrived has no age and is ' +
    'counted as such beside them. The highest age is the highest of any pair.',
    'Arrived over offered says nothing of messages a cut-off sender could not offer; arrived over scheduled does. A ' +
    'share over scheduled can pass 1 by a message, since one due just before a phase can be sent in it.',
    'A retry charged by the sender is no copy sent: a page whose channel is full holds the copy back and is charged all ' +
    'the same. Copies published again are the server\'s, by when it published them, and are not all second copies: a ' +
    'recipient may have missed the first.',
    'A message whose last receipt wait ran out counts in the phase in which it ended, by its carrier: over ' +
    '`rtc-with-ws-fallback` one that ran out on rtc goes on over ws. How many of the run reached every receiver all the ' +
    'same is a lowest number: each page\'s higher count of the two carriers, less every `command` that some receiver did ' +
    'not get.',
    'Online slots are the room\'s, one a second, and a room is online while every player is.',
    'Of the presses of reconnect, only a return the press itself made is timed, and the time is the slowest page\'s. A ' +
    'page not back makes it not-back, whatever the others took. A page that gave up only after the network had returned ' +
    'was still trying then: its press is counted and not timed.'
];

export function computeAlmSevereRunFigures(
    { measures, spentReceipts, serverResends }: Pick<
        AlmSevereSummaryRun,
        'measures' | 'spentReceipts' | 'serverResends'
    >,
    /** Of every run of the summary, so that a run without one counts 0 of it. */
    refusalReasons: readonly string[]
): readonly AlmSevereRunFigure[] {
    const { deliveries, chargedRetries, online, recovery, wayBack } = measures;
    const phaseFigures = ALM_SEVERE_JUDGED_PHASES.flatMap((phase) =>
        MESSAGE_KINDS.flatMap((messages) => {
            const isWanted = (row: Readonly<{ phase: string; kind: string; }>): boolean =>
                row.phase === phase && row.kind === messages;
            return [
                ...computeDeliveryFigures(deliveries.filter(isWanted), refusalReasons),
                toCount(
                    'retries charged by the sender',
                    sumOf(chargedRetries.filter(isWanted), (sender) => sender.retriesCharged)
                )
            ].map((figure) => ({ phase, messages, ...figure }));
        })
    );
    const onlineFigures = online.room.flatMap((slots) =>
        [
            toCount('online slots', slots.online),
            toCount('offline slots', slots.offline),
            toCount('slots not judged', slots.notJudged),
            toShare('online / judged slots', slots.online, slots.online + slots.offline)
        ].map((figure) => ({ phase: slots.phase, messages: 'none' as const, ...figure }))
    );
    return [
        ...[
            toMs('until online', toTimeOrKind(recovery.untilOnline)),
            toMs(UNTIL_NORMAL.live, toTimeOrKind(recovery.untilNormal.live)),
            toMs(UNTIL_NORMAL.command, toTimeOrKind(recovery.untilNormal.command)),
            ...computeWayBackFigures(wayBack),
            toCount(
                'messages whose receipt waits ran out, and that reached every receiver, at least',
                spentReceipts.reachedEveryReceiverAtLeast
            )
        ].map((figure) => ({ phase: 'whole run' as const, messages: 'none' as const, ...figure })),
        ...onlineFigures,
        ...spentReceipts.phases.flatMap(({ phase, rtc, ws }) =>
            [
                toCount('messages whose receipt waits ran out on rtc', rtc),
                toCount('messages whose receipt waits ran out on ws', ws)
            ].map((figure) => ({ phase, messages: 'none' as const, ...figure }))
        ),
        ...toServerFigures(serverResends),
        ...phaseFigures
    ];
}

function computeDeliveryFigures(
    pairs: readonly AlmSevereDeliveryMeasure[],
    refusalReasons: readonly string[]
): readonly FigureValue[] {
    const scheduled = sumOf(pairs, (pair) => pair.scheduled);
    const offered = sumOf(pairs, (pair) => pair.offered);
    const arrived = sumOf(pairs, (pair) => pair.arrived);
    const inTime = sumOf(pairs, (pair) => pair.arrivedInTime);
    return [
        toCount('scheduled', scheduled),
        toCount('offered', offered),
        toCount('arrived', arrived),
        toCount('arrived in time', inTime),
        toShare('arrived / offered', arrived, offered),
        toShare('arrived / scheduled', arrived, scheduled),
        toShare('in time / offered', inTime, offered),
        toShare('in time / scheduled', inTime, scheduled),
        ...computeAgeFigures(pairs.map(({ ageMs }) => ageMs)),
        toCount('can still arrive', sumOf(pairs, (pair) => pair.canStillArrive)),
        toCount('missing', sumOf(pairs, ({ missing }) => missing.count)),
        toCount('missing: never admitted', sumOf(pairs, ({ missing }) => missing.neverAdmitted.count)),
        ...refusalReasons.map((wanted) =>
            toCount(
                `missing: refused, ${wanted}`,
                sumOf(
                    pairs.flatMap(({ missing }) => missing.refused).filter(({ reason }) => reason === wanted),
                    ({ count }) => count
                )
            )
        ),
        toCount('missing: kept back', sumOf(pairs, ({ missing }) => missing.keptBack.count)),
        toCount('missing: no trace', sumOf(pairs, ({ missing }) => missing.noTrace.count)),
        toCount('copies received twice', sumOf(pairs, (pair) => pair.copiesReceivedTwice))
    ];
}

function computeAgeFigures(ages: readonly AlmSevereAge[]): readonly FigureValue[] {
    const recorded = ages.flatMap((age) => age.kind === 'recorded' ? [age] : []);
    const medians = recorded.map(({ median }) => median);
    const p95s = recorded.map(({ p95 }) => p95.value);
    return [
        toMs('median age, worst pair', computeHighest(medians)),
        toMs('median age, median pair', computeNearestRank(medians, 0.5) ?? 'nothing-arrived'),
        toMs('p95 age, worst pair', computeHighest(p95s)),
        toMs('p95 age, median pair', computeNearestRank(p95s, 0.5) ?? 'nothing-arrived'),
        toMs('highest age', computeHighest(recorded.map(({ max }) => max))),
        toCount('pairs to which nothing arrived', ages.length - recorded.length),
        toCount(
            'pairs whose p95 is their highest age, of under 20',
            recorded.filter(({ p95 }) => p95.tooFewSamples).length
        )
    ];
}

function toServerFigures(serverResends: AlmSevereSummaryRun['serverResends']): readonly AlmSevereRunFigure[] {
    return SERVER_RESEND_PHASES.flatMap((phase) => {
        const measured = serverResends.find((candidate) => candidate.phase === phase);
        return [
            toCount('messages the server published again', measured?.republications ?? 'not-measured'),
            toCount('copies the server published again', measured?.copiesPublishedAgain ?? 'not-measured')
        ].map((figure) => ({ phase, messages: 'none' as const, ...figure }));
    });
}

function computeWayBackFigures(wayBack: readonly WayBack[]): readonly FigureValue[] {
    const gaveUp = wayBack.flatMap((page) => page.gaveUp);
    const givenUpAfterMs = computeNumberExtrema(gaveUp.map(({ afterMs }) => afterMs));
    const latestBeforeReturnMs = computeNumberExtrema(
        gaveUp.map(({ beforeNetworkReturnedMs }) => beforeNetworkReturnedMs)
    );
    const returns = wayBack.flatMap((page) => page.triggeredReturns);
    const timed = returns.filter(({ gaveUpBeforeNetworkReturned }) => gaveUpBeforeNetworkReturned);
    return [
        toCount('connections lost', sumOf(wayBack, ({ disconnections }) => disconnections)),
        toCount('give-ups', gaveUp.length),
        toMs('first give-up after its connection was lost', givenUpAfterMs?.min ?? 'none-gave-up'),
        toMs('last give-up after its connection was lost', givenUpAfterMs?.max ?? 'none-gave-up'),
        toMs('last give-up before the network returned, below 0 after it', latestBeforeReturnMs?.min ?? 'none-gave-up'),
        ...(['itself', 'send', 'trigger', 'not-back'] as const).map((by) =>
            toCount(
                by === 'not-back' ? 'gave up, not back' : `gave up, back by ${by}`,
                gaveUp.filter(({ cameBackBy }) => cameBackBy === by).length
            )
        ),
        toCount('presses of reconnect', returns.length),
        toCount('presses on a page that gave up only after the network returned', returns.length - timed.length),
        toMs('reconnect until online', computeSlowestReturn(timed, ({ untilOnline }) => untilOnline)),
        toMs(
            RECONNECT_UNTIL_NORMAL.live,
            computeSlowestReturn(timed, ({ untilNormal }) => untilNormal.live)
        ),
        toMs(
            RECONNECT_UNTIL_NORMAL.command,
            computeSlowestReturn(timed, ({ untilNormal }) => untilNormal.command)
        )
    ];
}

/** A page that did not come back is slower than any that did, and one that did not recover slower than one unjudged. */
function computeSlowestReturn(
    returns: readonly TriggeredReturn[],
    toOutcome: (triggered: TriggeredReturn) => TimedOutcome
): number | string {
    if (returns.some(({ cameBackBy }) => cameBackBy === 'not-back')) {
        return 'not-back';
    }
    const outcomes = returns
        .filter(({ cameBackBy }) => cameBackBy === 'trigger')
        .map((triggered) => toTimeOrKind(toOutcome(triggered)));
    return ['not-recovered', 'not-judged'].find((kind) => outcomes.includes(kind)) ??
        computeNumberExtrema(outcomes.filter((outcome) => typeof outcome === 'number'))?.max ?? 'none-by-reconnect';
}

type TimedOutcome = Readonly<{ kind: string; afterMs?: number; }>;

function toTimeOrKind({ kind, afterMs }: TimedOutcome): number | string {
    return afterMs ?? kind;
}

function computeHighest(values: readonly number[]): number | string {
    return computeNumberExtrema(values)?.max ?? 'nothing-arrived';
}

function sumOf<T>(rows: readonly T[], toNumber: (row: T) => number): number {
    return rows.reduce((sum, row) => sum + toNumber(row), 0);
}

function toCount(measure: string, value: number | string): FigureValue {
    return { measure, unit: 'count', value };
}

function toMs(measure: string, value: number | string): FigureValue {
    return { measure, unit: 'ms', value };
}

function toShare(measure: string, part: number, whole: number): FigureValue {
    return { measure, unit: 'share', value: computeAlmSevereShare(part, whole) };
}
