import { expect, it } from 'vitest';

import { computeWireFigures, type WireDirectionFigures } from '@shared-test/wire-meter/compute-wire-figures.ts';
import type { WireExchange, WireFrame, WireMember } from '@shared-test/wire-meter/wire-window.ts';
import { newALRoute, newALUntargetedMessage } from '@shared/al-contracts/al-contract.ts';

import { toALSlimWireText } from '../../shared/al-contracts/wire-form/to-al-slim-wire-text.ts';

const NOTE = toFrameText('room.note', 'note', JSON.stringify(JSON.stringify({ text: 'å' })));

function toFrameText(topicId: string, typeId: string, resource: string): string {
    return JSON.stringify({ route: { topicId }, payload: { typeId, resource } });
}

function toFrame(text: string, direction: WireFrame['direction'] = 'received'): WireFrame {
    return { atMs: 1, direction, text };
}

const ROOM = '/api/state/apps/a/workspaces/w/groups/g';
const ROOM_RENEWAL_PATH = `${ROOM}/sessions/s/heartbeat/requests/r`;
const CLIENT_RENEWAL_PATH = '/api/state/apps/a/workspaces/w/clients/c/instances/i/sessions/s/heartbeat/requests/r';

function toExchange(path: string, exchange: Partial<WireExchange> = {}): WireExchange {
    return {
        atMs: 1,
        path,
        kind: 'request',
        protocol: 'h2',
        contentEncoding: undefined,
        receivedBytes: 100,
        sentBytes: 10,
        plainReceivedBytes: 1_000,
        listedSessionCount: undefined,
        ...exchange
    };
}

async function computeMember(member: Partial<WireMember>) {
    const figures = await computeWireFigures({
        workload: 'room',
        compression: 'off',
        run: 1,
        windowMs: 1_000,
        serverBytesByTopicId: {},
        serverCompressesFromCharacters: 0,
        pacingTopicId: null,
        members: [{
            role: 'host',
            earlierFrames: [],
            frames: [],
            exchanges: [],
            connectionBytes: { received: 0, sent: 0 },
            httpConnectionBytes: null,
            ...member
        }]
    });
    return figures.members[0];
}

async function computeReceived(texts: readonly string[]): Promise<WireDirectionFigures> {
    return (await computeMember({ frames: texts.map((text) => toFrame(text)) })).directions.received;
}

it('counts UTF-8 bytes by topic and type, and a frame that is no AL message without a topic', async () => {
    const clockReply = 'rallar.clock.reply.v1 nonce {}';

    const { messages, captured } = await computeReceived([clockReply, NOTE, NOTE]);

    expect(messages.map(({ deflatedByteLength: _deflated, ...message }) => message)).toEqual([
        { topicId: 'room.note', typeId: 'note', count: 2, byteLength: 2 * Buffer.byteLength(NOTE) },
        { topicId: null, typeId: 'rallar.clock.reply.v1', count: 1, byteLength: clockReply.length }
    ]);
    expect(captured.plain).toBe(2 * Buffer.byteLength(NOTE) + clockReply.length);
    expect(messages.reduce((total, message) => total + message.deflatedByteLength, 0)).toBe(captured.deflated);
});

it('keeps the two directions apart and adds the frame headers each one needs', async () => {
    const texts = ['a'.repeat(125), 'a'.repeat(126), 'a'.repeat(65_536)];
    const { directions } = await computeMember({
        frames: texts.flatMap((text) => [toFrame(text), toFrame(text, 'sent')])
    });

    expect(directions.received.headerByteLength).toBe(2 + 4 + 10);
    expect(directions.sent.headerByteLength).toBe(2 + 4 + 10 + 3 * 4);
});

it('deflates a repeated message to almost nothing with one context and to the same size with a fresh one', async () => {
    const single = (await computeReceived([NOTE])).captured;
    const repeated = (await computeReceived([NOTE, NOTE])).captured;

    expect(repeated.resetDeflated).toBe(2 * single.resetDeflated);
    expect(repeated.deflated - single.deflated).toBeLessThan(single.deflated / 5);
});

it('starts a window with the context the connection filled before it, and counts none of what came before', async () => {
    const { directions } = await computeMember({ earlierFrames: [toFrame(NOTE)], frames: [toFrame(NOTE)] });
    const single = (await computeReceived([NOTE])).captured;

    expect(directions.received.captured.deflated).toBeLessThan(single.deflated / 5);
    expect(directions.received.captured).toMatchObject({ plain: single.plain, resetDeflated: single.resetDeflated });
    expect(directions.received.messages).toMatchObject([{ count: 1 }]);
});

it('undoes the platform\'s level of JSON text apart from the app\'s own', async () => {
    const { platformUnnested, fullyUnnested } = await computeReceived([NOTE]);
    const toUnnestedLength = (resource: object | string) =>
        Buffer.byteLength(JSON.stringify({ route: { topicId: 'room.note' }, payload: { typeId: 'note', resource } }));

    expect(platformUnnested.plain).toBe(toUnnestedLength(JSON.stringify({ text: 'å' })));
    expect(fullyUnnested.plain).toBe(toUnnestedLength({ text: 'å' }));
});

