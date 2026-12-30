import { startRejoinAfterSuspension } from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { rallar } from '@shared-web/browser/rallar.ts';

/** One player of the full connection trial: offers three streams by the clock, and keeps in memory everything it sees. */
export type Kind = 'live' | 'notification' | 'command';
export type Carrier = 'ws' | 'rtc' | 'rtc-with-ws-fallback';

export interface PlayerConfig {
    readonly apiBaseUrl: string;
    readonly name: string;
    readonly groupId: string;
    readonly role: 'owner' | 'member';
    readonly carrier: Carrier;
}

/** `hard`: random letters. `game`: records like a game's, which shrink as a recorded game's messages do. */
export type TextKind = 'hard' | 'game';

export interface Stream {
    readonly kind: Kind;
    readonly text: TextKind;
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

export interface StreamPlan {
    readonly streams: readonly Stream[];
    readonly startAt: number;
    readonly endAt: number;
    /** `command`s offered at once whenever the page's WebSocket opens again. */
    readonly burstOnOpen: number;
}

/** Above every number a stream by the clock reaches. */
const FIRST_BURST_SEQ = 1_000_000;
const KINDS: readonly Kind[] = ['live', 'notification', 'command'];
const APP = 'full-connection';
const WORKSPACE = 'default';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const log = {
    /** kind, seq, due at, offered at (0: not offered, the page was away), handle's index */
    sends: [] as [Kind, number, number, number, number][],
    /** kind, sender, seq, sent at, arrived at, carrier */
    arrivals: [] as [Kind, string, number, number, number, string][],
    lifecycle: [] as [number, string, string][],
    clockFailures: [] as unknown[],
    /** Each second: at, unsent on ws, unsent on each rtc channel, rtc peers ready */
    seconds: [] as [number, number, number[], number][],
    congestion: {} as Record<string, number>,
    /** Heard that a player keeps none of this page's `live` values: at, and the event cut short. */
    noneKept: [] as [number, string][],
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
function recordFrame(carrier: 'ws' | 'rtc', direction: 'out' | 'in', data: unknown, channel: string): void {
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
    const typeId = /"typeId":"([^"]+)"/.exec(data)?.[1] ?? '';
    const msgId = /"msgId":"([^"]+)"/.exec(data)?.[1];
    const key = `${carrier}/${direction}/${channel}/${msgId}`;
    const isApplication = typeId.startsWith('trial.');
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
    seenFrames.add(key);
    const second = log.frames[Math.floor(Date.now() / 1000)] ??= {};
    const label = `${carrier}/${direction}/${name}`;
    second[label] = (second[label] ?? 0) + data.length;
}
const handles: RallarMessageHandle[] = [];
/** When each send first ended, and the event that ended it. */
const ends: Record<number, [number, string]> = {};
const ENDED_STATES = new Set(['acknowledged', 'failed', 'expired', 'rejected', 'superseded']);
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
const nativeSend = RTCDataChannel.prototype.send;
RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
    recordFrame('rtc', 'out', data, nameOf(this));
    if (!channels.includes(this)) {
        channels.push(this);
    }
    nativeSend.call(this, data);
};
const listen = (channel: RTCDataChannel) =>
    channel.addEventListener('message', (event) => recordFrame('rtc', 'in', event.data, nameOf(channel)));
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

function filler(text: TextKind, bytes: number): string {
    return text === 'hard' ? toHardText(bytes) : toGameText(bytes);
}

/** Random letters: they compress to three quarters at best, where a repeated letter vanishes. */
function toHardText(bytes: number): string {
    const values = crypto.getRandomValues(new Uint8Array(bytes));
    return Array.from(values, (value) => ALPHABET[value & 63]).join('');
}

function toGameText(bytes: number): string {
    const records: string[] = [];
    let length = 0;
    for (let id = 0; length < bytes; id += 1) {
        const [x, y, z] = [0, 0, 0].map(() => Number((Math.random() * 40 - 20).toFixed(2)));
        const record = JSON.stringify({
            entityId: `enemy-${id}`,
            state: 'moving',
            position: { x, y, z },
            health: 100 - id % 7
        });
        records.push(record);
        length += record.length;
    }
    return records.join(',').slice(0, bytes);
}

