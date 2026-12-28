import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { readALNoneKeptReport } from '@shared/al-contracts/none-kept/read-al-none-kept-report.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { ALNoneKeptReporter } from '@shared/alm/inbound/none-kept/al-none-kept-reporter.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const EXPIRED: ALInboundMessageRuntime.Admission = { kind: 'not-admitted', reason: 'expired' };

interface PendingRun {
    readonly atMs: number;
    readonly run: () => void | Promise<void>;
}

describe('a page\'s reports of the live values it keeps none of', () => {
    it('name the channel and each origin with how late its newest refused value came, under an id of their own', () => {
        const page = createPage();
        page.socket.isOpen = false;
        page.refuse(['a', 'b'], 0, 3_900);
        page.socket.isOpen = true;
        page.refuse(['a', 'b'], 4_000, 4_000);

        expect(page.sent).toHaveLength(1);
        const [report] = page.sent;
        expect(report?.id).toEqual({ v: 4, msgId: 'control-1', ts: 4_000, senderId: 'self', traceId: 'control-1' });
        expect(readALNoneKeptReport(report!)).toEqual({
            msgId: 'control-1',
            fromPeerId: 'self',
            toPeerId: 'a',
            logicalRecipientPeerId: 'self',
            originPeerId: 'a',
            reason: 'none-kept',
            observedAtEpochMs: 4_000,
            refusedChannel: { groupRef: ROOM, topicId: 'room.live', typeId: 'pose', origins: [{ peerId: 'a', lateByMs: 110 }, { peerId: 'b', lateByMs: 110 }] },
            proof: null
        });
    });

    it('leave out this page itself, whose own values come back late, and tell the others', () => {
        const page = createPage();
        page.refuse(['a', 'self', 'b'], 0, 4_000);

        expect(page.sent.map((report) => readALNoneKeptReport(report)?.refusedChannel.origins.map(({ peerId }) => peerId))).toEqual([['a'], ['b']]);
    });

    it('leave out a sender whose id no report can name, and tell the others', () => {
        const page = createPage();
        page.refuse(['a', 'x'.repeat(129), 'b'], 0, 4_000);

        expect(page.sent.map((report) => readALNoneKeptReport(report)?.refusedChannel.origins.map(({ peerId }) => peerId))).toEqual([['a'], ['b']]);
    });

    it('say a minute of a value that came later than that', () => {
        const page = createPage();
        for (let nowMs = 0; nowMs <= 3_000; nowMs += 1_000) {
            page.clock.nowMs = nowMs;
            page.reporter.recordAdmission({ ...toValue('a', nowMs), constraints: { expiresAtMs: nowMs - 90_000 } }, EXPIRED);
        }

        expect(page.sent.map((report) => readALNoneKeptReport(report)?.refusedChannel.origins[0].lateByMs)).toEqual([60_000]);
    });

    it('wait their turn on one timer, and none is armed while nothing waits', () => {
        const page = createPage();
        page.refuse(['a'], 0, 2_900);
        expect(page.pending).toHaveLength(0);
        page.refuse(['a', 'b', 'c'], 3_000, 3_000);
        page.refuse(['b', 'c'], 3_100, 5_900);
        page.refuse(['b'], 6_000, 6_000);
        expect(page.pending).toHaveLength(0);
        page.refuse(['c'], 6_000, 6_000);
        expect(page.pending).toHaveLength(1);

        page.runDue(7_000);
        expect(page.pending).toHaveLength(0);
        expect(page.sent.map((report) => [report.id.ts, readALNoneKeptReport(report)?.refusedChannel.origins.map(({ peerId }) => peerId)]))
            .toEqual([[3_000, ['a']], [6_000, ['b']], [7_000, ['c']]]);
    });

    it('count a copy over either carrier as the same stream, and a kept one ends it', () => {
        const page = createPage();
        page.refuse(['a'], 0, 2_900);
        page.reporter.recordAdmission(toValue('a', 2_950), { kind: 'admitted' });
        page.refuse(['a'], 3_000, 5_900);

        expect(page.sent).toEqual([]);
    });

    it.each<[string, (value: ALMessage) => ALMessage]>([
        ['asked for a receipt', (value) => ({ ...value, delivery: { reliability: 'best-effort', ack: 'receiver' } })],
        ['are no live publication', (value) => ({ ...value, delivery: { reliability: 'at-least-once', ack: 'none' } })],
        ['ran out of hops before their deadline', (value) => ({ ...value, constraints: { expiresAtMs: 60_000, ttlHops: 0 } })],
        ['have a type that no report can name', (value) => ({ ...value, payload: { ...value.payload, typeId: 'x'.repeat(129) } })],
        ['name no room', (value) => ({ ...value, targets: { mode: 'broadcast', scope: 'world' } })],
        ['were only relayed here', (value) => ({
            ...value,
            targets: { mode: 'multicast', groupRef: ROOM, recipientPeerIds: ['other'], snapshotVersion: 1 }
        })]
    ])('say nothing of values that %s', (_, change) => {
        const page = createPage();
        for (let nowMs = 0; nowMs <= 6_000; nowMs += 100) {
            page.clock.nowMs = nowMs;
            page.reporter.recordAdmission(change(toValue('a', nowMs)), EXPIRED);
        }

        expect(page.sent).toEqual([]);
    });

    it.each<[string, ALInboundMessageRuntime.Admission]>([
        ['duplicate', { kind: 'duplicate', cause: 'own-echo' }],
        ['superseded', { kind: 'not-admitted', reason: 'superseded', dropReasonCode: 'superseded' }]
    ])('do not take a %s copy for a refused or a kept one', (_, admission) => {
        const page = createPage();
        page.refuse(['a'], 0, 2_900);
        page.reporter.recordAdmission(toValue('a', 2_950), admission);
        expect(page.sent).toEqual([]);

        page.refuse(['a'], 3_000, 3_000);
        expect(page.sent).toHaveLength(1);
    });

    it('are tried again a second later while they cannot be handed over, and 30 s later once they were', () => {
        const page = createPage();
        page.socket.isOpen = false;
        page.refuse(['a'], 0, 5_900);
        expect(page.tried).toEqual([3_000, 4_000, 5_000]);
        expect(page.sent).toEqual([]);

        page.socket.isOpen = true;
        page.refuse(['a'], 6_000, 40_000);
        expect(page.tried.slice(3)).toEqual([6_000, 36_000]);
        expect(page.sent).toHaveLength(2);
    });

    it('arm no timer for a report that cannot be handed over once its copies stopped', () => {
        const page = createPage();
        page.socket.isOpen = false;
        page.refuse(['a'], 0, 3_500);
        page.runDue(60_000);

        expect(page.pending).toHaveLength(0);
        expect(page.tried.length).toBeLessThanOrEqual(5);
    });

    it('end with the page\'s connection', () => {
        const page = createPage();
        page.refuse(['a', 'b'], 0, 3_000);
        page.reporter.dispose();
        page.refuse(['a', 'b'], 3_100, 6_000);

        expect(page.pending).toHaveLength(0);
        expect(page.sent).toHaveLength(1);
    });
});

