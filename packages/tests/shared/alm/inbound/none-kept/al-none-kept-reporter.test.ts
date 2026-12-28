import { describe, expect, it } from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { readALNoneKeptReport } from '@shared/al-contracts/none-kept/read-al-none-kept-report.ts';
import type { ALInboundMessageRuntime } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { ALNoneKeptReporter } from '@shared/alm/inbound/none-kept/al-none-kept-reporter.ts';

const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const EXPIRED: ALInboundMessageRuntime.Admission = { kind: 'not-admitted', reason: 'expired' };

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

        expect(page.sent.map(readNames)).toEqual([['a'], ['b']]);
    });

    it('leave out a sender whose id no report can name, and tell the others', () => {
        const page = createPage();
        page.refuse(['a', 'x'.repeat(129), 'b'], 0, 4_000);

        expect(page.sent.map(readNames)).toEqual([['a'], ['b']]);
    });

    it('say how late a value came, however late', () => {
        const page = createPage();
        for (let nowMs = 0; nowMs <= 3_000; nowMs += 1_000) {
            page.clock.nowMs = nowMs;
            page.reporter.recordAdmission({ ...toValue('a', nowMs), constraints: { expiresAtMs: nowMs - 90_000 } }, EXPIRED);
        }

        expect(page.sent.map((report) => readALNoneKeptReport(report)?.refusedChannel.origins[0].lateByMs)).toEqual([90_000]);
    });

    it('that wait their turn go with the next refused copy that is due after it, and not with any other', () => {
        const page = createPage();
        page.refuse(['a', 'b'], 0, 3_000);
        page.refuse(['a'], 3_100, 4_500);
        page.reporter.recordAdmission(toValue('c', 4_550), EXPIRED);
        expect(page.sent.map(readNames)).toEqual([['a']]);

        page.refuse(['b'], 4_600, 4_600);
        expect(page.sent.map(readNames)).toEqual([['a'], ['b']]);
        expect(page.sent.at(-1)?.id.ts).toBe(4_600);
    });

    it.each(['admitted', 'pending-admission'] as const)('begin anew after a value was kept, answered %s', (kind) => {
        const page = createPage();
        page.refuse(['a'], 0, 2_900);
        page.reporter.recordAdmission(toValue('a', 2_950), { kind });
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
        ['superseded', { kind: 'not-admitted', reason: 'superseded', dropReasonCode: 'superseded' }],
        ['unauthorized', { kind: 'not-admitted', reason: 'unauthorized', dropReasonCode: 'unauthorized' }],
        ['unstorable', { kind: 'not-admitted', reason: 'storage-unavailable' }]
    ])('do not take a %s copy for a refused or a kept one', (_, admission) => {
        const page = createPage();
        page.refuse(['a'], 0, 2_900);
        // Were it a refused one, it would complete the 3 s.
        page.clock.nowMs = 3_000;
        page.reporter.recordAdmission(toValue('a', 3_000), admission);
        expect(page.sent).toEqual([]);

        page.refuse(['a'], 3_100, 3_100);
        expect(page.sent).toHaveLength(1);
    });

    it('that no message can carry, for the length of the ids, do not keep another channel waiting', () => {
        const page = createPage();
        // Each id is within its limit, and 256 of them are more bytes than a payload may have.
        const wideOrigins = Array.from({ length: 256 }, (_, index) => String(index).padStart(3, '0').padEnd(128, '\u6f22'));
        for (let nowMs = 0; nowMs <= 6_000; nowMs += 100) {
            page.clock.nowMs = nowMs;
            wideOrigins.forEach((origin) => page.reporter.recordAdmission(toValue(origin, nowMs), EXPIRED));
            page.reporter.recordAdmission({ ...toValue('a', nowMs), route: { ...toValue('a', nowMs).route, topicId: 'room.other' } }, EXPIRED);
        }

        // One wide id fits, its 255 fellows do not, and the other channel has the turn after them.
        expect(page.sent.map((report) => [report.id.ts, readNames(report)])).toEqual([[3_000, [wideOrigins[0]]], [5_000, ['a']]]);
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
});

function readNames(report: ALMessage): readonly string[] | undefined {
    return readALNoneKeptReport(report)?.refusedChannel.origins.map(({ peerId }) => peerId);
}

function createPage() {
    const clock = { nowMs: 0 };
    const sent: ALMessage[] = [];
    const tried: number[] = [];
    const socket = { isOpen: true };
    const reporter = new ALNoneKeptReporter({
        selfPeerId: 'self',
        clock: { nowMs: () => clock.nowMs },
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
    const refuse = (origins: readonly string[], fromMs: number, toMs: number): void => {
        for (let nowMs = fromMs; nowMs <= toMs; nowMs += 100) {
            clock.nowMs = nowMs;
            origins.forEach((origin) => reporter.recordAdmission(toValue(origin, nowMs), EXPIRED));
        }
    };
    return { clock, sent, tried, socket, reporter, refuse };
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
