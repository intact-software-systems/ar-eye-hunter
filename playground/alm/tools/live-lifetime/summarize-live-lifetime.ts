import { readFileSync } from 'node:fs';

/**
 * One table a session: for each segment and receiver the share of live values that reached it, how old they were on
 * arrival, and the age of the newest value it holds of each sender, sampled every 20 ms from 2 s into the segment.
 * Usage: `tsx summarize-live-lifetime.ts <run.json>...`; `--json` writes the figures for a comparison.
 */
const SAMPLE_MS = 20;
const DEFAULT_WARM_UP_SECONDS = 2;

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const figures = args.filter((arg) => !arg.startsWith('--')).flatMap((file) => toFigures(file));
if (asJson) {
    console.info(JSON.stringify(figures));
}
else {
    printFigures();
}

interface Figure {
    readonly run: string;
    readonly label: string;
    readonly receiver: number;
    readonly share: number;
    readonly ageOnArrival: readonly number[];
    readonly newestAge: readonly number[];
    /** Of the copies refused at the receiver. */
    readonly ageRefused: readonly number[];
    readonly due: number;
    readonly drops: Readonly<Record<string, number>>;
}

function toFigures(file: string): Figure[] {
    const run = JSON.parse(readFileSync(file, 'utf8'));
    const sessions: string[] = run.records.map((record: { sessionId: string; }) => record.sessionId);
    return run.segments.flatMap((segment: { label: string; fromMs: number; toMs: number; warmUpSeconds?: number; }) => {
        const [fromMs, toMs] = [
            segment.fromMs + (segment.warmUpSeconds ?? DEFAULT_WARM_UP_SECONDS) * 1000,
            segment.toMs
        ];
        return run.records.map((record: any, receiver: number) => {
            const senders = sessions.filter((_, player) => player !== receiver);
            const due = run.records.filter((_: unknown, player: number) => player !== receiver)
                .flatMap((other: any) => other.sent)
                .filter((value: any) => value.label === segment.label && value.atMs >= fromMs);
            const arrivals = record.arrivals.filter((value: any) => value.label === segment.label);
            const seen = new Set<string>();
            const counted = arrivals.filter((value: any) => {
                const key = `${value.from}/${value.n}`;
                return value.sentAtMs >= fromMs && !seen.has(key) && seen.add(key);
            });
            const newestAge: number[] = [];
            for (const sender of senders) {
                const ofSender = arrivals.filter((value: any) => value.from === sender)
                    .sort((a: any, b: any) => a.atMs - b.atMs);
                let next = 0;
                // Holding nothing counts as a value from the segment's start.
                let newestSentAtMs = segment.fromMs;
                for (let atMs = fromMs; atMs < toMs; atMs += SAMPLE_MS) {
                    while (next < ofSender.length && ofSender[next].atMs <= atMs) {
                        newestSentAtMs = Math.max(newestSentAtMs, ofSender[next].sentAtMs);
                        next += 1;
                    }
                    newestAge.push(atMs - newestSentAtMs);
                }
            }
            const sentAtByMsgId = new Map<string, number>(due.map((value: any) => [value.msgId, value.atMs]));
            const refused = record.admissions.filter(({ msgId, outcome }: any) =>
                sentAtByMsgId.has(msgId) && outcome !== 'committed'
            );
            const drops: Record<string, number> = {};
            for (const { carrier, reason } of refused) {
                drops[`${carrier} ${reason}`] = (drops[`${carrier} ${reason}`] ?? 0) + 1;
            }
            return {
                run: file.split('/').at(-1)!,
                label: segment.label,
                receiver,
                share: counted.length / Math.max(1, due.length),
                ageOnArrival: percentiles(counted.map((value: any) => value.atMs - value.sentAtMs)),
                newestAge: percentiles(newestAge),
                ageRefused: percentiles(refused.map(({ msgId, atMs }: any) => atMs - sentAtByMsgId.get(msgId)!)),
                due: due.length,
                drops
            };
        });
    });
}

function percentiles(values: number[]): number[] {
    const sorted = values.toSorted((a, b) => a - b);
    return [0.5, 0.95].map((share) => Math.round(sorted[Math.floor(share * (sorted.length - 1))] ?? NaN));
}

function printFigures(): void {
    for (const file of args.filter((arg) => !arg.startsWith('--'))) {
        const run = JSON.parse(readFileSync(file, 'utf8'));
        console.info(
            `\n## ${file.split('/').at(-1)}  links ${run.links.map((l: any) => `${l.upMs}/${l.downMs}`).join(' ')}`
        );
        run.records.forEach((record: any, player: number) => {
            const last = record.clock.slice(-15);
            const mean = (key: string): number =>
                Math.round(last.reduce((sum: number, c: any) => sum + c[key], 0) / Math.max(1, last.length));
            console.info(
                `player ${player}: clock latest +${mean('latestAheadMs')} earliest ${
                    mean('earliestAheadMs')
                }; controls ${JSON.stringify(record.controls)}; handles ${
                    JSON.stringify(record.handleStates)
                }; buffered ${record.bufferedMax}`
            );
        });
        for (const figure of figures.filter(({ run: name }) => name === file.split('/').at(-1))) {
            console.info(
                `${figure.label.padEnd(26)} to ${figure.receiver}: ${
                    (figure.share * 100).toFixed(1).padStart(5)
                }%  arrives ${figure.ageOnArrival.join('/')}  newest ${
                    figure.newestAge.join('/')
                }  of ${figure.due} refused ${JSON.stringify(figure.drops)} aged ${figure.ageRefused.join('/')}`
            );
        }
    }
}
