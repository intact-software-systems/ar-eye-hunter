import { describe, expect, it } from 'vitest';

import { joinRelayedConfirmations } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/join-relayed-confirmations.ts';

const SELF = 'relay';

function toFrame(sender: string, typeId = 'edge.trial.confirmation.v1'): string {
    return JSON.stringify({ id: { msgId: `m-${sender}`, senderId: sender }, payload: { typeId, resource: '{}' } });
}

/** A page whose clock the test moves, with data channels that keep what is written to them. */
function openPage() {
    let nowMs = 1_000;
    let timers: { readonly atMs: number; readonly run: () => void; }[] = [];
    class Channel {
        readonly written: { readonly atMs: number; readonly text: string; }[] = [];
        readyState = 'open';
        onmessage: ((event: { readonly data: string; }) => void) | null = null;

        send(text: string): void {
            if (this.readyState !== 'open') {
                throw new Error('The channel is not open');
            }
            this.written.push({ atMs: nowMs, text });
        }
    }
    // An own field would hide what the page puts on the prototype, as no browser's does.
    const open = () => {
        const channel = new Channel();
        Reflect.deleteProperty(channel, 'onmessage');
        return channel;
    };
    joinRelayedConfirmations({
        channels: Channel.prototype as unknown as RTCDataChannel,
        readSelfSessionId: () => SELF,
        nowMs: () => nowMs,
        schedule: (delayMs, run) => timers.push({ atMs: nowMs + delayMs, run })
    });
    return {
        open,
        advanceTo: (atMs: number) => {
            for (nowMs; nowMs <= atMs; nowMs += 1) {
                const due = timers.filter((timer) => timer.atMs <= nowMs);
                timers = timers.filter((timer) => timer.atMs > nowMs);
                due.forEach(({ run }) => run());
            }
            nowMs = atMs;
        },
        getTimerCount: () => timers.length
    };
}

/** What the page at the other end is given of the frames. */
function toGiven(page: ReturnType<typeof openPage>, texts: readonly string[]): readonly string[] {
    const given: string[] = [];
    const channel = page.open();
    channel.onmessage = ({ data }) => given.push(data);
    texts.forEach((data) => channel.onmessage!(new MessageEvent('message', { data })));
    return given;
}

describe('a relay that joins confirmations', () => {
    it('sends those for one neighbour together, at the next mark of 25 ms', () => {
        const page = openPage();
        const channel = page.open();
        page.advanceTo(1_003);
        channel.send(toFrame('b'));
        page.advanceTo(1_010);
        channel.send(toFrame('c'));
        page.advanceTo(1_024);
        expect(channel.written).toEqual([]);

        page.advanceTo(1_030);
        expect(channel.written).toHaveLength(1);
        expect(channel.written[0]!.atMs).toBe(1_025);
        expect(toGiven(page, channel.written.map(({ text }) => text))).toEqual([toFrame('b'), toFrame('c')]);
    });

    it('keeps the neighbours apart', () => {
        const page = openPage();
        const [left, right] = [page.open(), page.open()];
        page.advanceTo(1_003);
        left.send(toFrame('b'));
        right.send(toFrame('c'));
        page.advanceTo(1_025);

        expect([left, right].map(({ written }) => written.map(({ text }) => text))).toEqual([[toFrame('b')], [toFrame('c')]]);
    });

    it('holds nothing but confirmations, and no message waits for them', () => {
        const page = openPage();
        const channel = page.open();
        page.advanceTo(1_003);
        channel.send(toFrame('b'));
        channel.send(toFrame('c', 'edge.trial.data.v1'));

        expect(channel.written.map(({ text }) => text)).toEqual([toFrame('c', 'edge.trial.data.v1')]);
    });

    it('sends its own confirmation at once, unless others leave for that neighbour anyway', () => {
        const page = openPage();
        const channel = page.open();
        page.advanceTo(1_003);
        channel.send(toFrame(SELF));
        expect(channel.written).toHaveLength(1);

        channel.send(toFrame('b'));
        channel.send(toFrame(SELF));
        expect(channel.written).toHaveLength(1);
        page.advanceTo(1_025);
        expect(channel.written).toHaveLength(2);
    });

    it('keeps nothing once the frame is sent, and starts anew with the next one', () => {
        const page = openPage();
        const channel = page.open();
        page.advanceTo(1_003);
        channel.send(toFrame('b'));
        page.advanceTo(1_060);
        expect(page.getTimerCount()).toBe(0);

        channel.send(toFrame('c'));
        page.advanceTo(1_100);
        expect(channel.written.map(({ atMs, text }) => [atMs, text])).toEqual([[1_025, toFrame('b')], [1_075, toFrame('c')]]);
    });

    it('drops what it holds for a link that closed meanwhile', () => {
        const page = openPage();
        const channel = page.open();
        page.advanceTo(1_003);
        channel.send(toFrame('b'));
        channel.readyState = 'closed';
        page.advanceTo(1_100);

        expect(channel.written).toEqual([]);
        expect(page.getTimerCount()).toBe(0);
    });

    it('refuses a confirmation for a closed link at once, as the link itself does', () => {
        const page = openPage();
        const channel = page.open();
        channel.readyState = 'closed';

        expect(() => channel.send(toFrame('b'))).toThrow('not open');
    });
});
