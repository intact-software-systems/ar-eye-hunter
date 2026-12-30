/**
 * A throwaway replay for the page beside this folder: what each rule for the resend wait would have done with the
 * confirmations of recorded runs of the severe-environment profile over `rtc`. It changes nothing and runs nothing.
 *
 *   node replay-resend-waits.ts <directory with the alm-severe-*-rtc-seed-*.json files> > replay.csv
 *
 * The runs do not record when a confirmation came. It travels behind the receiver's earlier messages and before its later
 * ones on the same ordered links, so it came between the arrivals of those two at the sender. The replay takes the middle,
 * and the two ends as a check. Only the two pages that send to each other can be read so.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

interface RecordedStream {
    readonly sender: string;
    readonly kind: string;
    readonly offered: readonly {
        readonly sentAtEpochMs: number;
        readonly outcome: { readonly kind: string; readonly messageId: string; readonly retriesCharged: number; };
    }[];
}

interface RecordedSighting {
    readonly messageId: string;
    readonly atEpochMs: number;
}

interface RecordedRun {
    readonly seed: number;
    readonly record: {
        readonly phases: { readonly bad: { readonly startsAtEpochMs: number; readonly endsAtEpochMs: number; }; };
        readonly streams: readonly RecordedStream[];
        readonly players: readonly {
            readonly playerId: string;
            readonly arrivals: readonly RecordedSighting[];
            readonly refusedDuplicates: readonly RecordedSighting[];
            readonly refusals: readonly RecordedSighting[];
        }[];
    };
}

type Bracket = 'earliest' | 'middle' | 'latest';

interface RecordedSend {
    readonly sentAtMs: number;
    /** From the send to its confirmation; `Infinity` for a message that never came. */
    readonly roundTripMs: number;
    readonly inBadPhase: boolean;
    readonly wasCharged: boolean;
}

interface WaitRule {
    readonly name: string;
    readonly startMs: number;
    readonly leastMs: number;
    readonly maxResends: number;
    readonly follows: boolean;
    readonly doublesWithinMessage: boolean;
    /** A wait that a miss doubled stays until a message that was not sent twice is confirmed. */
    readonly keepsDoubled: boolean;
    /** When RTC ends, from the unfloored wait at the send. */
    readonly toRtcEndMs: (waitMs: number) => number;
}

interface ReplayedSend extends RecordedSend {
    resends: number;
    rtcEnded: boolean;
}

const LONGEST_MS = 8_000;
const PAIR = ['publisher', 'joining-publisher'] as const;
const FIXED = { leastMs: 0, follows: false, doublesWithinMessage: false, keepsDoubled: false } as const;
const FOLLOWING = {
    startMs: 2_000,
    maxResends: 3,
    follows: true,
    doublesWithinMessage: true,
    keepsDoubled: true
} as const;
const toTodaysEndMs = () => LONGEST_MS;

const RULES: readonly WaitRule[] = [
    { ...FIXED, name: 'today', startMs: 2_000, maxResends: 3, toRtcEndMs: toTodaysEndMs },
    { ...FIXED, name: 'server at 2 s', startMs: 2_000, maxResends: 0, toRtcEndMs: () => 2_000 },
    { ...FIXED, name: 'fixed short', startMs: 500, maxResends: 2, toRtcEndMs: () => 1_500 },
    { ...FIXED, name: 'fixed long', startMs: 4_000, maxResends: 1, toRtcEndMs: toTodaysEndMs },
    { ...FOLLOWING, name: 'textbook', leastMs: 500, toRtcEndMs: toTodaysEndMs },
    { ...FOLLOWING, name: 'textbook, doubling not kept', leastMs: 500, keepsDoubled: false, toRtcEndMs: toTodaysEndMs },
    { ...FOLLOWING, name: 'W', leastMs: 2_000, toRtcEndMs: toTodaysEndMs },
    { ...FOLLOWING, name: 'W, doubling not kept', leastMs: 2_000, keepsDoubled: false, toRtcEndMs: toTodaysEndMs },
    {
        ...FOLLOWING,
        name: 'WH',
        leastMs: 2_000,
        toRtcEndMs: (waitMs) => Math.min(LONGEST_MS, Math.max(2_000, 4 * waitMs))
    }
];

function toFirstSightings(player: RecordedRun['record']['players'][number]): ReadonlyMap<string, number> {
    const seenAtMs = new Map<string, number>();
    for (const { messageId, atEpochMs } of [...player.arrivals, ...player.refusedDuplicates, ...player.refusals]) {
        seenAtMs.set(messageId, Math.min(atEpochMs, seenAtMs.get(messageId) ?? Infinity));
    }
    return seenAtMs;
}

function toRecordedSends(run: RecordedRun, sender: string, bracket: Bracket): readonly RecordedSend[] {
    const { phases: { bad }, streams, players } = run.record;
    const receiver = PAIR.find((playerId) => playerId !== sender)!;
    const seenBy = (playerId: string) => toFirstSightings(players.find((player) => player.playerId === playerId)!);
    const atReceiver = seenBy(receiver);
    const atSender = seenBy(sender);
    const wayBack = streams.filter((stream) => stream.sender === receiver).flatMap(({ offered }) => offered)
        .flatMap(({ sentAtEpochMs, outcome }) => {
            const arrivedAtMs = atSender.get(outcome.messageId);
            return arrivedAtMs === undefined ? [] : [{ leftAtMs: sentAtEpochMs, arrivedAtMs }];
        })
        .sort((left, right) => left.leftAtMs - right.leftAtMs);
    const commands = streams.find((stream) => stream.sender === sender && stream.kind === 'command')!.offered;
    return commands.filter(({ outcome }) => outcome.kind === 'admitted').map(({ sentAtEpochMs: sentAtMs, outcome }) => {
        const cameAtMs = atReceiver.get(outcome.messageId) ?? Infinity;
        const earliest = Math.max(cameAtMs, wayBack.findLast(({ leftAtMs }) => leftAtMs <= cameAtMs)?.arrivedAtMs ?? 0);
        const latest = Math.max(earliest, wayBack.find(({ leftAtMs }) => leftAtMs >= cameAtMs)?.arrivedAtMs ?? 0);
        const confirmedAtMs = { earliest, middle: (earliest + latest) / 2, latest }[bracket];
        return {
            sentAtMs,
            roundTripMs: cameAtMs === Infinity ? Infinity : confirmedAtMs - sentAtMs,
            inBadPhase: sentAtMs >= bad.startsAtEpochMs && sentAtMs < bad.endsAtEpochMs,
            wasCharged: outcome.retriesCharged > 0
        };
    });
}

