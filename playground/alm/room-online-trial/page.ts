import { startRejoinAfterSuspension } from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarGroupPresencePolicy } from '@shared-web/browser/session/group-presence-policy.ts';

/** One player of the shed trial: offers three streams by the clock, and keeps in memory everything it sees. */
export type Kind = 'live' | 'notification' | 'command';
export type Carrier = 'ws' | 'rtc' | 'rtc-with-ws-fallback';

export interface PlayerConfig {
    readonly apiBaseUrl: string;
    readonly name: string;
    readonly groupId: string;
    readonly role: 'owner' | 'member';
    readonly carrier: Carrier;
    /** The presence policy of a game that has one. */
    readonly groupPresence?: RallarGroupPresencePolicy;
    readonly hasGameText?: boolean;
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

const KINDS: readonly Kind[] = ['live', 'notification', 'command'];
const APP = 'shed-trial';
const WORKSPACE = 'default';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const log = {
    /** kind, seq, due at, offered at (0: not offered, the page was away), handle's index */
    sends: [] as [Kind, number, number, number, number][],
    /** kind, sender, seq, sent at, arrived at, carrier */
    arrivals: [] as [Kind, string, number, number, number, string][],
    lifecycle: [] as [number, string, string][],
    /** at, code, round trip where one was measured */
    clockFailures: [] as [number, string, number | undefined][],
    /** Each second: at, unsent on ws, unsent on each rtc channel, rtc peers ready */
    seconds: [] as [number, number, number[], number][],
    congestion: {} as Record<string, number>,
    /** Each second while the page knows a time: at, and whether it calls 5 ms ago still to come or 5 ms ahead past. */
    clockClaims: [] as [number, boolean][],
    /** Each second: at, and whether this page holds itself for the room's director. */
    directs: [] as [number, boolean][],
    /** By way, direction and type of frame: each frame's instant, bytes and, for an answer, how long it took. */
    wire: {} as Record<string, [number, number, number][]>,
    /** Each stream message that came down the WebSocket, whatever the page then did with it: kind, instant, age. */
    frameAges: [] as [string, number, number][],
    /** Each change of who is online in the room, as this page's app sees it: the instant and their user names. */
    online: [] as [number, string[]][],
    errors: [] as [number, string][]
};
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
        this.addEventListener('message', (event) => {
            const kind = toFrameKind(event.data);
            tally(`ws|down|${kind}`, sizeOf(event.data));
            const at = kind.includes('|shed.') ? /\bat\\*":(\d{13})/.exec(event.data)?.[1] : undefined;
            if (at) {
                log.frameAges.push([kind.split('|')[1]!, Date.now(), Date.now() - Number(at)]);
            }
        });
    }
};
type SentData = Parameters<WebSocket['send']>[0];

function toFrameKind(data: SentData): string {
    if (typeof data !== 'string') {
        return 'binary';
    }
    if (!data.startsWith('{')) {
        return data.slice(0, 24).split(' ')[0]!;
    }
    try {
        const frame = JSON.parse(data);
        return `${frame.route?.topicId ?? '-'}|${
            frame.payload?.typeId ?? frame.type ?? Object.keys(frame).slice(0, 3).join('+')
        }`;
    }
    catch {
        return 'text';
    }
}

function tally(name: string, bytes: number, tookMs = 0): void {
    (log.wire[name] ??= []).push([Date.now(), bytes, tookMs]);
}

const sizeOf = (data: SentData): number =>
    typeof data === 'string' ? data.length : (data as ArrayBuffer)?.byteLength ?? 0;
const sendOnSocket = WebSocket.prototype.send;
WebSocket.prototype.send = function (data) {
    tally(`ws|up|${toFrameKind(data)}`, sizeOf(data));
    return sendOnSocket.call(this, data);
};
const sendOnChannel = RTCDataChannel.prototype.send;
RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: never) {
    tally(`rtc|up|${this.label}|${toFrameKind(data)}`, sizeOf(data));
    return sendOnChannel.call(this, data);
};
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
    const startedAt = Date.now();
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const name = `http|${method}|${url.pathname.replace(/[0-9a-f-]{20,}|shed-[\w-]+|p\d-[\w-]+/g, '*')}`;
    try {
        const response = await nativeFetch(input, init);
        tally(
            `${name}|${response.status}`,
            Number(response.headers.get('content-length') ?? 0),
            Date.now() - startedAt
        );
        return response;
    }
    catch (error) {
        tally(`${name}|failed`, 0, Date.now() - startedAt);
        throw error;
    }
};
const createDataChannel = RTCPeerConnection.prototype.createDataChannel;
RTCPeerConnection.prototype.createDataChannel = function (label, options) {
    const channel = createDataChannel.call(this, label, options);
    channels.push(channel);
    return channel;
};

