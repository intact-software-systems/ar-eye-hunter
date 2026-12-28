import { startRejoinAfterSuspension } from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

/** One player of the room: offers its streams by the clock, and keeps in memory everything it sees. */
/** `ordered` is a `command` on one hop-ordered track of its sender. */
export type Kind = 'live' | 'notification' | 'command' | 'ordered';
export type Carrier = 'ws' | 'rtc' | 'rtc-with-ws-fallback';

export interface PlayerConfig {
    readonly apiBaseUrl: string;
    readonly name: string;
    readonly groupId: string;
    readonly role: 'owner' | 'member';
    readonly carrier: Carrier;
}

export interface Stream {
    readonly kind: Kind;
    readonly intervalMs: number;
    readonly bytes: number;
}

interface Payload {
    readonly kind: Kind;
    readonly from: string;
    readonly seq: number;
    readonly at: number;
    readonly filler: string;
}

const KINDS: readonly Kind[] = ['live', 'notification', 'command', 'ordered'];
const TERMINAL_STATES: readonly string[] = ['acknowledged', 'failed', 'expired', 'rejected', 'cancelled', 'superseded'];
const APP = 'command-room';
const WORKSPACE = 'default';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const log = {
    /** kind, seq, due at, offered at (0: not offered, the page was away), handle's index */
    sends: [] as [Kind, number, number, number, number][],
    /** kind, sender, seq, sent at, arrived at, carrier */
    arrivals: [] as [Kind, string, number, number, number, string][],
    lifecycle: [] as [number, string, string][],
    clockFailures: [] as unknown[],
    /** Each second: at, unsent on ws, unsent on each rtc channel, rtc peers ready, who they are, and the neighbour of each channel with unsent bytes */
    seconds: [] as [number, number, number[], number, readonly string[], string[]][],
    /** By ten seconds, then `<in|out>/<neighbour>/<first sender>/<kind>`: first copies of application messages over rtc. */
    hops: {} as Record<number, Record<string, number>>,
    /** Round-trip probes on the rtc channels: at, out or in, ping or pong, neighbour, and a pong's round trip. */
    pings: [] as [number, string, string, string, number | null][],
    congestion: {} as Record<string, number>,
    /** By second, then `<work kind>/<outcome>`: the runs of the page's outbound work, and the milliseconds they took. */
    work: {} as Record<number, Record<string, [number, number]>>,
    /** Every message of a track that this page gave up waiting for. */
    skips: [] as [number, string][],
    errors: [] as [number, string][],
    /** By second, then `<carrier>/<direction>/<class>`: the bytes handed over at the page's sockets and channels. */
    frames: {} as Record<number, Record<string, number>>,
    /** By ten seconds, then `<carrier>/<direction>`: how many frames were ALM's controls, receipts nearly all. */
    receiptFrames: {} as Record<number, Record<string, number>>,
    /** Asked at, and the wait for the answer however late; an unanswered one has none. */
    clock: [] as [number, number | null][],
    /** Path, asked at, milliseconds. */
    http: [] as [string, number, number][]
};
const clockAsked = new Map<string, [number, number | null]>();
const seenFrames = new Set<string>();