function createPage() {
    const clock = { nowMs: 0 };
    const pending: PendingRun[] = [];
    const sent: ALMessage[] = [];
    const tried: number[] = [];
    const socket = { isOpen: true };
    const reporter = new ALNoneKeptReporter({
        selfPeerId: 'self',
        timers: {
            nowMs: () => clock.nowMs,
            schedule: (run, delayMs) => {
                const entry = { atMs: clock.nowMs + delayMs, run };
                pending.push(entry);
                return () => {
                    pending.splice(pending.indexOf(entry), 1);
                };
            }
        },
        newControlId: () => `control-${sent.length + 1}`,
        random: () => 0,
        send: (report) => {
            tried.push(clock.nowMs);
            if (socket.isOpen) {
                sent.push(report);
            }
            return socket.isOpen;
        }
    });
    const runDue = (nowMs: number): void => {
        for (const due of pending.filter(({ atMs }) => atMs <= nowMs)) {
            pending.splice(pending.indexOf(due), 1);
            clock.nowMs = due.atMs;
            void due.run();
        }
        clock.nowMs = nowMs;
    };
    const refuse = (origins: readonly string[], fromMs: number, toMs: number): void => {
        for (let nowMs = fromMs; nowMs <= toMs; nowMs += 100) {
            runDue(nowMs);
            origins.forEach((origin) => reporter.recordAdmission(toValue(origin, nowMs), EXPIRED));
        }
    };
    return { clock, pending, sent, tried, socket, reporter, runDue, refuse };
}

/** A value that came 110 ms after its deadline. */
function toValue(origin: string, cameAtMs: number): ALMessage {
    return {
        id: { v: 4, msgId: `${origin}-${cameAtMs}`, ts: cameAtMs, senderId: origin, traceId: `trace-${origin}-${cameAtMs}` },
        route: { topicId: 'room.live', resourceId: 'avatar', contextId: ROOM.groupId },
        targets: { mode: 'multicast', groupRef: ROOM },
        constraints: { expiresAtMs: cameAtMs - 110 },
        delivery: { reliability: 'best-effort', ack: 'none' },
        qos: { durability: { algo: 'volatile' }, supersedence: { algo: 'latest-wins', opts: { supersedenceKey: origin } } },
        payload: { typeId: 'pose', contentType: 'application/json', resource: '{}' }
    };
}