it('counts the snapshot inside a whole page as a platform level, and leaves a part of one alone', async () => {
    const toPage = (count: number, chunk: object | string) => ({ kind: 'state-snapshot-page', count, chunk });
    const toText = (resource: object | string) => toFrameText('client-state.snapshot', 'client-state.snapshot', JSON.stringify(resource));
    const toUnnestedLength = (resource: object | string) =>
        Buffer.byteLength(
            JSON.stringify({
                route: { topicId: 'client-state.snapshot' },
                payload: { typeId: 'client-state.snapshot', resource }
            })
        );

    const whole = await computeReceived([toText(toPage(1, '{"a":1}'))]);
    const part = await computeReceived([toText(toPage(2, '{"a":'))]);

    expect(whole.platformUnnested.plain).toBe(toUnnestedLength(toPage(1, { a: 1 })));
    expect(part.platformUnnested.plain).toBe(toUnnestedLength(toPage(2, '{"a":')));
});

it('counts the heartbeats of the client session and of the room apart from the rest of HTTP', async () => {
    const { http, heartbeats } = await computeMember({
        exchanges: [
            toExchange(ROOM_RENEWAL_PATH),
            toExchange(ROOM_RENEWAL_PATH, { kind: 'preflight', receivedBytes: 0 }),
            toExchange(CLIENT_RENEWAL_PATH),
            toExchange('/api/config'),
            toExchange('/api/config', { protocol: undefined, receivedBytes: 0 })
        ]
    });

    expect(http).toEqual({ count: 3, receivedBytes: 300, sentBytes: 30 });
    expect(heartbeats).toEqual({ count: 2, receivedBytes: 200, sentBytes: 20 });
});

it('counts the renewals of a room with what their answers were, and the preflights and lost answers of all HTTP', async () => {
    const renewal = { contentEncoding: 'zstd', listedSessionCount: 2 };
    const { exchanges } = await computeMember({
        exchanges: [
            toExchange(ROOM_RENEWAL_PATH, { kind: 'preflight', receivedBytes: 0, plainReceivedBytes: 700 }),
            toExchange(ROOM_RENEWAL_PATH, renewal),
            toExchange(ROOM_RENEWAL_PATH, renewal),
            toExchange(ROOM_RENEWAL_PATH, { protocol: 'http/1.1' }),
            toExchange(CLIENT_RENEWAL_PATH, { kind: 'preflight', plainReceivedBytes: 700 }),
            toExchange(CLIENT_RENEWAL_PATH, { contentEncoding: 'zstd' }),
            toExchange(ROOM, { protocol: undefined, plainReceivedBytes: 0 })
        ]
    });

    expect(exchanges).toEqual({
        count: 7,
        http2Count: 5,
        plainReceivedBytes: 5_400,
        roomRenewals: {
            count: 3,
            preflightCount: 1,
            compressedCount: 2,
            receivedBytes: 300,
            listedSessionCounts: [2, null]
        }
    });
});

it('leaves a payload and a frame that are no JSON text as they are', async () => {
    const texts = [toFrameText('app.binary', 'chunk', '{not json'), '{"route":{"topicId":"app.binary"'];
    const { platformUnnested, fullyUnnested } = await computeReceived(texts);

    const byteLength = texts[0].length + texts[1].length;
    expect([platformUnnested.plain, fullyUnnested.plain]).toEqual([byteLength, byteLength]);
});

it('names no topic for a message without one, and keeps the words of a frame it does not know out of the figures', async () => {
    const withoutTopic = JSON.stringify({ payload: { typeId: 'note', resource: '1' } });
    const cutOff = '{"route":{"topicId":"room.note"';
    const secret = 'a-session-token';

    const { messages } = await computeReceived([
        withoutTopic,
        cutOff,
        secret,
        `${secret} and more`
    ]);

    expect(messages.map(({ topicId, typeId, count }) => ({ topicId, typeId, count }))).toEqual([
        { topicId: null, typeId: 'unrecognized', count: 3 },
        { topicId: null, typeId: 'note', count: 1 }
    ]);
});

it('names the message in the slim form as in today\'s, and counts each form\'s own bytes', async () => {
    const message = newALUntargetedMessage({
        createdAtEpochMs: 1,
        senderId: 'a',
        route: newALRoute('room.notes', 'room-1', 'resource-1'),
        typeId: 'room.notes',
        resource: { text: 'å' }
    });
    const text = JSON.stringify(message);
    const slimText = toALSlimWireText(message);

    const { messages, captured, platformUnnested } = await computeReceived([text, slimText]);

    expect(messages.map(({ topicId, typeId, count, byteLength }) => ({ topicId, typeId, count, byteLength }))).toEqual([{
        topicId: 'room.notes',
        typeId: 'room.notes',
        count: 2,
        byteLength: Buffer.byteLength(text) + Buffer.byteLength(slimText)
    }]);
    expect(captured.plain).toBe(Buffer.byteLength(text) + Buffer.byteLength(slimText));
    // The slim form has the payload's text as it is, so the platform's level is not in it to undo.
    expect(platformUnnested.plain).toBe(
        (await computeReceived([text])).platformUnnested.plain + Buffer.byteLength(slimText)
    );
});
