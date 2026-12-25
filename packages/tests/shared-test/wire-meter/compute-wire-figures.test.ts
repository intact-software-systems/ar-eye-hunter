import { expect, it } from 'vitest';

import { computeWireFigures, type WireDirectionFigures } from '@shared-test/wire-meter/compute-wire-figures.ts';
import type { WireFrame, WireMember } from '@shared-test/wire-meter/wire-window.ts';

const NOTE = toFrameText('room.note', 'note', JSON.stringify(JSON.stringify({ text: 'å' })));

function toFrameText(topicId: string, typeId: string, resource: string): string {
    return JSON.stringify({ route: { topicId }, payload: { typeId, resource } });
}

function toFrame(text: string, direction: WireFrame['direction'] = 'received'): WireFrame {
    return { atMs: 1, direction, text };
}

async function computeMember(member: Partial<WireMember>) {
    const figures = await computeWireFigures({
        workload: 'room',
        compression: 'off',
        run: 1,
        windowMs: 1_000,
        serverBytesByTopicId: {},
        members: [{
            role: 'host',
            frames: [],
            exchanges: [],
            connectionBytes: { received: 0, sent: 0 },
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
    const toExchange = (path: string) => ({ atMs: 1, path, receivedBytes: 100, sentBytes: 10 });
    const { http, heartbeats } = await computeMember({
        exchanges: [
            toExchange('/api/state/apps/a/workspaces/w/groups/g/sessions/s/heartbeat/requests/r'),
            toExchange('/api/state/apps/a/workspaces/w/clients/c/instances/i/sessions/s/heartbeat/requests/r'),
            toExchange('/api/config')
        ]
    });

    expect(http).toEqual({ count: 3, receivedBytes: 300, sentBytes: 30 });
    expect(heartbeats).toEqual({ count: 2, receivedBytes: 200, sentBytes: 20 });
});

it('leaves a payload that is no JSON text as it is', async () => {
    const text = toFrameText('app.binary', 'chunk', '{not json');
    const { platformUnnested, fullyUnnested } = await computeReceived([text]);

    expect([platformUnnested.plain, fullyUnnested.plain]).toEqual([text.length, text.length]);
});
