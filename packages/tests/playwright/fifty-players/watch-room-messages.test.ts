import type { Page } from '@playwright/test';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RoomMessages } from '../../../../tests/playwright/fifty-players/watch-room-messages.ts';

/** A page with one open socket, as far as the watch listens to it. */
function createPage(messages: RoomMessages): EventEmitter {
    const page = new EventEmitter();
    const socket = new EventEmitter();
    messages.follow(page as unknown as Page);
    page.emit('websocket', socket);
    return socket;
}

function toFrame(msgId: string, targets: object = { groupRef: {} }): { readonly payload: string; } {
    return { payload: JSON.stringify({ id: { msgId }, targets }) };
}

describe('RoomMessages', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('times a message to each page it reaches, and counts one that reaches none', () => {
        const messages = new RoomMessages();
        const [host, guest, other] = [createPage(messages), createPage(messages), createPage(messages)];
        host.emit('framesent', toFrame('one'));
        host.emit('framesent', toFrame('lost'));
        vi.advanceTimersByTime(40);
        host.emit('framereceived', toFrame('one'));
        guest.emit('framereceived', toFrame('one'));
        vi.advanceTimersByTime(960);
        // The server writes a copy again when its receipt is late.
        guest.emit('framereceived', toFrame('one'));
        other.emit('framereceived', toFrame('one'));
        expect(messages.toRecord().whileGathering).toEqual({ arrivedAfterMs: [40, 1_000], unseen: 1 });
    });

    it('keeps play apart from gathering, and leaves out the time between', () => {
        const messages = new RoomMessages();
        const [host, guest] = [createPage(messages), createPage(messages)];
        messages.pause();
        host.emit('framesent', toFrame('between'));
        messages.startPlay();
        host.emit('framesent', toFrame('played'));
        vi.advanceTimersByTime(7);
        guest.emit('framereceived', toFrame('played'));
        expect(messages.toRecord()).toEqual({
            whileGathering: { arrivedAfterMs: [], unseen: 0 },
            whilePlaying: { arrivedAfterMs: [7], unseen: 0 }
        });
    });

    it('leaves out what is not for the room, and what is no message', () => {
        const messages = new RoomMessages();
        const host = createPage(messages);
        host.emit('framesent', toFrame('receipt', { mode: 'unicast', toPeerId: 'server' }));
        host.emit('framesent', { payload: 'ping' });
        expect(messages.toRecord().whileGathering.unseen).toBe(0);
    });
});