const channelOf = Object.fromEntries(KINDS.map((kind) => [
    kind,
    rallar.messages.room<Payload>({
        topicId: `room.trial`,
        typeId: `trial.${kind}.v1`,
        purpose: kind,
        access: 'members',
        ...(kind === 'live'
            ? {
                publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
                onNoneKept: (loss) => void log.noneKept.push([Date.now(), JSON.stringify(loss).slice(0, 200)])
            }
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
    /** A run refuses a page that was not built from the commit whose server it starts. */
    builtFrom: __TRIAL_BUILT_FROM__,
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
                    if (event.kind === 'congestion') {
                        const key = `${event.carrier}/${event.action}/${event.priority}`;
                        log.congestion[key] = (log.congestion[key] ?? 0) + 1;
                    }
                }
            }
        });
        rallar.ws.onLifecycle((event) => void log.lifecycle.push([Date.now(), event.kind, event.reason ?? '']));
        for (const kind of KINDS) {
            const onArrival = (carrier: string) => (payload: Payload) =>
                void log.arrivals.push([payload.kind, payload.from, payload.seq, payload.at, Date.now(), carrier]);
            channelOf[kind].onWs(onArrival('ws'));
            channelOf[kind].onRtc(onArrival('rtc'));
        }
        await rallar.auth.registerAndLogin({
            username: input.name,
            password: 'full-connection-secret-1',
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
    stream({ streams, startAt, endAt, burstOnOpen }: StreamPlan) {
        const bursts = streams.find(({ kind }) => kind === 'command');
        let burstSeq = FIRST_BURST_SEQ;
        rallar.ws.onLifecycle((event) => {
            if (event.kind === 'open' && bursts !== undefined && !stopped && Date.now() < endAt) {
                Array.from({ length: burstOnOpen }, () => offer(bursts, burstSeq++, Date.now()));
            }
        });
        for (const { kind, text, intervalMs, bytes } of streams) {
            const phase = Math.random() * intervalMs;
            let seq = 0;
            const next = (): void => {
                const due = startAt + phase + seq * intervalMs;
                if (due >= endAt || stopped) {
                    return;
                }
                setTimeout(() => {
                    offer({ kind, text, bytes }, seq, due);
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
                rallar.rtc.readyPeerIds().length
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

/** A way may ask that a receipt is awaited longer than today's 2 s. */
function toQos(): { ack: { algo: 'receiver'; opts: { timeoutMs: number; }; }; } | undefined {
    const { ackTimeoutMs } = (globalThis as { __trial?: { ackTimeoutMs?: number; }; }).__trial ?? {};
    return ackTimeoutMs === undefined ? undefined : { ack: { algo: 'receiver', opts: { timeoutMs: ackTimeoutMs } } };
}

function offer({ kind, text, bytes }: Pick<Stream, 'kind' | 'text' | 'bytes'>, seq: number, due: number): void {
    if (away) {
        log.sends.push([kind, seq, due, 0, -1]);
        return;
    }
    const at = Date.now();
    const row: [Kind, number, number, number, number] = [kind, seq, due, at, -1];
    log.sends.push(row);
    channelOf[kind].send({ kind, from: config.name, seq, at, filler: filler(text, bytes) }, {
        roomRef: roomRef(),
        scope: 'room',
        strategy: config.carrier,
        ...(kind === 'live' ? { resourceId: 'pose' } : {}),
        ...(kind === 'command' ? { ack: 'all-logical-recipients' as const } : {}),
        ...(kind === 'live' ? {} : { qos: toQos() })
    }).then((handle) => {
        const index = handles.push(handle) - 1;
        row[4] = index;
        handle.onEvent((event) => {
            const { state } = handle.lifecycle();
            if (ends[index] === undefined && ENDED_STATES.has(state)) {
                ends[index] = [Date.now(), JSON.stringify(event).slice(0, 60)];
            }
        });
    }, (error) => void log.errors.push([Date.now(), `${kind}: ${String(error)}`]));
}

declare const __TRIAL_BUILT_FROM__: string;

declare global {
    interface Window {
        trial: typeof trial;
    }
}
window.trial = trial;