/** The class of a frame: a clock frame, ALM's controls, a copy sent before, an application message, or the platform's. */
function recordFrame(carrier: 'ws' | 'rtc', direction: 'out' | 'in', data: unknown, channel: string, peer = ''): void {
    if (typeof data !== 'string') {
        return;
    }
    const clock = /^rallar\.clock\.(request|reply)\.v1 ([0-9a-f-]{36})/.exec(data);
    if (clock !== null) {
        const asked = clockAsked.get(clock[2]!);
        if (clock[1] === 'request') {
            const row: [number, number | null] = [Date.now(), null];
            clockAsked.set(clock[2]!, row);
            log.clock.push(row);
        }
        else if (asked !== undefined) {
            asked[1] = Date.now() - asked[0];
        }
    }
    const ping = carrier === 'rtc' ? /"pingType":"(ping|pong)","ts":([\d.]+)/.exec(data) : null;
    if (ping !== null) {
        const roundTripMs = direction === 'in' && ping[1] === 'pong'
            ? Math.round(performance.now() - Number(ping[2]))
            : null;
        log.pings.push([Date.now(), direction, ping[1]!, peer, roundTripMs]);
    }
    const typeId = /"typeId":"([^"]+)"/.exec(data)?.[1] ?? '';
    const msgId = /"msgId":"([^"]+)"/.exec(data)?.[1];
    const key = `${carrier}/${direction}/${channel}/${msgId}`;
    const isApplication = typeId.startsWith('command-room.');
    const name = clock !== null
        ? 'clock'
        : typeId.startsWith('al.control.')
        ? 'receipts'
        : isApplication && seenFrames.has(key)
        ? 'sent again'
        : isApplication
        ? typeId.split('.')[1]!
        : 'platform';
    if (name === 'receipts') {
        const counts = log.receiptFrames[Math.floor(Date.now() / 10_000) * 10_000] ??= {};
        counts[`${carrier}/${direction}`] = (counts[`${carrier}/${direction}`] ?? 0) + 1;
    }
    if (carrier === 'rtc' && isApplication && !seenFrames.has(key)) {
        const origin = /\\?"from\\?":\\?"(p\d+)-/.exec(data)?.[1] ?? '?';
        const hops = log.hops[Math.floor(Date.now() / 10_000) * 10_000] ??= {};
        const hop = `${direction}/${peer}/${origin}/${typeId.split('.')[1]!}`;
        hops[hop] = (hops[hop] ?? 0) + 1;
    }
    seenFrames.add(key);
    const second = log.frames[Math.floor(Date.now() / 1000)] ??= {};
    const label = `${carrier}/${direction}/${name}`;
    second[label] = (second[label] ?? 0) + data.length;
}
const handles: RallarMessageHandle[] = [];
const ends: Record<number, [number, string]> = {};
const sockets: WebSocket[] = [];
const channels: RTCDataChannel[] = [];
let away = false;
let stopped = false;
let config: PlayerConfig;

const NativeWebSocket = window.WebSocket;
window.WebSocket = class extends NativeWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        sockets.push(this);
        this.addEventListener('message', (event) => recordFrame('ws', 'in', event.data, 'ws'));
    }
    override send(data: Parameters<WebSocket['send']>[0]): void {
        recordFrame('ws', 'out', data, 'ws');
        super.send(data);
    }
};
const createDataChannel = RTCPeerConnection.prototype.createDataChannel;
const channelNames = new WeakMap<RTCDataChannel, string>();
const nameOf = (channel: RTCDataChannel): string => {
    const name = channelNames.get(channel) ?? crypto.randomUUID();
    channelNames.set(channel, name);
    return name;
};
const peerOf = (channel: RTCDataChannel): string =>
    (channel as RTCDataChannel & { roomPeer?: string; }).roomPeer ?? '?';
const nativeSend = RTCDataChannel.prototype.send;
RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
    recordFrame('rtc', 'out', data, nameOf(this), peerOf(this));
    if (!channels.includes(this)) {
        channels.push(this);
    }
    nativeSend.call(this, data);
};
const listen = (channel: RTCDataChannel) =>
    channel.addEventListener(
        'message',
        (event) => recordFrame('rtc', 'in', event.data, nameOf(channel), peerOf(channel))
    );
const NativePeerConnection = window.RTCPeerConnection;
window.RTCPeerConnection = class extends NativePeerConnection {
    constructor(configuration?: RTCConfiguration) {
        super(configuration);
        this.addEventListener('datachannel', (event) => listen(event.channel));
    }
};
new PerformanceObserver((entries) => {
    for (const { name, startTime, duration } of entries.getEntries()) {
        log.http.push([new URL(name).pathname, performance.timeOrigin + startTime, duration]);
    }
}).observe({ type: 'resource', buffered: true });
RTCPeerConnection.prototype.createDataChannel = function (label, options) {
    const channel = createDataChannel.call(this, label, options);
    channels.push(channel);
    listen(channel);
    return channel;
};

