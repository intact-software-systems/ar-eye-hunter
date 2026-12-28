import './temporal.ts';
import {
    createBrowserALVolatileInboundRuntimeStores,
    createBrowserALVolatileOutboundStores
} from '@shared-web/browser/al-runtime/browser-al-runtime-stores.ts';
import {
    AL_VOLATILE_SESSION_LIMITS,
    ALVolatileSessionBudget
} from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import { toALVolatileSessionQosProvider } from '@shared/alm/volatile-budget/to-al-volatile-session-qos-provider.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { createOriginOverlay, createOriginSnapshot } from '@tests/shared/multicast/rtc-origin-overlay-fixture.ts';
import { signPublication } from '@tests/shared/multicast/rtc-publication-proof-fixtures.ts';
import { createRtcRelayOverlayFixture } from '@tests/shared/multicast/rtc-relay-overlay-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '@tests/shared/signature/publication-crypto-fixtures.ts';
export interface Cfg {
    room: string;
    page: string;
    K: number;
    S: number;
    stores: 'fixture' | 'browser';
    sinks?: 'none';
    spreadMs?: number;
    layout: Record<string, number[]>;
    rec: string;
    cpu?: () => number;
    onStart?: () => Promise<void>;
    onStop?: () => Promise<void>;
    answerRepeats?: boolean;
    skipSize?: boolean;
}
export async function replay(cfg: Cfg): Promise<string> {
    const { room, page, K, S, layout } = cfg;
    const HOP_MS = 20;
    const G = globalThis as any;
    G.skipSize = cfg.skipSize;
    const recorded = cfg.rec.trim().split('\n').map((l) =>
        JSON.parse(l.replaceAll('\\"a\\"', `\\"n${JSON.parse(l).publisher}\\"`))
    ) as { publisher: number; got: [string, any][]; sent: [string, string[]][]; }[];
    const realNow = Date.now.bind(Date);
    const base = Date.parse('2026-01-01T00:00:00Z') - realNow();
    Date.now = () => realNow() + base;
    const tree = Object.fromEntries(Object.entries(layout).map(([id, hops]) => [`n${id}`, hops.map((h) => `n${h}`)]));
    const ids = Object.keys(tree);
    const snapshot = createOriginSnapshot(ids, 4);
    let extra = {};
    G.__probe = { sinks: cfg.sinks };
    if (cfg.stores === 'browser') {
        const budget = new ALVolatileSessionBudget(AL_VOLATILE_SESSION_LIMITS);
        const clocks = { nowMs: () => Date.now(), workNowMs: () => Date.now() };
        G.__probe.outVol = createBrowserALVolatileOutboundStores(page, budget, clocks).rtcOverlay;
        G.__probe.engine = new InboxOutboxEngine();
        extra = {
            inboundVolatileStores: createBrowserALVolatileInboundRuntimeStores(page, budget, {
                ...clocks,
                storage: () => {}
            }),
            qosProvider: toALVolatileSessionQosProvider({}, budget, clocks.nowMs)
        };
    }
    const v: any = createRtcRelayOverlayFixture(
        {
            selfPeerId: page,
            snapshot,
            neighbourPeerIds: tree[page]!,
            initialOverlay: createOriginOverlay(tree[page]!, tree),
            overlayIds: ['room', toScopedOverlayId(snapshot.group)],
            ...extra
        } as any
    );
    await v.ready;
    const channels = Object.fromEntries(
        tree[page]!.map((id) => [id, v.dependencies.connection.nativePeer(id).channels[0]])
    );
    const picked = Array.from({ length: K }, (_, i) => recorded[Math.floor(i * recorded.length / K)]!);
    let start = performance.now(),
        expected = 0,
        sent = 0,
        extraSent = 0,
        copiesSent = 0,
        framesIn = 0,
        copiesIn = 0,
        resent = 0;
    const waiting = new Map<string, () => void>();
    const seenCopy = new Set<string>();
    const lags: number[] = [];
    const loop: number[] = [];
    const inject = (from: string, m: any) => {
        framesIn += 1;
        if (!m.payload.typeId.includes('ack')) {
            copiesIn += 1;
        }
        void channels[from]!.receive(JSON.stringify(m)).catch((e: unknown) => console.log('INJECT', String(e)));
    };
    const due = new Map<string, { due: number; left: number; }>();
    let sentDuring = 0, ackFramesSent = 0, ackFramesDuring = 0;
    for (const [id, channel] of Object.entries(channels) as [string, any][]) {
        channel.send = (data: string) => {
            const m = JSON.parse(data);
            if (!m.payload.typeId.includes('ack')) {
                copiesSent += 1;
                const key = `${id}|${m.id.msgId}`;
                if (seenCopy.has(key)) {
                    resent += 1;
                }
                seenCopy.add(key);
                const run = waiting.get(key);
                if (run) {
                    if (!cfg.answerRepeats) {
                        waiting.delete(key);
                    }
                    setTimeout(run, HOP_MS);
                }
                return;
            }
            const { ackedMsgId, confirmations } = JSON.parse(m.payload.resource);
            const count = confirmations?.length ?? 1;
            sent += count;
            ackFramesSent += 1;
            const d = due.get(ackedMsgId);
            if (d) {
                d.left -= count;
                if (d.left <= 0) {
                    lags.push(performance.now() - d.due);
                    due.delete(ackedMsgId);
                }
            }
            else {
                extraSent += 1;
            }
        };
    }
    const total = K * 3 * S;
    const t0 = Date.now() + 200 + total * 1.5;
    const prepared: { id: string; copies: [string, any][]; acks: [string, any[]][]; acksSent: number; }[] = [];
    for (let n = 0; n < total; n += 1) {
        const r = picked[n % K]!;
        const now = Math.round(t0 + n / (K * 3) * 1000);
        const copies = r.got.filter(([, m]) => !m.payload.typeId.includes('ack'));
        const original = copies[0]![1].id.msgId;
        const id = `${original}-${n}`;
        const remake = (m: any) => {
            const c = JSON.parse(JSON.stringify(m).replaceAll(original, id));
            if (c.id.msgId === m.id.msgId) {
                c.id.msgId = `${m.id.msgId}-${n}`;
            }
            c.id.ts = now;
            if (c.audit) {
                c.audit.createdTs = now;
            }
            if (c.constraints?.expiresAtMs) {
                c.constraints.expiresAtMs = now + 30_000;
            }
            if (c.qos?.expiry?.opts?.expiresAtMs) {
                c.qos.expiry.opts.expiresAtMs = now + 30_000;
            }
            return c;
        };
        const made = copies.map(([from, m]) => [from, remake(m)] as [string, any]);
        const { proof: _o, ...unsigned } = made[0]![1];
        const { proof } = await signPublication(ROOM_PUBLICATION_CRYPTO, unsigned) as any;
        const byPeer = new Map<string, any[]>();
        for (const [from, m] of r.got) {
            if (m.payload.typeId.includes('ack')) {
                byPeer.set(from, [...byPeer.get(from) ?? [], remake(m)]);
            }
        }
        prepared.push({
            id,
            copies: made.map(([from, m]) => [from, { ...m, proof }]),
            acks: [...byPeer],
            acksSent: r.sent.reduce((x, [, k]) => x + k.filter((q) => q === 'ack').length, 0)
        });
    }
    while (Date.now() < t0) {
        await new Promise((r) => setTimeout(r, 5));
    }
    await cfg.onStart?.();
    start = performance.now();
    const play = (p: typeof prepared[number]) => {
        expected += p.acksSent;
        due.set(p.id, { due: performance.now(), left: p.acksSent });
        for (const [from, list] of p.acks) {
            waiting.set(
                `${from}|${p.id}`,
                () =>
                    list.forEach((m, i) =>
                        cfg.spreadMs && i ? setTimeout(() => inject(from, m), i * cfg.spreadMs!) : inject(from, m)
                    )
            );
        }
        for (const [from, m] of p.copies) {
            inject(from, m);
        }
    };
    let tick = performance.now();
    let late = 0;
    const beat = setInterval(() => {
        const t = performance.now();
        loop.push(t - tick - 20);
        late += Math.max(0, t - tick - 20);
        tick = t;
    }, 20);
    const cpu0 = cfg.cpu?.() ?? 0;
    const elu0 = (performance as any).eventLoopUtilization?.();
    let played = 0;
    while (played < total) {
        const t = (performance.now() - start) / 1000;
        const should = Math.min(total, Math.floor(t * K * 3));
        while (played < should) {
            play(prepared[played]!);
            played += 1;
            if (performance.now() - start > t * 1000 + 5) {
                break;
            }
        }
        await new Promise((r) => setTimeout(r, 2));
    }
    const took = performance.now() - start;
    const cpu = ((cfg.cpu?.() ?? 0) - cpu0) / took;
    const elu = elu0 ? (performance as any).eventLoopUtilization(elu0).utilization : -1;
    const open = due.size;
    sentDuring = sent;
    ackFramesDuring = ackFramesSent;
    const fin = framesIn, cs = copiesSent, ci = copiesIn;
    await cfg.onStop?.();
    await new Promise((r) => setTimeout(r, 8_000));
    clearInterval(beat);
    const q = (xs: number[], p: number) => {
        const s = [...xs].sort((a, b) => a - b);
        return Math.round(s[Math.floor(p * (s.length - 1))] ?? -1);
    };
    const s = took / 1000;
    const kinds = Object.entries([...v.diagnostics, ...v.outboundDiagnostics].reduce((c: any, e: any) => {
        const k = `${e.kind}/${e.reason ?? e.outcome ?? ''}`;
        c[k] = (c[k] ?? 0) + 1;
        return c;
    }, {})).map((x) => x.join('=')).join(' ');
    return `${room} ${page} K${K} ${S}s stores=${cfg.stores} sinks=${cfg.sinks ?? 'arrays'} spread=${
        cfg.spreadMs ?? 0
    }${cfg.skipSize ? ' SKIPSIZE' : ''}: took ${s.toFixed(1)}s ackDue ${Math.round(expected / S)}/s ackSentDuring ${
        Math.round(sentDuring / s)
    }/s ackFramesOut ${Math.round(ackFramesDuring / s)}/s copiesIn ${Math.round(ci / s)}/s framesIn ${
        Math.round(fin / s)
    }/s copiesOut ${Math.round(cs / s)}/s all frames ${Math.round((fin + cs + ackFramesDuring) / s)}/s | in time ${
        (100 * sent / expected).toFixed(1)
    }% done ${lags.length}/${total} half ${q(lags, .5)} 95% ${
        q(lags, .95)
    } ms | openEnd ${open} resent ${resent} | cpu ${(cpu * 100).toFixed(0)}% loop ${(elu * 100).toFixed(0)}% late95 ${
        q(loop, .95)
    } max ${q(loop, 1)} | delivered ${v.delivered.length} ${kinds}`;
}