/** Records of a game's entities, which shrink to a fraction where random letters keep three quarters. */
function toGameText(bytes: number): string {
    let text = '';
    for (let id = 0; text.length < bytes; id += 1) {
        const [x, y, z] = [0, 0, 0].map(() => Number((Math.random() * 40 - 20).toFixed(2)));
        text += `${
            JSON.stringify({ entityId: `enemy-${id}`, state: 'moving', position: { x, y, z }, health: 100 - id % 7 })
        },`;
    }
    return text.slice(0, bytes);
}

function filler(bytes: number): string {
    if (config.hasGameText) {
        return toGameText(bytes);
    }
    // Random letters: they compress to three quarters at best, where a repeated letter vanishes.
    const values = crypto.getRandomValues(new Uint8Array(bytes));
    return Array.from(values, (value) => ALPHABET[value & 63]).join('');
}

const channelOf = Object.fromEntries(KINDS.map((kind) => [
    kind,
    rallar.messages.room<Payload>({
        topicId: `room.shed`,
        typeId: `shed.${kind}.v1`,
        purpose: kind,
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
            ...(input.groupPresence ? { groupPresence: input.groupPresence } : {}),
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
        rallar.rooms.onChange(({ members }) => {
            const names = members.filter(({ isOnline }) => isOnline).map(({ username }) => username).sort();
            if (names.join() !== log.online.at(-1)?.[1].join()) {
                log.online.push([Date.now(), names]);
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
            password: 'shed-trial-secret-1',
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
    async direct() {
        await rallar.director.appoint(roomRef());
    },
    async openRoom() {
        await rallar.rtc.openRoom(roomRef()).catch((error) => void log.errors.push([Date.now(), String(error)]));
    },
    /** Every stream runs by the clock from `startAt`, whatever became of its earlier sends. */
    stream(streams: readonly Stream[], startAt: number, endAt: number) {
        for (const { kind, intervalMs, bytes } of streams) {
            const phase = Math.random() * intervalMs;
            let seq = 0;
            const next = (): void => {
                const due = startAt + phase + seq * intervalMs;
                if (due >= endAt || stopped) {
                    return;
                }
                setTimeout(() => {
                    offer({ kind, seq, due, bytes });
                    seq += 1;
                    next();
                }, Math.max(0, due - Date.now()));
            };
            next();
        }
        setInterval(() => {
            const socket = sockets.findLast((candidate) => candidate.readyState === 1);
            const open = channels.filter((channel) => channel.readyState === 'open' && channel.bufferedAmount > 0);
            const now = Date.now();
            const [ago, ahead] = [rallar.compareDeadline(now - 5), rallar.compareDeadline(now + 5)];
            if (ago !== 'unavailable') {
                log.clockClaims.push([now, ago === 'before' || ahead === 'at-or-after']);
            }
            const status = rallar.director.status(roomRef());
            log.directs.push([now, status.isDirector]);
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

interface OfferInput {
    readonly kind: Kind;
    readonly seq: number;
    /** When the stream's clock asked for it. */
    readonly due: number;
    readonly bytes: number;
}

function offer({ kind, seq, due, bytes }: OfferInput): void {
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
        ...(kind === 'command' ? { ack: 'all-logical-recipients' as const } : {})
    }).then((handle) => {
        const index = handles.push(handle) - 1;
        row[4] = index;
        handle.onEvent((event) => {
            ends[index] = [Date.now(), JSON.stringify(event).slice(0, 60)];
        });
    }, (error) => void log.errors.push([Date.now(), `${kind}: ${String(error)}`]));
}

declare global {
    interface Window {
        trial: typeof trial;
    }
}
window.trial = trial;
