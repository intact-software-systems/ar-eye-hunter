import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Applies the trial's rule (`playground/alm/alm-live-lifetime-trial.md`, section 2) to the raw files of a directory.
 * Usage: `tsx compare-live-lifetimes.ts <raw directory> [--players=0,1,2]`. A segment is labelled
 * `<case>/<carrier>/<lifetime>`; each case and carrier is judged alone, over the sessions that hold it.
 */
interface PageRecord {
    readonly sessionId: string;
    readonly sent: readonly { label: string; n: number; atMs: number; msgId?: string; }[];
    readonly arrivals: readonly { label: string; from: string; n: number; sentAtMs: number; atMs: number; }[];
}

interface Segment {
    readonly label: string;
    readonly fromMs: number;
    readonly judged?: Readonly<{ from: number; to: number; }>;
}

interface SegmentFigures {
    /** Of the player who got the least. */
    readonly share: number;
    /** Of the player whose newest values are the oldest: the median and the 95th percentile. */
    readonly ageHeld: number;
    readonly ageHeld95: number;
    /** Of all delivered values, those older than the 250 ms target. */
    readonly olderThanTarget: number;
}

const SAMPLE_MS = 20;
const LONGEST_COUNTED_AGE_MS = 2000;
const TARGET_MS = 250;
/** Of Student's distribution, two-sided 95%, for five differences. */
const CLEAR_FACTOR = 2.78;
const MEASURES = ['share', 'ageHeld', 'ageHeld95', 'olderThanTarget'] as const;

const [directory, playersArgument] = process.argv.slice(2);
const players = playersArgument?.split('=')[1].split(',').map(Number);
/** Case and carrier, then lifetime, then one entry a session. */
const figures = new Map<string, Map<string, Map<string, SegmentFigures>>>();
for (const file of readdirSync(directory).filter((name) => name.endsWith('.json')).sort()) {
    const { session, segments, records } = JSON.parse(readFileSync(path.join(directory, file), 'utf8'));
    // Sessions of one number are a pair, also where each holds only one side.
    const pair = session.split('-').at(-1);
    for (const segment of segments as Segment[]) {
        if (segment.judged !== undefined) {
            const [name, carrier, lifetime] = segment.label.split('/');
            const byLifetime = figures.getOrInsertComputed(`${name}/${carrier}`, () => new Map());
            byLifetime.getOrInsertComputed(lifetime, () => new Map()).set(pair, toFigures(segment, records));
        }
    }
}
for (const [name, byLifetime] of [...figures].sort(([a], [b]) => a.localeCompare(b))) {
    console.info(`\n${name}`);
    for (const [lifetime, bySession] of [...byLifetime].sort(([a], [b]) => Number(a) - Number(b))) {
        console.info(
            `  ${lifetime.padStart(4)} ms: ${
                MEASURES.map((measure) =>
                    `${measure} ${toRange([...bySession.values()].map((f) => f[measure]), measure)}`
                ).join('; ')
            }  (${bySession.size} sessions)`
        );
    }
    for (const [other, base] of [['1000', '250'], ['1000', '500'], ['S', '1000'], ['S', '250'], ['exempt', 'today']]) {
        const [a, b] = [byLifetime.get(other), byLifetime.get(base)];
        if (a !== undefined && b !== undefined) {
            console.info(
                `  ${other} against ${base}: ${
                    MEASURES.slice(0, 2).map((measure) => `${measure} ${toDifference(a, b, measure)}`).join('; ')
                }`
            );
        }
    }
}

function toFigures({ label, fromMs, judged }: Segment, records: readonly PageRecord[]): SegmentFigures {
    const [startMs, endMs] = [fromMs + judged!.from * 1000, fromMs + judged!.to * 1000];
    const isJudged = (atMs: number): boolean => atMs >= startMs && atMs < endMs;
    const receivers = records.map((_, player) => player).filter((player) => players?.includes(player) ?? true)
        .map((player) => {
            const arrivals = records[player].arrivals.filter((value) => value.label === label);
            const due = records.filter((_, other) => other !== player)
                .flatMap(({ sent }) => sent.filter((value) => value.label === label && isJudged(value.atMs))).length;
            const reached = new Map(
                arrivals.filter(({ sentAtMs }) => isJudged(sentAtMs))
                    .map((value) => [`${value.from}/${value.n}`, value.atMs - value.sentAtMs])
            );
            const ages = records.filter((_, other) => other !== player).flatMap(({ sessionId }) =>
                toAgesHeld(arrivals.filter(({ from }) => from === sessionId), fromMs, startMs, endMs)
            );
            return { share: reached.size / due, ages, delivered: [...reached.values()] };
        });
    const delivered = receivers.flatMap((receiver) => receiver.delivered);
    return {
        share: 100 * Math.min(...receivers.map(({ share }) => share)),
        ageHeld: Math.max(...receivers.map(({ ages }) => toQuantile(ages, 0.5))),
        ageHeld95: Math.max(...receivers.map(({ ages }) => toQuantile(ages, 0.95))),
        olderThanTarget: 100 * delivered.filter((age) => age > TARGET_MS).length / Math.max(1, delivered.length)
    };
}

/** Before the first value of the segment arrives, the player holds one as old as the segment's start. */
function toAgesHeld(
    arrivals: PageRecord['arrivals'],
    segmentStartMs: number,
    startMs: number,
    endMs: number
): number[] {
    const inOrder = arrivals.toSorted((a, b) => a.atMs - b.atMs);
    const ages: number[] = [];
    let next = 0;
    let newestSentAtMs = segmentStartMs;
    for (let atMs = startMs; atMs < endMs; atMs += SAMPLE_MS) {
        while (next < inOrder.length && inOrder[next].atMs <= atMs) {
            newestSentAtMs = Math.max(newestSentAtMs, inOrder[next].sentAtMs);
            next += 1;
        }
        ages.push(Math.min(LONGEST_COUNTED_AGE_MS, atMs - newestSentAtMs));
    }
    return ages;
}

function toQuantile(values: readonly number[], share: number): number {
    return values.toSorted((a, b) => a - b)[Math.floor(share * (values.length - 1))];
}

function toRange(values: readonly number[], measure: typeof MEASURES[number]): string {
    const unit = measure.startsWith('age') ? ' ms' : '%';
    return `${Math.min(...values).toFixed(0)} to ${Math.max(...values).toFixed(0)}${unit}`;
}

function toDifference(
    a: ReadonlyMap<string, SegmentFigures>,
    b: ReadonlyMap<string, SegmentFigures>,
    measure: typeof MEASURES[number]
): string {
    const differences = [...a].flatMap(([session, value]) => {
        const paired = b.get(session);
        return paired === undefined ? [] : [value[measure] - paired[measure]];
    });
    const mean = differences.reduce((sum, value) => sum + value, 0) / differences.length;
    const deviation = Math.sqrt(
        differences.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (differences.length - 1)
    );
    const interval = CLEAR_FACTOR * deviation / Math.sqrt(differences.length);
    const verdict = differences.length !== 5
        ? `${differences.length} sessions`
        : Math.abs(mean) > interval
        ? 'clear'
        : 'close';
    return `${mean >= 0 ? '+' : ''}${mean.toFixed(1)} ±${interval.toFixed(1)} (${verdict})`;
}
