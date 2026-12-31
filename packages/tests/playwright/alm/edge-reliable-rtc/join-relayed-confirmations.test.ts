import { describe, expect, it } from 'vitest';

import { joinRelayedConfirmations } from '../../../../../tests/playwright/alm/edge-reliable-rtc/page/join-relayed-confirmations.ts';

const SELF = 'relay';
/** Whose message is confirmed. */
const ORIGIN = 'origin';

function toFrame(sender: string, typeId = 'edge.trial.confirmation.v1'): string {
    return JSON.stringify({
        id: { msgId: `m-${sender}`, senderId: sender },
        payload: { typeId, resource: '{}' },
        targets: { mode: 'multicast', recipientPeerIds: [ORIGIN], snapshotVersion: 1 }
    });
}

const toData = (sender: string) => toFrame(sender, 'edge.trial.data.v1');

/** A page whose clock the test moves, with data channels that keep what is written to them. */
function openPage({ countsHeld = false } = {}) {
    let nowMs = 1_000;
    let timers: { readonly atMs: number; readonly run: () => void; }[] = [];
    class Channel {
        readonly written: { readonly atMs: number; readonly text: string; }[] = [];
        readyState = 'open';
        unsentBytes = 0;
        private listener: RTCDataChannel['onmessage'] = null;

        // As a browser's channel has it: on the prototype, and only what is set there hears anything.
        get onmessage(): RTCDataChannel['onmessage'] {
            return this.listener;
        }

        set onmessage(listener: RTCDataChannel['onmessage']) {
            this.listener = listener;
        }

        get bufferedAmount(): number {
            return this.unsentBytes;
        }

        arrive(data: string): void {
            this.listener?.call(this as unknown as RTCDataChannel, new MessageEvent('message', { data }));
        }

        send(text: string): void {
            if (this.readyState !== 'open') {
                throw new Error('The channel is not open');
            }
            this.written.push({ atMs: nowMs, text });
        }
    }
    joinRelayedConfirmations({
        channels: Channel.prototype as unknown as RTCDataChannel,
        readSelfSessionId: () => SELF,
        nowMs: () => nowMs,
        countsHeld,
        schedule: (delayMs, run) => timers.push({ atMs: nowMs + delayMs, run })
    });
    return {
        open: () => new Channel(),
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
    texts.forEach((data) => channel.arrive(data));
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
        channel.send(toData('c'));

        expect(channel.written.map(({ text }) => text)).toEqual([toData('c')]);
    });

    it('lets its own wait too when it passed the message on, since those behind it answer next', () => {
        const page = openPage();
        const [up, down] = [page.open(), page.open()];
        page.advanceTo(1_003);
        down.send(toData(ORIGIN));
        up.send(toFrame(SELF));
        page.advanceTo(1_010);
        up.send(toFrame('b'));
        page.advanceTo(1_030);

        expect(up.written).toHaveLength(1);
        expect(toGiven(page, up.written.map(({ text }) => text))).toEqual([toFrame(SELF), toFrame('b')]);
        // The next message may find it a leaf.
        up.send(toFrame(SELF));
        expect(up.written).toHaveLength(2);
    });

    it('takes neither its own message nor one of another sender for a sign that others answer behind it', () => {
        const page = openPage();
        const [up, down] = [page.open(), page.open()];
        page.advanceTo(1_003);
        down.send(toData(SELF));
        down.send(toData('somebody'));
        up.send(toFrame(SELF));

        expect(up.written).toHaveLength(1);
    });

    it('waits for no further mark when the clock is on one', () => {
        const page = openPage();
        const channel = page.open();
        page.advanceTo(1_025);
        channel.send(toFrame('b'));
        page.advanceTo(1_026);

        expect(channel.written).toHaveLength(1);
    });

    it('sends its own confirmation at once as a leaf, unless others leave for that neighbour anyway', () => {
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

    it('counts what it holds as unsent when asked to, so that the page refuses the next frame as on a full channel', () => {
        const page = openPage({ countsHeld: true });
        const [full, other] = [page.open(), page.open()];
        page.advanceTo(1_003);
        full.unsentBytes = 1_000;
        full.send(toFrame('b'));
        full.send(toFrame('c'));
        expect(full.bufferedAmount).toBe(1_000 + toFrame('b').length + toFrame('c').length);
        expect(other.bufferedAmount).toBe(0);

        page.advanceTo(1_025);
        expect(full.bufferedAmount).toBe(1_000);
        expect(full.written).toHaveLength(1);
    });

    it('tells only what the browser holds when not asked to', () => {
        const page = openPage();
        const channel = page.open();
        page.advanceTo(1_003);
        channel.send(toFrame('b'));

        expect(channel.bufferedAmount).toBe(0);
    });

    it('refuses a confirmation for a closed link at once, as the link itself does', () => {
        const page = openPage();
        const channel = page.open();
        channel.readyState = 'closed';

        expect(() => channel.send(toFrame('b'))).toThrow('not open');
    });
});
