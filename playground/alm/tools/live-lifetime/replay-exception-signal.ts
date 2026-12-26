import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Replays the signal by exception of `playground/alm/alm-live-lifetime-trial.md`, section 7, on recorded sessions: a
 * receiver tells a sender once it has kept nothing of it for 3 s and refused at least three copies as expired.
 * Usage: `tsx replay-exception-signal.ts <raw directory>`.
 */
interface PageRecord {
    readonly sessionId: string;
    readonly sent: readonly { label: string; msgId?: string; }[];
    readonly arrivals: readonly { label: string; from: string; atMs: number; }[];
    readonly admissions: readonly { msgId: string; reason: string; atMs: number; }[];
}

interface Segment {
    readonly label: string;
    readonly fromMs: number;
    readonly toMs: number;
    readonly judged?: unknown;
}

interface PairOutcome {
    readonly sender: string;
    readonly keptNothing: boolean;
    readonly toldAtSeconds: number | undefined;
}

const SILENCE_MS = 3000;
const LEAST_REFUSED = 3;

const outcomes = new Map<string, PairOutcome[]>();
const directory = process.argv[2];
for (const file of readdirSync(directory).filter((name) => name.endsWith('.json')).sort()) {
    const { segments, records } = JSON.parse(readFileSync(path.join(directory, file), 'utf8')) as {
        segments: Segment[];
        records: PageRecord[];
    };
    for (const segment of segments.filter(({ judged }) => judged !== undefined)) {
        const known = outcomes.getOrInsertComputed(segment.label, () => []);
        for (const receiver of records) {
            known.push(
                ...records.filter((sender) => sender !== receiver)
                    .map((sender) => toPairOutcome(segment, sender, receiver))
            );
        }
    }
}
for (const [label, pairs] of [...outcomes].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))) {
    const lost = pairs.filter(({ keptNothing }) => keptNothing);
    const told = pairs.filter(({ toldAtSeconds }) => toldAtSeconds !== undefined);
    const toldSenders = new Set(told.map(({ sender }) => sender));
    const lostSenders = [...new Set(lost.map(({ sender }) => sender))];
    const seconds = told.map(({ toldAtSeconds }) => toldAtSeconds!).sort((a, b) => a - b);
    console.info(
        `${label}: ${pairs.length} pairs; kept nothing ${lost.length}, of these told ${
            told.filter(({ keptNothing }) => keptNothing).length
        }; told though some were kept ${told.filter(({ keptNothing }) => !keptNothing).length}; senders who lost a ` +
            `receiver ${lostSenders.length}, told ${lostSenders.filter((sender) => toldSenders.has(sender)).length}` +
            (seconds.length === 0 ? '' : `; first told at ${seconds[0].toFixed(1)} to ${seconds.at(-1)!.toFixed(1)} s`)
    );
}

function toPairOutcome({ label, fromMs, toMs }: Segment, sender: PageRecord, receiver: PageRecord): PairOutcome {
    const values = new Set(sender.sent.filter((value) => value.label === label).map(({ msgId }) => msgId));
    const keptAtMs = receiver.arrivals.filter((value) => value.label === label && value.from === sender.sessionId)
        .map(({ atMs }) => atMs);
    const refusedAtMs = receiver.admissions.filter(({ msgId, reason }) => values.has(msgId) && reason === 'expired')
        .map(({ atMs }) => atMs).sort((a, b) => a - b);
    const isRecent = (atMs: number, nowMs: number): boolean => atMs > nowMs - SILENCE_MS && atMs <= nowMs;
    const toldAtMs = refusedAtMs.find((nowMs) =>
        nowMs >= fromMs + SILENCE_MS && nowMs <= toMs && !keptAtMs.some((atMs) => isRecent(atMs, nowMs)) &&
        refusedAtMs.filter((atMs) => isRecent(atMs, nowMs)).length >= LEAST_REFUSED
    );
    return {
        // One page is a sender of its own in each session, and session ids are unique over sessions.
        sender: sender.sessionId,
        keptNothing: keptAtMs.length === 0,
        toldAtSeconds: toldAtMs === undefined ? undefined : (toldAtMs - fromMs) / 1000
    };
}
