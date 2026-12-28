import { AL_NONE_KEPT_DEFAULT_LIMITS, ALNoneKeptStreams } from '@shared/alm/inbound/none-kept/al-none-kept-streams.ts';
import {
    createWsQueueBoxServerRateLimiter,
    WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS
} from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };

export interface NoneKeptRoomInput {
    readonly players: number;
    /** `all`: everybody sends, and loses everybody. `one`: one player sends, and everybody else loses it. */
    readonly senders: 'all' | 'one';
    /** The players that are far away: they lose everybody, and everybody loses them. Absent, every value is lost. */
    readonly farPlayers?: number;
    readonly cadenceMs: number;
    readonly seed: number;
    readonly durationMs: number;
}

/** Times are from the first refused copy anywhere in the room. */
export interface NoneKeptRoomRun {
    readonly shortestReportSpacingMs: number;
    readonly toldPairs: number;
    /** When the last sender hears of its first lost receiver. */
    readonly lastSenderHearsFirstMs: number;
    readonly lastPairToldAtMs: number;
    /** The pairs whose report the server handed on, at least once. */
    readonly heardPairs: number;
    /** The most reports one sender's page sends get to the server, and the most it is written, in any window of one second. */
    readonly mostAboutOneSenderInOneSecond: number;
    readonly mostHeardInOneSecond: number;
}

interface Told {
    readonly atMs: number;
    readonly sender: number;
    readonly receiver: number;
}

/**
 * Every sender sends at the cadence from a random phase, every copy takes 350 ms to 450 ms by its pair, and every
 * receiver refuses it. A receiver looks at each refused copy, and when its last look told it to. The server writes a
 * sender its reports at the rate it writes a connection.
 */
export function runNoneKeptRoom({ players, senders, farPlayers = players, cadenceMs, seed, durationMs }: NoneKeptRoomInput): NoneKeptRoomRun {
    const random = createSeededRandom(seed);
    const phases = Array.from({ length: senders === 'all' ? players : 1 }, () => Math.floor(random() * cadenceMs));
    const far = new Set(Array.from({ length: players }, (_, player) => player).sort(() => random() - 0.5).slice(0, farPlayers));
    const told = Array.from({ length: players }, (_, receiver) => runReceiver({ receiver, far, cadenceMs, phases, random, durationMs })).flat();
    const heard = phases.flatMap((_, sender) => toHeard(told.filter((report) => report.sender === sender)));
    const firstCopyAtMs = Math.min(...phases) + 350;
    const toldAtByPair = toFirstTimeByPair(told);
    const lastPairToldAtMs = Math.max(...toldAtByPair.values());
    return {
        shortestReportSpacingMs: Math.min(
            ...Array.from({ length: players }, (_, receiver) => toShortestSpacing(told.filter((report) => report.receiver === receiver)))
        ),
        toldPairs: toldAtByPair.size,
        lastSenderHearsFirstMs: Math.max(
            ...phases.map((_, sender) => Math.min(...heard.filter((report) => report.sender === sender).map(({ atMs }) => atMs)))
        ) - firstCopyAtMs,
        lastPairToldAtMs: lastPairToldAtMs - firstCopyAtMs,
        heardPairs: toFirstTimeByPair(heard).size,
        mostAboutOneSenderInOneSecond: toMostInOneSecond(phases.length, told),
        mostHeardInOneSecond: toMostInOneSecond(phases.length, heard)
    };
}

interface ReceiverInput {
    readonly receiver: number;
    readonly far: ReadonlySet<number>;
    readonly cadenceMs: number;
    readonly phases: readonly number[];
    readonly random: () => number;
    readonly durationMs: number;
}

function runReceiver({ receiver, far, cadenceMs, phases, random, durationMs }: ReceiverInput): readonly Told[] {
    const streams = new ALNoneKeptStreams({ limits: AL_NONE_KEPT_DEFAULT_LIMITS, selfPeerId: toStream(receiver).originPeerId, random });
    const senders = phases.flatMap((phase, sender) =>
        sender === receiver || !(far.has(sender) || far.has(receiver))
            ? []
            : [{ firstAtMs: phase + 350 + Math.floor(random() * 100), stream: toStream(sender) }]
    ).sort((left, right) => left.firstAtMs - right.firstAtMs);
    const told: Told[] = [];
    let lookAtMs: number | undefined;
    const look = (nowMs: number): void => {
        const { report, lookAgainAtMs } = streams.takeDueReport(nowMs);
        lookAtMs = lookAgainAtMs;
        if (report !== undefined) {
            streams.recordTold(report, nowMs);
            told.push(...report.origins.map(({ peerId }) => ({ atMs: nowMs, sender: Number(peerId.slice(1)), receiver })));
        }
    };
    for (let round = 0; round * cadenceMs <= durationMs; round += 1) {
        for (const { firstAtMs, stream } of senders) {
            const nowMs = firstAtMs + round * cadenceMs;
            if (lookAtMs !== undefined && lookAtMs <= nowMs) {
                look(lookAtMs);
            }
            const copy = { refusedAtMs: nowMs, lateByMs: 110 };
            if (streams.recordRefused(stream, copy)) {
                look(nowMs);
            }
        }
    }
    return told;
}

/** The reports about one sender that the server writes it: the others are over its connection's rate. */
function toHeard(aboutOneSender: readonly Told[]): readonly Told[] {
    const { refusalNackRate } = WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS.connection;
    const limiter = createWsQueueBoxServerRateLimiter(refusalNackRate, 0);
    return aboutOneSender.toSorted((left, right) => left.atMs - right.atMs).filter(({ atMs }) => limiter.allowAt(atMs));
}

function toFirstTimeByPair(reports: readonly Told[]): ReadonlyMap<string, number> {
    const firstByPair = new Map<string, number>();
    reports.forEach(({ atMs, receiver, sender }) => {
        const key = `${receiver}/${sender}`;
        firstByPair.set(key, Math.min(atMs, firstByPair.get(key) ?? atMs));
    });
    return firstByPair;
}

function toStream(sender: number): ALNoneKeptStreams.Stream {
    return { originPeerId: `p${String(sender).padStart(3, '0')}`, channel: { groupRef: ROOM, topicId: 'live.pose', typeId: 'pose' } };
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

function createSeededRandom(seed: number): () => number {
    let state = seed * 0x9E3779B1 >>> 0;
    return () => {
        state = state + 0x6D2B79F5 >>> 0;
        let mixed = Math.imul(state ^ state >>> 15, 1 | state);
        mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
        return ((mixed ^ mixed >>> 14) >>> 0) / 4_294_967_296;
    };
}
