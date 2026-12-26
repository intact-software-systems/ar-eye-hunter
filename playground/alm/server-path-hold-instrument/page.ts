import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { readableAcceptedOverlayCache } from '@shared/repository/overlays-repository.ts';
import { readOverlayForGroup } from '@shared/services/webrtc-group-overlay-reading.ts';

const SCOPE = { applicationId: 'hold-bench', workspaceId: 'default' };
type Kind = 'live' | 'command' | 'rtconly';
interface Payload { k: string; t: number; x: unknown }
const sends: Record<string, unknown>[] = [], arrivals: [string, number, 'ws' | 'rtc'][] = [], samples: unknown[] = [], errors: string[] = [];
let room = '', name = '';
let stopped = false;
const channels = {} as Record<Kind, ReturnType<typeof rallar.messages.room<Payload>>>;

const numbers = (count: number) => Array.from({ length: count }, () => ({ id: Math.floor(Math.random() * 1e6),
    x: +(Math.random() * 40 - 20).toFixed(3), y: +(Math.random() * 3).toFixed(3), z: +(Math.random() * 40 - 20).toFixed(3), yaw: +(Math.random() * 6.283).toFixed(3) }));
// About 63 bytes an entry.
const SIZES: Record<Kind, number> = { live: 48, command: 8, rtconly: 4 };

function follow(record: Record<string, unknown>, handle: RallarMessageHandle) {
    void handle.wait({ timeoutMs: 40_000 }).then(() => {}, () => {}).then(() => {
        const l = handle.lifecycle(); record.state = l.state; record.ended = Date.now();
        record.failure = l.evidence.failure; record.attempts = l.evidence.attempts.length;
        record.fallback = l.evidence.carrierFallback !== undefined;
    });
}
function send(kind: Kind, n: number, server: boolean) {
    const k = `${name}/${kind}/${n}`, t = Date.now(), record: Record<string, unknown> = { k, t, state: 'open' };
    sends.push(record);
    const strategy = kind === 'rtconly' ? 'rtc' as const : server ? 'ws' as const : 'rtc-with-ws-fallback' as const;
    channels[kind].send({ k, t, x: numbers(SIZES[kind]) }, kind === 'live' ? { strategy, resourceId: name } : { strategy, ack: 'receiver' })
        .then((h) => follow(record, h), (e) => { record.state = 'threw'; errors.push(String(e).slice(0, 200)); });
}
Reflect.set(globalThis, '__bench', {
    async enter(input: { api: string; name: string; room: string; create: boolean }) {
        ({ room, name } = input);
        rallar.configure({ apiBaseUrl: input.api });
        rallar.setDefaults(SCOPE);
        await rallar.auth.registerAndLogin({ username: input.name, password: 'hold-bench-secret', displayName: input.name });
        await rallar.connect();
        if (input.create) await rallar.rooms.create({ groupId: room, displayName: room, joinMode: 'open', maxMembers: 60 });
        for (const kind of ['live', 'command', 'rtconly'] as const) {
            channels[kind] = rallar.messages.room<Payload>({ topicId: 'room.bench', typeId: `room.bench.${kind}.v1`, access: 'members', roomId: room,
                ...(kind === 'live' ? { purpose: 'live', publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } } } : { purpose: 'command' }) } as never);
            channels[kind].onRtc((p) => { arrivals.push([p.k, Date.now(), 'rtc']); });
            channels[kind].onWs((p) => { arrivals.push([p.k, Date.now(), 'ws']); });
        }
        if (!input.create) await rallar.rooms.join(room);
        return rallar.session()!.sessionId;
    },
    count: () => rallar.rooms.current()?.activeSessions.length ?? 0,
    links: () => rallar.advanced.middleware().middleware.webRtcConnectionService.readyPeerIdsForLane().length,
    layout: () => readOverlayForGroup(readableAcceptedOverlayCache(), { ...SCOPE, groupId: room })?.nextHopsBySessionId ?? {},
    start(input: { publish: boolean; server: boolean }) {
        setInterval(() => {
            const m = rallar.advanced.middleware().middleware;
            samples.push([Date.now(), m.webRtcConnectionService.readyPeerIdsForLane().map((id) => m.webRtcConnectionService.readPeerChannel(id)?.readHealth().bufferedAmount ?? -1),
                m.webSocketQueueBox.socket.ws?.bufferedAmount ?? -1, m.webSocketQueueBox.readHealth().isOpen ? 1 : 0]);
        }, 500);
        if (!input.publish) return;
        const t0 = performance.now() + Math.random() * 200; const next = { live: 0, command: 0, rtconly: 0 };
        const every = { live: 200, command: 1000, rtconly: 1000 };
        const loop = setInterval(() => {
            if (stopped) { clearInterval(loop); return; }
            const e = performance.now() - t0;
            for (const kind of ['live', 'command', 'rtconly'] as const) while (next[kind] * every[kind] <= e) {
                // A page that was blocked does not send what it would have sent meanwhile.
                if ((next[kind] + 1) * every[kind] > e) send(kind, next[kind], input.server); next[kind]++;
            }
        }, 20);
    },
    stall(ms: number) { const until = performance.now() + ms; while (performance.now() < until); },
    stop() { stopped = true; },
    read: () => ({ name, sends, arrivals, samples, errors: errors.slice(0, 20), errorCount: errors.length })
});
