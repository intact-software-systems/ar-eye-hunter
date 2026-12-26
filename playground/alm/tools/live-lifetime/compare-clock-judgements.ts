import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Compares two ways to judge a lifetime (`playground/alm/alm-live-lifetime-trial.md`, section 3) from raw files whose
 * segments are labelled `<case>/<carrier>/<latest or middle>`. Players 0 to 2 are near, 3 and 4 far. A real age is by the
 * machine's one clock, which no page sees. Usage: `tsx compare-clock-judgements.ts <raw directory>`.
 */
interface PageRecord {
    readonly sent: readonly { label: string; atMs: number; msgId?: string; }[];
    readonly admissions: readonly { msgId: string; outcome: string; atMs: number; }[];
}

interface Segment {
    readonly label: string;
    readonly fromMs: number;
    readonly judged?: Readonly<{ from: number; to: number; }>;
}

interface DirectionFigures {
    /** Of the values sent, those kept, by the receiver who kept the least. */
    readonly kept: number;
    /** Of the values that came within their lifetime by real age, those refused. */
    readonly refusedInTime: number;
    /** By how much the oldest kept value was past its lifetime, by real age. */
    readonly latestUse: number;
}

const LIFETIME_MS = 250;
/** Of Student's distribution, two-sided 95%, for five differences. */
const CLEAR_FACTOR = 2.78;
const [NEAR, FAR] = [[0, 1, 2], [3, 4]];
const DIRECTIONS = [['near to far', NEAR, FAR], ['far to near', FAR, NEAR], ['far to far', FAR, FAR]] as const;

const figures = new Map<string, Map<string, DirectionFigures[]>>();
for (const file of readdirSync(process.argv[2]).filter((name) => name.endsWith('.json')).sort()) {
    const { segments, records } = JSON.parse(readFileSync(path.join(process.argv[2], file), 'utf8'));
    for (const segment of (segments as Segment[]).filter(({ judged }) => judged !== undefined)) {
        const [name, carrier, judgement] = segment.label.split('/');
        for (const [direction, from, to] of DIRECTIONS) {
            const byJudgement = figures.getOrInsertComputed(`${name}/${carrier} ${direction}`, () => new Map());
            byJudgement.getOrInsertComputed(judgement, () => []).push(toFigures(segment, records, from, to));
        }
    }
}
for (const [name, byJudgement] of [...figures].sort(([a], [b]) => a.localeCompare(b))) {
    console.info(`\n${name}`);
    for (const [judgement, sessions] of [...byJudgement].sort(([a], [b]) => a.localeCompare(b))) {
        console.info(
            `  ${judgement}: kept ${toRange(sessions.map(({ kept }) => kept))}%; refused though in time ${
                toRange(sessions.map(({ refusedInTime }) => refusedInTime))
            }%; oldest kept past its lifetime ${
                toRange(sessions.map(({ latestUse }) => latestUse))
            } ms  (${sessions.length} sessions)`
        );
    }
    const [latest, middle] = [byJudgement.get('latest') ?? [], byJudgement.get('middle') ?? []];
    const differences = middle.map(({ kept }, session) => kept - latest[session].kept);
    const mean = differences.reduce((sum, value) => sum + value, 0) / differences.length;
    const deviation = Math.sqrt(
        differences.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (differences.length - 1)
    );
    const interval = CLEAR_FACTOR * deviation / Math.sqrt(differences.length);
    console.info(
        `  middle against latest: kept ${mean.toFixed(1)} ±${interval.toFixed(1)} (${
            differences.length !== 5
                ? `${differences.length} sessions`
                : Math.abs(mean) > interval
                ? 'clear'
                : 'close'
        })`
    );
}

function toFigures(
    { label, fromMs, judged }: Segment,
    records: readonly PageRecord[],
    from: readonly number[],
    to: readonly number[]
): DirectionFigures {
    const receivers = to.map((receiver) => {
        const sentAt = new Map(
            from.filter((player) => player !== receiver).flatMap((player) =>
                records[player].sent.filter((value) =>
                    value.label === label && value.atMs >= fromMs + judged!.from * 1000 &&
                    value.atMs < fromMs + judged!.to * 1000
                ).map(({ msgId, atMs }) => [msgId, atMs] as const)
            )
        );
        const kept = new Map<string, number>();
        const cameAt = new Map<string, number>();
        for (const { msgId, outcome, atMs } of records[receiver].admissions) {
            const startMs = sentAt.get(msgId);
            if (startMs === undefined) {
                continue;
            }
            cameAt.set(msgId, Math.min(cameAt.get(msgId) ?? Number.POSITIVE_INFINITY, atMs - startMs));
            if (outcome === 'committed' && !kept.has(msgId)) {
                kept.set(msgId, atMs - startMs);
            }
        }
        const inTime = [...cameAt].filter(([, age]) => age <= LIFETIME_MS).map(([msgId]) => msgId);
        return { due: sentAt.size, kept, inTime };
    });
    const inTime = receivers.reduce((sum, receiver) => sum + receiver.inTime.length, 0);
    const refused = receivers.reduce(
        (sum, receiver) => sum + receiver.inTime.filter((msgId) => !receiver.kept.has(msgId)).length,
        0
    );
    return {
        kept: 100 * Math.min(...receivers.map(({ due, kept }) => kept.size / due)),
        refusedInTime: 100 * refused / Math.max(1, inTime),
        latestUse: Math.max(0, ...receivers.flatMap(({ kept }) => [...kept.values()]).map((age) => age - LIFETIME_MS))
    };
}

function toRange(values: readonly number[]): string {
    return `${Math.min(...values).toFixed(0)} to ${Math.max(...values).toFixed(0)}`;
}
