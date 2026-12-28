import { ALNoneKeptStreams } from '@shared/alm/inbound/none-kept/al-none-kept-streams.ts';
import { WsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import { WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';
import { WsQueueBoxServerConnectionCapacity } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-connection-capacity.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };

export interface NoneKeptRoomInput {
    readonly players: number;
    /** `all`: everybody sends, and loses everybody. `one`: one player sends, and everybody else loses it. */
    readonly senders: 'all' | 'one';
    /** The players that are far away: they lose everybody, and everybody loses them. Absent, every value is lost. */
    readonly farPlayers?: number;
    /** The live channels each sender sends on; absent, one. */
    readonly channels?: number;
    readonly cadenceMs: number;
    readonly seed: number;
    readonly durationMs: number;
}

/** Times are from the first refused copy anywhere in the room. */
export interface NoneKeptRoomRun {
    readonly shortestReportSpacingMs: number;
    /** The most reports one page sent in the whole run. */
    readonly mostReportsOfOnePage: number;
    /** A pair is a sender, a receiver and one of the sender's channels. */
    readonly toldPairs: number;
    /** When the last sender hears of its first lost receiver, on whichever channel. */
    readonly lastSenderHearsFirstMs: number;
    readonly lastPairToldAtMs: number;
    /** The pairs whose report the server handed on, at least once. */
    readonly heardPairs: number;
    readonly lastPairHeardAtMs: number;
    /** The most reports one sender's page sends get to the server, and the most it is written, in any window of one second. */
    readonly mostAboutOneSenderInOneSecond: number;
    readonly mostHeardInOneSecond: number;
}

interface Told {
    readonly atMs: number;
    readonly sender: number;
    readonly receiver: number;
    readonly topicId: string;
}

/**
 * Every sender sends on each channel at the cadence from a random phase, every copy takes 350 ms to 450 ms by its pair,
 * and every receiver refuses it. The server writes a sender its reports at the rate it writes a connection.
 */
export function runNoneKeptRoom({
    players,
    senders,
    farPlayers = players,
    channels = 1,
    cadenceMs,
    seed,
    durationMs
}: NoneKeptRoomInput): NoneKeptRoomRun {
    const random = createSeededRandom(seed);
    const senderCount = senders === 'all' ? players : 1;
    const values = Array.from({ length: senderCount * channels }, (_, index) => ({
        sender: index % senderCount,
        topicId: `live.${Math.floor(index / senderCount)}`,
        phaseMs: Math.floor(random() * cadenceMs)
    }));
    const far = new Set(Array.from({ length: players }, (_, player) => player).sort(() => random() - 0.5).slice(0, farPlayers));
    const told = Array.from({ length: players }, (_, receiver) => runReceiver({ receiver, far, cadenceMs, values, random, durationMs })).flat();
    const heardBySender = Array.from({ length: senderCount }, (_, sender) => toHeard(told.filter((report) => report.sender === sender)));
    const heard = heardBySender.flat();
    const firstCopyAtMs = Math.min(...values.map(({ phaseMs }) => phaseMs)) + 350;
    const toldAtByPair = toFirstTimeByPair(told);
    const heardAtByPair = toFirstTimeByPair(heard);
    return {
        shortestReportSpacingMs: Math.min(
            ...Array.from({ length: players }, (_, receiver) => toShortestSpacing(told.filter((report) => report.receiver === receiver)))
        ),
        mostReportsOfOnePage: Math.max(
            ...Array.from({ length: players }, (_, receiver) => new Set(told.filter((report) => report.receiver === receiver).map(({ atMs }) => atMs)).size)
        ),
        toldPairs: toldAtByPair.size,
        lastSenderHearsFirstMs: Math.max(...heardBySender.map((reports) => Math.min(...reports.map(({ atMs }) => atMs)))) - firstCopyAtMs,
        lastPairToldAtMs: Math.max(...toldAtByPair.values()) - firstCopyAtMs,
        heardPairs: heardAtByPair.size,
        lastPairHeardAtMs: Math.max(...heardAtByPair.values()) - firstCopyAtMs,
        mostAboutOneSenderInOneSecond: toMostInOneSecond(senderCount, told),
        mostHeardInOneSecond: toMostInOneSecond(senderCount, heard)
    };
}

/** The values of one sender on one channel. */
interface SentValues {
    readonly sender: number;
    readonly topicId: string;
    readonly phaseMs: number;
}

interface ReceiverInput {
    readonly receiver: number;
    readonly far: ReadonlySet<number>;
    readonly cadenceMs: number;
    readonly values: readonly SentValues[];
    readonly random: () => number;
    readonly durationMs: number;
}

function runReceiver({ receiver, far, cadenceMs, values, random, durationMs }: ReceiverInput): readonly Told[] {
    const streams = new ALNoneKeptStreams(random);
    const lost = values.flatMap(({ sender, topicId, phaseMs }) =>
        sender === receiver || !(far.has(sender) || far.has(receiver))
            ? []
            : [{ firstAtMs: phaseMs + 350 + Math.floor(random() * 100), stream: toStream(sender, topicId) }]
    ).sort((left, right) => left.firstAtMs - right.firstAtMs);
    const told: Told[] = [];
    for (let round = 0; round * cadenceMs <= durationMs; round += 1) {
        for (const { firstAtMs, stream } of lost) {
            const atMs = firstAtMs + round * cadenceMs;
            const report = streams.recordRefused(stream, { refusedAtMs: atMs, lateByMs: 110 });
            if (report !== undefined) {
                streams.recordTold(report, atMs);
                told.push(...report.origins.map(({ peerId }) => ({ atMs, sender: Number(peerId.slice(1)), receiver, topicId: report.topicId })));
            }
        }
    }
    return told;
}

/** The reports about one sender that the server writes it: the others are over its connection's rate or their reporter's share. */
export function toHeard<Report extends Pick<Told, 'atMs' | 'receiver'>>(aboutOneSender: readonly Report[]): readonly Report[] {
    const capacity = new WsQueueBoxServerConnectionCapacity(new WsQueueBoxServerCapacityCounts(WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS));
    return aboutOneSender.toSorted((left, right) => left.atMs - right.atMs)
        .filter(({ atMs, receiver }) => capacity.admitHeardNoneKeptReport('sender', `p${receiver}`, atMs));
}

function toFirstTimeByPair(reports: readonly Told[]): ReadonlyMap<string, number> {
    const firstByPair = new Map<string, number>();
    reports.forEach(({ atMs, receiver, sender, topicId }) => {
        const key = `${receiver}/${sender}/${topicId}`;
        firstByPair.set(key, Math.min(atMs, firstByPair.get(key) ?? atMs));
    });
    return firstByPair;
}

function toStream(sender: number, topicId: string): ALNoneKeptStreams.Stream {
    return { originPeerId: `p${String(sender).padStart(3, '0')}`, channel: { groupRef: ROOM, topicId, typeId: 'pose' } };
}

function toShortestSpacing(reports: readonly Told[]): number {
    const times = [...new Set(reports.map(({ atMs }) => atMs))];
    return Math.min(...times.slice(1).map((atMs, index) => atMs - times[index]!));
}

function toMostInOneSecond(senders: number, reports: readonly Told[]): number {
    return Math.max(...Array.from({ length: senders }, (_, sender) => {
        const times = reports.filter((report) => report.sender === sender).map(({ atMs }) => atMs).sort((left, right) => left - right);
        return Math.max(0, ...times.map((startMs, index) => times.filter((atMs, at) => at >= index && atMs < startMs + 1_000).length));
    }));
}

export function createSeededRandom(seed: number): () => number {
    let state = seed * 0x9E3779B1 >>> 0;
    return () => {
        state = state + 0x6D2B79F5 >>> 0;
        let mixed = Math.imul(state ^ state >>> 15, 1 | state);
        mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
        return ((mixed ^ mixed >>> 14) >>> 0) / 4_294_967_296;
    };
}
