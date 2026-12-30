import { describe, expect, it } from 'vitest';

import { BrowserLivePath } from '@shared-web/browser/messages/publication/browser-live-path.ts';
import { SOCKET_CLOCK_REPLY_PREFIX, SOCKET_CLOCK_REQUEST_PREFIX } from '@shared/websocket/socket-clock.ts';

/** A page's links, and a socket whose server answers only when told to. */
function createPage(isEveryLinkBusy = false) {
    const socket = Object.assign(new EventTarget(), {
        readyState: 1,
        questions: [] as string[],
        send(text: string) {
            this.questions.push(text.slice(SOCKET_CLOCK_REQUEST_PREFIX.length));
        }
    });
    const page = { nowMs: 0, socket };
    const path = new BrowserLivePath({
        isEveryLinkBusy: () => isEveryLinkBusy,
        readSocket: () => page.socket as unknown as WebSocket,
        nowMs: () => page.nowMs
    });
    const answer = (question: string) => page.socket.dispatchEvent(new MessageEvent('message', { data: `${SOCKET_CLOCK_REPLY_PREFIX}${question} {}` }));
    return { page, path, answer };
}

describe('BrowserLivePath over the server', () => {
    it.each([10, 300])('is full 100 ms after the quickest answer of a way of %i ms, and free when it is answered', (wayMs) => {
        const { page, path, answer } = createPage();
        path.isFull('ws');
        page.nowMs = wayMs;
        answer(page.socket.questions[0]!);
        path.isFull('ws');

        page.nowMs = 2 * wayMs + 99;
        expect(path.isFull('ws')).toBe(false);
        page.nowMs = 2 * wayMs + 100;
        expect(path.isFull('ws')).toBe(true);
        expect(page.socket.questions).toHaveLength(2);

        answer(page.socket.questions[1]!);
        expect(path.isFull('ws')).toBe(false);
        expect(page.socket.questions).toHaveLength(3);
    });

    it('is not called full before the first answer, since nothing says how long a free way takes', () => {
        const { page, path } = createPage();
        path.isFull('ws');
        page.nowMs = 5_000;

        expect(path.isFull('ws')).toBe(false);
    });

    it('does not take the answer to another question for its own', () => {
        const { page, path, answer } = createPage();
        path.isFull('ws');
        answer(page.socket.questions[0]!);
        path.isFull('ws');
        page.nowMs = 300;

        answer(crypto.randomUUID());

        expect(path.isFull('ws')).toBe(true);
    });

    it('asks anew on another socket, and asks nothing on a closed one', () => {
        const { page, path } = createPage();
        path.isFull('ws');
        page.nowMs = 300;
        const next = createPage().page.socket;
        page.socket = next;

        expect(path.isFull('ws')).toBe(false);
        expect(next.questions).toHaveLength(1);

        next.readyState = 3;
        page.nowMs = 900;
        expect(path.isFull('ws')).toBe(false);
    });

    it('asks nothing for a value that goes over peer links', () => {
        const { page, path } = createPage(true);

        expect(path.isFull('rtc')).toBe(true);

        expect(page.socket.questions).toEqual([]);
    });
});