function filler(bytes: number): string {
    // Random letters: they compress to three quarters at best, where a repeated letter vanishes.
    const values = crypto.getRandomValues(new Uint8Array(bytes));
    return Array.from(values, (value) => ALPHABET[value & 63]).join('');
}

const channelOf = Object.fromEntries(KINDS.map((kind) => [
    kind,
    rallar.messages.room<Payload>({
        topicId: `room.command-room`,
        typeId: `command-room.${kind}.v1`,
        purpose: kind === 'ordered' ? 'command' : kind,
        access: 'members',
        ...(kind === 'live'
            ? { publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } } }
            : {})
    })
])) as Record<Kind, ReturnType<typeof rallar.messages.room<Payload>>>;

function roomRef() {
    return { applicationId: APP, workspaceId: WORKSPACE, groupId: config.groupId };
}

async function enter(): Promise<void> {
    await rallar.connect();
    await rallar.rooms.join({ roomRef: roomRef() });
}

const trial = {
    async join(input: PlayerConfig) {
        config = input;
        rallar.configure({ apiBaseUrl: input.apiBaseUrl });
        rallar.setDefaults({
            applicationId: APP,
            workspaceId: WORKSPACE,
            diagnosticsPorts: {
                serverClockDiagnostics: (failure) =>
                    log.clockFailures.push([Date.now(), failure.code, failure.roundTripMs]),
                outboundDiagnostics: (event) => {
                    if ('kind' in event && event.kind === 'effect-drain') {
                        for (const { payloadKind, outcome, startedAtMs, durationMs } of event.claims) {
                            const second = log.work[Math.floor(startedAtMs / 1000)] ??= {};
                            const runs = second[`${payloadKind}/${outcome}`] ??= [0, 0];
                            runs[0] += 1;
                            runs[1] += durationMs;
                        }
                    }
                    if ('kind' in event && event.kind === 'congestion') {
                        const key = `${event.carrier}/${event.action}/${event.priority}`;
                        log.congestion[key] = (log.congestion[key] ?? 0) + 1;
                    }
                }
            }
        });
        rallar.ws.onLifecycle((event) => void log.lifecycle.push([Date.now(), event.kind, event.reason ?? '']));
        rallar.messages.onOrderingTrackBreak((skip) => void log.skips.push([Date.now(), JSON.stringify(skip)]));
        for (const kind of KINDS) {
            const onArrival = (carrier: string) => (payload: Payload) =>
                void log.arrivals.push([payload.kind, payload.from, payload.seq, payload.at, Date.now(), carrier]);
            channelOf[kind].onWs(onArrival('ws'));
            channelOf[kind].onRtc(onArrival('rtc'));
        }
        await rallar.auth.registerAndLogin({
            username: input.name,
            password: 'command-room-secret-1',
            displayName: input.name
        });
        await rallar.connect();
        if (input.role === 'owner') {
            await rallar.rooms.create({
                groupId: input.groupId,
                displayName: input.groupId,
                joinMode: 'open',
                maxMembers: 64
            });
        }
        else {
            await rallar.rooms.join({ roomRef: roomRef() });
        }
        startRejoinAfterSuspension({
            ws: rallar.ws,
            suspended: () => {
                away = true;
                log.lifecycle.push([Date.now(), 'app-away', '']);
            },
            rejoin: async (signal) => {
                await enter();
                signal.throwIfAborted();
                away = false;
                log.lifecycle.push([Date.now(), 'app-back', '']);
            },
            failed: (error) => void log.lifecycle.push([Date.now(), 'app-gave-up', error.message])
        });
        const session = rallar.auth.restore()!;
        return { sessionId: session.sessionId, clientId: session.clientId, accessToken: session.accessToken };
    },
    readyPeers: () => rallar.rtc.readyPeerIds().length,
    async openRoom() {
        await rallar.rtc.openRoom(roomRef()).catch((error) => void log.errors.push([Date.now(), String(error)]));
    },
    /** Every stream runs by the clock from `startAt`, whatever became of its earlier sends. */
    stream(streams: readonly Stream[], startAt: number, endAt: number) {
        for (const { kind, intervalMs, bytes } of streams) {
            // Spread over the interval, and the same in every run: by the player's place and the kind.
            const phase = (Number(/^p(\d+)/.exec(config.name)?.[1] ?? 0) * 0.37 + KINDS.indexOf(kind) * 0.23) % 1 *
                intervalMs;
            let seq = 0;
            const next = (): void => {
                const due = startAt + phase + seq * intervalMs;
                if (due >= endAt || stopped) {
                    return;
                }
                setTimeout(() => {
                    offer(kind, seq, due, bytes);
                    seq += 1;
                    next();
                }, Math.max(0, due - Date.now()));
            };
            next();
        }
        setInterval(() => {
            const socket = sockets.findLast((candidate) => candidate.readyState === 1);
            const open = channels.filter((channel) => channel.readyState === 'open' && channel.bufferedAmount > 0);
            log.seconds.push([
                Date.now(),
                socket?.bufferedAmount ?? -1,
                open.map((channel) => channel.bufferedAmount),
                rallar.rtc.readyPeerIds().length,
                [...rallar.rtc.readyPeerIds()],
                open.map(peerOf)
            ]);
        }, 1000);
    },
    read() {
        stopped = true;
        return {
            ...log,
            states: handles.map((handle, index) => {
                const lifecycle = handle.lifecycle();
                return [lifecycle.state, JSON.stringify(lifecycle.evidence.failure ?? null), ends[index]?.[0] ?? 0];
            }),
            usage: (() => {
                try {
                    return rallar.messages.readUsage();
                }
                catch (error) {
                    return String(error);
                }
            })()
        };
    }
};

