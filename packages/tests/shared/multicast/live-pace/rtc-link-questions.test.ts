import { describe, expect, it } from 'vitest';

import { RtcLinkQuestions } from '@shared/multicast/live-pace/rtc-link-questions.ts';
import { isHeartbeatMessage } from '@shared/services/web-rtc-heartbeat-service.ts';
import type { OnQRtcMessageCallback } from '@shared/webrtc/qrtc-data-channel.ts';

/** A peer channel whose other side answers a ping only when told to. */
function createChannel() {
    const pings: number[] = [];
    const state = { isFull: false };
    let callback: OnQRtcMessageCallback | undefined;
    const channel = {
        sendJson: <T>(message: T) => {
            if (state.isFull) {
                return { status: 'dropped' as const, bufferedAmount: 65_536 };
            }
            if (isHeartbeatMessage(message)) {
                pings.push(message.ts);
            }
            return { status: 'sent' as const, bufferedAmount: 0 };
        },
        onRtcMessageDo: (_id: string, onMessage: OnQRtcMessageCallback) => {
            callback = onMessage;
        }
    } as unknown as RtcLinkQuestions.Channel;
    const answer = async (ts: number) => await callback?.onMessage({ type: 'ping', pingType: 'pong', ts }, channel as never);
    return { channel, pings, answer, state };
}

function createPage(channels: Record<string, ReturnType<typeof createChannel>>) {
    const clock = { nowMs: 0 };
    const questions = new RtcLinkQuestions({
        readChannel: (peerId) => channels[peerId]?.channel,
        nowMs: () => clock.nowMs
    });
    return { clock, questions };
}

describe('RtcLinkQuestions', () => {
    it('calls a link busy 100 ms after its own quickest answer, and free once it is answered', async () => {
        const near = createChannel();
        const { clock, questions } = createPage({ near });
        questions.ask(['near']);
        clock.nowMs = 5_000;
        expect(questions.isBusy('near')).toBe(false);
        clock.nowMs = 5_050;
        await near.answer(near.pings[0]!);

        clock.nowMs = 6_000;
        questions.ask(['near']);
        clock.nowMs = 6_100;
        questions.ask(['near']);
        expect(near.pings).toHaveLength(2);
        await near.answer(near.pings[1]!);
        questions.ask(['near']);

        clock.nowMs = 6_299;
        expect(questions.isBusy('near')).toBe(false);
        clock.nowMs = 6_300;
        expect(questions.isBusy('near')).toBe(true);
        await near.answer(near.pings[2]!);
        expect(questions.isBusy('near')).toBe(false);
    });

    it('takes no heartbeat\'s answer for its own, and asks what no heartbeat asks', async () => {
        const near = createChannel();
        const { clock, questions } = createPage({ near });
        questions.ask(['near']);
        await near.answer(near.pings[0]!);
        questions.ask(['near']);
        clock.nowMs = 200;

        await near.answer(123.4);

        expect(questions.isBusy('near')).toBe(true);
        expect(near.pings.every((ts) => ts < 0)).toBe(true);
    });

    it('starts anew on another connection to the same peer, and keeps the links apart', async () => {
        const channels = { near: createChannel(), slow: createChannel() };
        const { clock, questions } = createPage(channels);
        questions.ask(['near', 'slow']);
        await channels.near.answer(channels.near.pings[0]!);
        await channels.slow.answer(channels.slow.pings[0]!);
        questions.ask(['near', 'slow']);
        await channels.near.answer(channels.near.pings[1]!);
        clock.nowMs = 200;
        expect([questions.isBusy('near'), questions.isBusy('slow')]).toEqual([false, true]);

        channels.slow = createChannel();
        questions.ask(['near', 'slow']);
        clock.nowMs = 900;
        expect(questions.isBusy('slow')).toBe(false);
    });

    it('calls a link busy whose channel is too full for a question, and asks again until it takes one', () => {
        const near = createChannel();
        const { questions } = createPage({ near });
        near.state.isFull = true;
        questions.ask(['near']);
        expect(questions.isBusy('near')).toBe(true);

        near.state.isFull = false;
        questions.ask(['near']);
        expect(questions.isBusy('near')).toBe(false);
        expect(near.pings).toHaveLength(1);
    });
});
