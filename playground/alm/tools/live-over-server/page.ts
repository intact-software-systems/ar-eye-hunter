import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { readableAcceptedOverlayCache } from '@shared/repository/overlays-repository.ts';
import { readOverlayForGroup } from '@shared/services/webrtc-group-overlay-reading.ts';

const SCOPE = { applicationId: 'hold-bench', workspaceId: 'default' };
type Kind = 'live' | 'command' | 'rtconly' | 'big' | 'small' | 'ordered';
const KINDS: readonly Kind[] = ['live', 'command', 'rtconly', 'big', 'small', 'ordered'];
// Outbound events by minute-free key: congestion decisions, and hand-offs the open breaker or the rate limiter refused.
const counts: Record<string, number> = {}, refusals: [number, string, number][] = [];
interface Payload {
    k: string;
    t: number;
    x: unknown;
}
const sends: Record<string, unknown>[] = [],
    arrivals: [string, number, 'ws' | 'rtc'][] = [],
    samples: unknown[] = [],
    errors: string[] = [];

// Every data channel and socket of the page, read natively each 100 ms: [t, [[channel, unsent, handed over so far]...], socket unsent, socket handed over, ms since the last frame came in, frames in].
interface Seen {
    label: string;
    sent: number;
    n: number;
    dc: RTCDataChannel;
}
const dcs: Seen[] = [], bySeen = new WeakMap<RTCDataChannel, Seen>();
const wsSeen = { ws: undefined as WebSocket | undefined, sent: 0, lastIn: 0, in: 0 };
const trace: [number, [number, number, number][], number, number, number, number][] = [];
const nativeSend = RTCDataChannel.prototype.send;
RTCDataChannel.prototype.send = function (this: RTCDataChannel, data: any) {
    let s = bySeen.get(this);
    if (!s) {
        s = { label: this.label, sent: 0, n: dcs.length, dc: this };
        dcs.push(s);
        bySeen.set(this, s);
    }
    s.sent += data.length ?? data.byteLength ?? data.size;
    return nativeSend.call(this, data);
} as never;
const nativeWs = WebSocket.prototype.send;
WebSocket.prototype.send = function (this: WebSocket, data: any) {
    if (wsSeen.ws !== this) {
        wsSeen.ws = this;
        wsSeen.lastIn = Date.now();
        this.addEventListener('message', () => {
            wsSeen.lastIn = Date.now();
            wsSeen.in++;
        });
    }
    wsSeen.sent += data.length ?? 0;
    return nativeWs.call(this, data);
} as never;
setInterval(() => {
    trace.push([
        Date.now(),
        dcs.filter((s) => s.dc.readyState === 'open').map((s) => [s.n, s.dc.bufferedAmount, s.sent]),
        wsSeen.ws?.bufferedAmount ?? -1,
        wsSeen.sent,
        Date.now() - wsSeen.lastIn,
        wsSeen.in
    ]);
}, 100);
let room = '', name = '';
let stopped = false;
const channels = {} as Record<Kind, ReturnType<typeof rallar.messages.room<Payload>>>;

const numbers = (count: number) =>
    Array.from(
        { length: count },
        () => ({
            id: Math.floor(Math.random() * 1e6),
            x: +(Math.random() * 40 - 20).toFixed(3),
            y: +(Math.random() * 3).toFixed(3),
            z: +(Math.random() * 40 - 20).toFixed(3),
            yaw: +(Math.random() * 6.283).toFixed(3)
        })
    );
// About 63 bytes an entry.
const SIZES: Record<Kind, number> = { live: 48, command: 8, rtconly: 4, big: 950, small: 1, ordered: 8 };