/** A receipt is awaited for the run's time where it names one. */
function toQos() {
    const { roomAckTimeoutMs } = globalThis as { roomAckTimeoutMs?: number; };
    return roomAckTimeoutMs === undefined
        ? {}
        : { ack: { algo: 'receiver' as const, opts: { timeoutMs: roomAckTimeoutMs } } };
}

function offer(kind: Kind, seq: number, due: number, bytes: number): void {
    if (away) {
        log.sends.push([kind, seq, due, 0, -1]);
        return;
    }
    const at = Date.now();
    const row: [Kind, number, number, number, number] = [kind, seq, due, at, -1];
    log.sends.push(row);
    channelOf[kind].send({ kind, from: config.name, seq, at, filler: filler(bytes) }, {
        roomRef: roomRef(),
        scope: 'room',
        strategy: config.carrier,
        ...(kind === 'live' ? { resourceId: 'pose' } : {}),
        ...(kind === 'command' || kind === 'ordered' ? { ack: 'all-logical-recipients' as const } : {}),
        ...(kind === 'ordered' ? { orderingKey: 'orders' } : {}),
        ...(kind === 'live' ? {} : { qos: toQos() })
    }).then((handle) => {
        const index = handles.push(handle) - 1;
        row[4] = index;
        handle.onEvent(() => {
            const { state } = handle.lifecycle();
            if (ends[index] === undefined && TERMINAL_STATES.includes(state)) {
                ends[index] = [Date.now(), state];
            }
        });
    }, (error) => void log.errors.push([Date.now(), `${kind}: ${String(error)}`]));
}

declare global {
    interface Window {
        trial: typeof trial;
    }
}
window.trial = trial;