/** One sender and one recipient. What fewer or more resends would do to the network itself is not in it. */
function replaySends(recorded: readonly RecordedSend[], rule: WaitRule): readonly ReplayedSend[] {
    const sends = recorded.map((send) => ({ ...send, resends: 0, rtcEnded: false }));
    const agenda: { readonly atMs: number; readonly run: () => void; }[] = [];
    const schedule = (atMs: number, run: () => void) => {
        const index = agenda.findIndex((entry) => entry.atMs > atMs);
        agenda.splice(index === -1 ? agenda.length : index, 0, { atMs, run });
    };
    let smoothed: { readonly meanMs: number; readonly variationMs: number; } | undefined;
    let waitMs = rule.startMs;
    const acceptMiss = (waitedMs: number) => {
        if (rule.follows && rule.keepsDoubled) {
            waitMs = Math.max(waitMs, Math.min(LONGEST_MS, 2 * waitedMs));
        }
    };
    const acceptRoundTrip = (roundTripMs: number) => {
        smoothed = smoothed === undefined ? { meanMs: roundTripMs, variationMs: roundTripMs / 2 } : {
            meanMs: smoothed.meanMs * 7 / 8 + roundTripMs / 8,
            variationMs: smoothed.variationMs * 3 / 4 + Math.abs(smoothed.meanMs - roundTripMs) / 4
        };
        waitMs = Math.min(LONGEST_MS, smoothed.meanMs + 4 * smoothed.variationMs);
    };
    for (const send of sends) {
        schedule(send.sentAtMs, () => {
            const firstWaitMs = Math.max(rule.leastMs, waitMs);
            const endMs = rule.toRtcEndMs(waitMs);
            let isConfirmed = false;
            const isOpen = () => !isConfirmed && !send.rtcEnded;
            const waitThenResend = (fromMs: number, windowMs: number) => {
                const dueMs = fromMs + windowMs;
                if (dueMs < endMs && send.resends < rule.maxResends) {
                    schedule(send.sentAtMs + dueMs, () => {
                        if (isOpen()) {
                            send.resends += 1;
                            acceptMiss(windowMs);
                            waitThenResend(dueMs, rule.doublesWithinMessage ? 2 * windowMs : windowMs);
                        }
                    });
                }
            };
            waitThenResend(0, firstWaitMs);
            schedule(send.sentAtMs + endMs, () => {
                if (isOpen()) {
                    send.rtcEnded = true;
                    acceptMiss(firstWaitMs);
                }
            });
            if (send.roundTripMs !== Infinity) {
                schedule(send.sentAtMs + send.roundTripMs, () => {
                    if (isOpen() && send.resends === 0 && rule.follows) {
                        acceptRoundTrip(send.roundTripMs);
                    }
                    isConfirmed = true;
                });
            }
        });
    }
    while (agenda.length > 0) {
        agenda.shift()!.run();
    }
    return sends.filter(({ inBadPhase }) => inBadPhase);
}

const directory = process.argv[2]!;
const files = readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((file) => /alm-severe-(good|mobile-like|poor|narrow)-rtc-seed-\d+-.*\.json$/.test(file)).sort();

console.log(
    'network,seed,rule,bracket,messages,never came,charged in the run,confirmed after 2 s,median round trip ms,' +
        '95th percentile ms,resends,of these the first copy came,ended over RTC though it came'
);
for (const file of files) {
    const run = JSON.parse(readFileSync(join(directory, file), 'utf8')) as RecordedRun;
    const network = /alm-severe-(.*)-rtc-seed/.exec(file)![1];
    for (const bracket of ['earliest', 'middle', 'latest'] as const) {
        const recorded = PAIR.map((sender) => toRecordedSends(run, sender, bracket));
        for (const rule of RULES) {
            const sends = recorded.flatMap((ofSender) => replaySends(ofSender, rule));
            const came = sends.filter(({ roundTripMs }) => roundTripMs !== Infinity);
            const roundTripsMs = came.map(({ roundTripMs }) => roundTripMs).sort((left, right) => left - right);
            const toResends = (of: readonly ReplayedSend[]) => of.reduce((sum, { resends }) => sum + resends, 0);
            console.log([
                network,
                run.seed,
                `"${rule.name}"`,
                bracket,
                sends.length,
                sends.length - came.length,
                sends.filter(({ wasCharged }) => wasCharged).length,
                roundTripsMs.filter((roundTripMs) => roundTripMs > 2_000).length,
                Math.round(roundTripsMs[Math.floor(roundTripsMs.length / 2)]!),
                Math.round(roundTripsMs[Math.floor(roundTripsMs.length * 0.95)]!),
                toResends(sends),
                toResends(came),
                came.filter(({ rtcEnded }) => rtcEnded).length
            ].join(','));
        }
    }
}