function follow(record: Record<string, unknown>, handle: RallarMessageHandle) {
    void handle.wait({ timeoutMs: 40_000 }).then(() => {}, () => {}).then(() => {
        const l = handle.lifecycle();
        record.state = l.state;
        record.ended = Date.now();
        record.failure = l.evidence.failure;
        record.attempts = l.evidence.attempts.length;
        record.fallback = l.evidence.carrierFallback !== undefined;
    });
}
function send(kind: Kind, n: number, server: readonly Kind[]) {
    const k = `${name}/${kind}/${n}`, t = Date.now(), record: Record<string, unknown> = { k, t, state: 'open' };
    sends.push(record);
    const strategy = kind === 'rtconly'
        ? 'rtc' as const
        : server.includes(kind)
        ? 'ws' as const
        : 'rtc-with-ws-fallback' as const;
    channels[kind].send(
        { k, t, x: numbers(SIZES[kind]) },
        kind === 'live'
            ? { strategy, resourceId: name }
            : kind === 'small'
            ? { strategy }
            : { strategy, ack: 'receiver', ...(kind === 'ordered' ? { orderingKey: 'bench-track' } : {}) }
    )
        .then((h) => follow(record, h), (e) => {
            record.state = 'threw';
            errors.push(String(e).slice(0, 200));
        });
}
Reflect.set(globalThis, '__bench', {
    async enter(input: { api: string; name: string; room: string; create: boolean; }) {
        ({ room, name } = input);
        rallar.configure({ apiBaseUrl: input.api });
        rallar.setDefaults({
            ...SCOPE,
            diagnosticsPorts: {
                outboundDiagnostics: (e) => {
                    if (e.kind === 'congestion') {
                        const k = `${e.carrier}:${e.cause}:${e.action}`;
                        counts[k] = (counts[k] ?? 0) + 1;
                    }
                    else if (e.kind === 'rtc-handoff-refusal') {
                        refusals.push([Date.now(), e.reason, e.messageCount]);
                    }
                }
            }
        });
        await rallar.auth.registerAndLogin({
            username: input.name,
            password: 'hold-bench-secret',
            displayName: input.name
        });
        await rallar.connect();
        if (input.create) {
            await rallar.rooms.create({ groupId: room, displayName: room, joinMode: 'open', maxMembers: 60 });
        }
        for (const kind of KINDS) {
            channels[kind] = rallar.messages.room<Payload>(
                {
                    topicId: 'room.bench',
                    typeId: `room.bench.${kind}.v1`,
                    access: 'members',
                    roomId: room,
                    ...(kind === 'live'
                        ? {
                            purpose: 'live',
                            publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } }
                        }
                        : { purpose: kind === 'small' ? 'notification' : 'command' })
                } as never
            );
            channels[kind].onRtc((p) => {
                arrivals.push([p.k, Date.now(), 'rtc']);
            });
            channels[kind].onWs((p) => {
                arrivals.push([p.k, Date.now(), 'ws']);
            });
        }
        if (!input.create) {
            await rallar.rooms.join(room);
        }
        return rallar.session()!.sessionId;
    },
    count: () => rallar.rooms.current()?.activeSessions.length ?? 0,
    links: () => rallar.advanced.middleware().middleware.webRtcConnectionService.readyPeerIdsForLane().length,
    layout: () =>
        readOverlayForGroup(readableAcceptedOverlayCache(), { ...SCOPE, groupId: room })?.nextHopsBySessionId ?? {},
    start(input: { publish: boolean; server: readonly Kind[]; extra: readonly Kind[]; }) {
        setInterval(() => {
            const m = rallar.advanced.middleware().middleware;
            samples.push([
                Date.now(),
                m.webRtcConnectionService.readyPeerIdsForLane().map((id) =>
                    m.webRtcConnectionService.readPeerChannel(id)?.readHealth().bufferedAmount ?? -1
                ),
                m.webSocketQueueBox.socket.ws?.bufferedAmount ?? -1,
                m.webSocketQueueBox.readHealth().isOpen ? 1 : 0
            ]);
        }, 500);
        if (!input.publish) {
            return;
        }
        const t0 = performance.now() + Math.random() * 200;
        const next = { live: 0, command: 0, rtconly: 0, big: 0, small: 0, ordered: 0 };
        const every = { live: 200, command: 1000, rtconly: 1000, big: 10_000, small: 1000 / 30, ordered: 1000 };
        const kinds: Kind[] = ['live', 'command', 'rtconly', ...input.extra];
        const loop = setInterval(() => {
            if (stopped) {
                clearInterval(loop);
                return;
            }
            const e = performance.now() - t0;
            for (const kind of kinds) {
                while (next[kind] * every[kind] <= e) {
                    // A page that was blocked does not send what it would have sent meanwhile.
                    if ((next[kind] + 1) * every[kind] > e) {
                        send(kind, next[kind], input.server);
                    }
                    next[kind]++;
                }
            }
        }, 20);
    },
    stall(ms: number) {
        const until = performance.now() + ms;
        while (performance.now() < until);
    },
    stop() {
        stopped = true;
    },
    read: () => ({
        trace,
        labels: dcs.map((s) => s.label),
        name,
        sends,
        arrivals,
        samples,
        errors: errors.slice(0, 20),
        errorCount: errors.length,
        counts,
        refusals,
        usage: JSON.parse(JSON.stringify(rallar.messages.readUsage()))
    })
});
