import type {
    AlmSevereArrival,
    AlmSevereDisconnection,
    AlmSevereListedReading,
    AlmSevereMessageKind,
    AlmSevereOfferedMessage,
    AlmSeverePlayerRecord,
    AlmSevereRunRecord,
    AlmSevereStream,
    AlmSevereTimeSpan
} from '@shared-test/rallar-bb-test/conformance/alm/severe-environment/measures/alm-severe-run-record.ts';

/** Every time of a fixture is written as milliseconds from here. */
const RECORD_STARTS_AT_EPOCH_MS = 1_800_000_000_000;

export interface TestSend {
    readonly at: number;
    readonly deadline: number | undefined;
    readonly chargedRetries?: number;
    /** The time of arrival by receiver; a player it does not name got nothing. */
    readonly arrivals: Readonly<Record<string, number>>;
}

export interface TestStream {
    readonly sender: string;
    readonly kind: AlmSevereMessageKind;
    readonly firstDue: number;
    readonly intervalMs: number;
    readonly ends: number;
    /** In sequence; `refused` is a send that was not admitted. */
    readonly sends: readonly (TestSend | Readonly<{ at: number; refused: true; }>)[];
}

export interface TestPlayer {
    readonly playerId: string;
    /** Whole record when absent. */
    readonly connected?: readonly (readonly [number, number])[];
    /** Listed in the middle of every second when absent. */
    readonly listed?: readonly AlmSevereListedReading[];
    /** Refused copies as `<sender>-<kind>-<sequence>` and time. */
    readonly refused?: readonly (readonly [string, number])[];
    /** Messages refused for a reason, as those: message, time and reason. */
    readonly refusals?: readonly (readonly [string, number, string])[];
    /** Messages taken in and never handed over. */
    readonly keptBack?: readonly (readonly [string, number])[];
    readonly disconnections?: readonly AlmSevereDisconnection[];
}

export interface TestRun {
    /** Where the settled, bad and recovery phases and the tail end; the settled phase starts at 0. */
    readonly phaseEnds: readonly [number, number, number, number];
    readonly networkReturned: number;
    /** None when absent. */
    readonly stalls?: readonly (readonly [number, number])[];
    readonly streams: readonly TestStream[];
    readonly players: readonly TestPlayer[];
}

export function at(ms: number): number {
    return RECORD_STARTS_AT_EPOCH_MS + ms;
}

export function toSpan(startsAt: number, endsAt: number): AlmSevereTimeSpan {
    return { startsAtEpochMs: at(startsAt), endsAtEpochMs: at(endsAt) };
}

export function toReading(ms: number, answer: AlmSevereListedReading['answer']): AlmSevereListedReading {
    return { atEpochMs: at(ms), answer };
}

/** Writes a run out as the record a decoder would leave of it, with no figure in it. */
export function toAlmSevereRunRecord(run: TestRun): AlmSevereRunRecord {
    const [settledEnds, badEnds, recoveryEnds, tailEnds] = run.phaseEnds;
    return {
        phases: {
            settled: toSpan(0, settledEnds),
            bad: toSpan(settledEnds, badEnds),
            recovery: toSpan(badEnds, recoveryEnds),
            tail: toSpan(recoveryEnds, tailEnds)
        },
        networkReturnedAtEpochMs: at(run.networkReturned),
        stalls: (run.stalls ?? []).map(([from, to]) => toSpan(from, to)),
        streams: run.streams.map(toStream),
        players: run.players.map((player) => toPlayerRecord(player, run.streams, tailEnds))
    };
}

function toStream(stream: TestStream): AlmSevereStream {
    return {
        sender: stream.sender,
        kind: stream.kind,
        schedule: { ...toSpan(stream.firstDue, stream.ends), intervalMs: stream.intervalMs },
        offered: stream.sends.map((send, index): AlmSevereOfferedMessage => ({
            sequence: index + 1,
            sentAtEpochMs: at(send.at),
            outcome: 'refused' in send
                ? { kind: 'not-admitted', reason: 'not-connected' }
                : {
                    kind: 'admitted',
                    messageId: toMessageId(stream, index),
                    admittedAtEpochMs: at(send.at),
                    deadlineAtEpochMs: send.deadline === undefined ? undefined : at(send.deadline),
                    retriesCharged: send.chargedRetries ?? 0
                }
        }))
    };
}

function toPlayerRecord(
    player: TestPlayer,
    streams: readonly TestStream[],
    recordEnds: number
): AlmSeverePlayerRecord {
    const readings = Array.from({ length: Math.ceil(recordEnds / 1000) }, (_, second) => toReading(second * 1000 + 500, 'listed'));
    return {
        playerId: player.playerId,
        connected: (player.connected ?? [[0, recordEnds]]).map(([from, to]) => toSpan(from, to)),
        listedReadings: player.listed ?? readings,
        arrivals: streams.flatMap((stream) => toArrivals(stream, player.playerId)),
        refusedDuplicates: (player.refused ?? []).map(([messageId, ms]) => ({ messageId, atEpochMs: at(ms) })),
        refusals: (player.refusals ?? []).map(([messageId, ms, reason]) => ({ messageId, atEpochMs: at(ms), reason })),
        keptBack: (player.keptBack ?? []).map(([messageId, ms]) => ({ messageId, atEpochMs: at(ms) })),
        disconnections: player.disconnections ?? []
    };
}

function toArrivals(stream: TestStream, receiver: string): readonly AlmSevereArrival[] {
    return stream.sends.flatMap((send, index) =>
        'refused' in send || send.arrivals[receiver] === undefined
            ? []
            : [{
                messageId: toMessageId(stream, index),
                sender: stream.sender,
                kind: stream.kind,
                sequence: index + 1,
                atEpochMs: at(send.arrivals[receiver])
            }]
    );
}

function toMessageId(stream: TestStream, index: number): string {
    return `${stream.sender}-${stream.kind}-${index + 1}`;
}
