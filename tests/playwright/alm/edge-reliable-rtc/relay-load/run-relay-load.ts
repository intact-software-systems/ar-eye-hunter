import { EDGE_TRIAL_DATA_TYPE_ID } from '../edge-trial-contract.ts';
import { toConfirmationsSent } from '../page/to-confirmations-sent.ts';
import { SimulatedRoom, type PresentPlayer, type RoomBenchInput } from '../room-bench/run-room-bench.ts';
import { compileSimulatedPagePrograms } from '../room-bench/simulated-page.ts';
import { SimulatedProcessor } from '../room-bench/simulated-processor.ts';
import { SimulatedRealm } from '../room-bench/simulated-realm.ts';
import { SimulatedServer } from '../room-bench/simulated-server.ts';
import { VirtualClock } from '../room-bench/virtual-clock.ts';
import type { RelayFrame, RelayLoadRecord } from './compute-relay-load-figures.ts';

const STARTED_AT_MS = Date.UTC(2026, 0, 1);
const TYPE_ID = /"typeId":"([^"]+)"/;
/** Longer than any repeat of the messages that choose the page. */
const CHOICE_DRAIN_MS = 10_000;
const CHOICE_INTERVAL_MS = 1_000;
const WARM_UP_ROUNDS = 5;

export interface RelayLoadInput {
    readonly room: RoomBenchInput;
    /** The first so many pages send. */
    readonly senderCount: number;
    readonly messagesPerSecond: number;
}

export interface RelayLoadRun {
    readonly relayName: string;
    readonly neighbourCount: number;
    readonly record: RelayLoadRecord;
}

interface RawFrame {
    readonly way: 'in' | 'out';
    readonly atMs: number;
    readonly text: string;
}

/**
 * How much one page keeps up with. A room of simulated pages forms; the page that passes on the most ACK frames gets a
 * processor, so its own work takes the time that it takes this machine; all other pages answer at once. Every page runs
 * the real code. Nobody joins or leaves.
 */
export async function runRelayLoad(
    { room: input, senderCount, messagesPerSecond }: RelayLoadInput,
    observer: { readonly start: () => Promise<void>; readonly stop: () => Promise<void>; }
): Promise<RelayLoadRun> {
    const clock = new VirtualClock(STARTED_AT_MS);
    const realm = new SimulatedRealm('server', clock, input.seed);
    const silent = () => undefined;
    const log = Object.assign(Object.create(console) as Console, {
        log: silent,
        info: silent,
        debug: silent,
        warn: silent
    });
    const [server, programs] = await Promise.all([
        SimulatedServer.start({ ...input, realm, log }),
        compileSimulatedPagePrograms()
    ]);
    const room = new SimulatedRoom(input, { clock, server, programs });
    await room.formRoom();
    const senders = room.getPlayers().slice(0, senderCount);
    const relay = await chooseRelay({ clock, players: room.getPlayers(), senders, payloadBytes: input.payloadBytes });
    const sentBefore = new Map(senders.map((sender) => [sender.name, readSends(sender).length]));

    const raw: RawFrame[] = [];
    relay.simulated.watchFrames((way, text) => raw.push({ way, atMs: clock.nowMs(), text }));
    const readSignatureMs = timeSignatures(relay.simulated.realm);
    const processor = new SimulatedProcessor(clock, () => performance.now());
    relay.simulated.realm.startProcessor(processor);
    await observer.start();
    const startedAtMs = clock.nowMs();
    const intervalMs = senderCount / messagesPerSecond * 1_000;
    senders.forEach(({ simulated }, index) =>
        simulated.page.startSending({
            delayMs: index * intervalMs / senderCount,
            intervalMs,
            payloadBytes: input.payloadBytes
        })
    );
    const stoppedAtMs = startedAtMs + input.durationMs;
    await clock.runUntil(stoppedAtMs);
    senders.forEach(({ simulated }) => simulated.page.stopSending());
    await clock.runUntil(stoppedAtMs + input.drainMs);
    await observer.stop();
    return {
        relayName: relay.name,
        neighbourCount: Object.values(relay.simulated.page.readLayout()[relay.sessionId] ?? []).length,
        record: {
            startedAtMs,
            stoppedAtMs,
            frames: raw.map(toRelayFrame),
            tasks: processor.tasks,
            unfinishedTaskCount: processor.getWaitingCount(),
            signatureMs: readSignatureMs(),
            sends: senders.flatMap((sender) => readSends(sender).slice(sentBefore.get(sender.name)))
        }
    };
}

/** Every sender sends a few messages, which also warms the code up; the page that sent the most ACK frames is the one. */
async function chooseRelay(
    { clock, players, senders, payloadBytes }: {
        readonly clock: VirtualClock;
        readonly players: readonly PresentPlayer[];
        readonly senders: readonly PresentPlayer[];
        readonly payloadBytes: number;
    }
): Promise<PresentPlayer> {
    const ackFrames = new Map(players.map(({ name }) => [name, 0]));
    players.forEach(({ name, simulated }) =>
        simulated.watchFrames((way, text) => {
            if (way === 'out' && toTypeId(text).startsWith('al.control.ack.')) {
                ackFrames.set(name, ackFrames.get(name)! + 1);
            }
        })
    );
    senders.forEach(({ simulated }, index) =>
        simulated.page.startSending({
            delayMs: index * CHOICE_INTERVAL_MS / senders.length,
            intervalMs: CHOICE_INTERVAL_MS,
            payloadBytes
        })
    );
    await clock.runUntil(clock.nowMs() + WARM_UP_ROUNDS * CHOICE_INTERVAL_MS);
    senders.forEach(({ simulated }) => simulated.page.stopSending());
    await clock.runUntil(clock.nowMs() + CHOICE_DRAIN_MS);
    players.forEach(({ simulated }) => simulated.watchFrames(() => undefined));
    return [...players].sort((left, right) => ackFrames.get(right.name)! - ackFrames.get(left.name)!)[0]!;
}

function readSends({ simulated }: PresentPlayer) {
    return simulated.page.readRecord().sends;
}

/** The simulated WebCrypto answers within the call, so a browser's other threads are counted as the page's own here. */
function timeSignatures(realm: SimulatedRealm): () => number {
    const { prototype } = realm.globals.SubtleCrypto as { readonly prototype: SubtleCrypto; };
    let spentMs = 0;
    for (const name of ['sign', 'verify'] as const) {
        const compute = prototype[name] as (...input: never[]) => Promise<ArrayBuffer | boolean>;
        Reflect.set(prototype, name, function (this: SubtleCrypto, ...input: never[]) {
            const startedAtMs = performance.now();
            const answer = compute.apply(this, input);
            spentMs += performance.now() - startedAtMs;
            return answer;
        });
    }
    return () => spentMs;
}

function toRelayFrame({ way, atMs, text }: RawFrame): RelayFrame {
    const typeId = toTypeId(text);
    return {
        way,
        atMs,
        typeId,
        data: typeId === EDGE_TRIAL_DATA_TYPE_ID ? toDataMessage(text) : undefined,
        confirmations: way === 'out' ? toConfirmationsSent(text, typeId, atMs) : []
    };
}

function toDataMessage(text: string): RelayFrame['data'] {
    const { id: { msgId }, payload } = JSON.parse(text) as {
        readonly id: { readonly msgId: string; };
        readonly payload: { readonly resource: string; };
    };
    const { sentAtMs } = JSON.parse(payload.resource) as { readonly sentAtMs: number; };
    return { messageId: msgId, sentAtMs };
}

function toTypeId(text: string): string {
    return TYPE_ID.exec(text)?.[1] ?? 'other';
}
