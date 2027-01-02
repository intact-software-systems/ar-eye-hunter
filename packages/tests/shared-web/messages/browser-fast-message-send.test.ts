import { describe, expect, it, vi } from 'vitest';

import type {
    RallarTypedMessageSendStrategy
} from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { BrowserTypedChannelPolicy } from '@shared-web/browser/messages/to-browser-message-send-defaults.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import type { WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';

import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';
import { createBrowserMessageSenderFixture } from './browser-message-sender-fixture.ts';

const COMMAND: BrowserTypedChannelPolicy = {
    purpose: 'command',
    access: 'members',
    durability: undefined,
    onStorageUnavailable: 'refuse',
    publication: undefined,
    order: undefined
};

const FAST_SEND = { topicId: 'app.jump', typeId: 'app.jump.v1', payload: { height: 2 }, reliability: 'fast' } as const;

const FAST_TOPIC: RallarServerWsTopicPolicy.Topic = {
    topicId: 'app.jump',
    participation: 'members',
    scope: 'room',
    fanout: 'live-only',
    allowsFast: true
};

describe('a fast send from the page', () => {
    it.each<RallarTypedMessageSendStrategy>(['ws', 'rtc-with-ws-fallback', 'ws-then-rtc'])(
        'goes once to the open socket under %s, enters no outbox and ends transport-accepted',
        async (strategy) => {
            const page = createPage();

            const handle = await page.sender.sendTyped({ ...FAST_SEND, strategy }, COMMAND);

            expect(page.sent).toHaveLength(1);
            expect(page.sent[0]).toMatchObject({
                id: { msgId: handle.msgId },
                delivery: { reliability: 'fast', ack: 'none' },
                targets: { groupRef: { groupId: 'room' } }
            });
            expect(page.outboxed).toEqual([]);
            expect(handle.lifecycle()).toMatchObject({
                state: 'transport-accepted',
                evidence: { admittedDurable: false, attempts: [{ carrier: 'ws', outcome: 'sent' }] }
            });
        }
    );

    it('goes to one session of the room', async () => {
        const page = createPage();

        const handle = await page.sender.sendTyped({ ...FAST_SEND, peerId: 'ben' }, COMMAND);

        expect(page.sent[0]?.targets).toMatchObject({ mode: 'unicast', toPeerId: 'ben', groupRef: { groupId: 'room' } });
        expect(handle.lifecycle().state).toBe('transport-accepted');
    });

    it('fails with no route when the socket is closed, and is not tried again', async () => {
        const page = createPage({ sendLive: () => 'socket-closed' });

        const handle = await page.sender.sendTyped(FAST_SEND, COMMAND);

        expect(handle.lifecycle()).toMatchObject({
            state: 'failed',
            evidence: { failure: { kind: 'unroutable', reason: 'no-route' } }
        });
        expect(page.outboxed).toEqual([]);
    });

    it('is refused congested while the socket holds too much, so nothing waits behind a slow connection', async () => {
        const page = createPage({ sendLive: () => 'congested' });

        const handle = await page.sender.sendTyped(FAST_SEND, COMMAND);

        expect(handle.lifecycle()).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'congested' } }
        });
        expect(page.sent).toEqual([]);
    });

    it.each<[string, object, RegExp]>([
        ['asks for a receipt', { ack: 'receiver' }, /ack 'receiver'/],
        ['asks for an order', { strategy: 'ws', orderingKey: 'track', seq: 1 }, /ordering/],
        ['asks for storage', { qos: { durability: { algo: 'local-outbox' } } }, /durability 'local-outbox'/],
        ['claims a resource', { ownership: 'exclusive', resourceId: 'door' }, /ownership 'exclusive'/],
        ['names the world', { scope: 'world' }, /names no room/],
        ['names the server', { peerId: 'server' }, /addressed to the server/],
        ['takes RTC alone', { strategy: 'rtc' }, /over WS/]
    ])('is refused unsupported when it %s', async (_name, options, detail) => {
        const page = createPage();

        const handle = await page.sender.sendTyped({ ...FAST_SEND, ...options }, COMMAND);

        expect(handle.lifecycle()).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
        });
        expect(handle.lifecycle().evidence.reason).toMatch(detail);
        expect(page.sent).toEqual([]);
        expect(page.outboxed).toEqual([]);
    });

    it.each<[string, RallarServerWsTopicPolicy.Topic[]]>([
        ['does not name', []],
        ['names without the permission', [{ ...FAST_TOPIC, allowsFast: undefined }]]
    ])('is refused on a topic the server %s, and never falls back to a stored delivery', async (_name, topics) => {
        const page = createPage({}, { topics });

        const handle = await page.sender.sendTyped(FAST_SEND, COMMAND);

        expect(handle.lifecycle()).toMatchObject({
            state: 'rejected',
            evidence: { failure: { kind: 'refused', reason: 'unsupported' } }
        });
        expect(handle.lifecycle().evidence.reason).toContain('does not allow a fast message on app.jump');
        expect(page.sent).toEqual([]);
        expect(page.outboxed).toEqual([]);
    });

    it('goes out on a topic the app made up and named for it, unless the server stores what it does not declare', async () => {
        const live = createPage({}, {});
        const storing = createPage({}, { defaultFanout: 'outbox' });
        const made = { ...FAST_SEND, topicId: 'room.fast.jump' };

        const sent = await live.sender.sendTyped(made, COMMAND);
        const refused = await storing.sender.sendTyped(made, COMMAND);

        expect([sent.lifecycle().state, refused.lifecycle().state]).toEqual(['transport-accepted', 'rejected']);
        expect(live.sent.map(({ id }) => id.msgId)).toEqual([sent.msgId]);
        expect([live.outboxed, storing.sent, storing.outboxed]).toEqual([[], [], []]);
    });

    it('leaves a send that does not ask for it in the outbox, also on a topic that allows it', async () => {
        const page = createPage();

        await page.sender.sendTyped({ ...FAST_SEND, reliability: 'best-effort', strategy: 'ws' }, COMMAND);

        expect(page.sent).toEqual([]);
        await vi.waitFor(() => expect(page.outboxed.map(({ delivery }) => delivery?.reliability)).toEqual(['best-effort']));
    });
});

function createPage(
    socket: Partial<Pick<WsQueueBoxClientService, 'sendLive'>> = {},
    wsTopicPolicy: Partial<RallarServerWsTopicPolicy> = { topics: [FAST_TOPIC] }
) {
    const sent: ALMessage[] = [];
    const outboxed: ALMessage[] = [];
    const middleware = createDefaultApiMiddlewareTestDouble({
        middleware: {
            webSocketQueueBox: {
                sendLive: (message) => {
                    sent.push(message);
                    return 'sent';
                },
                enqueueOutboxIfAbsent: async (message) => {
                    outboxed.push(message);
                    return { verdict: { kind: 'admitted', durable: true, queuedAttempts: 1 }, message, entries: [], trackedReceiptAlgo: 'none' };
                },
                ...socket
            },
            wsTopicPolicy
        }
    });
    return {
        ...createBrowserMessageSenderFixture(undefined, undefined, middleware),
        sent,
        outboxed
    };
}
