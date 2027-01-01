import { describe, expect, it } from 'vitest';

import type { RallarMessageHandle, RallarTypedWsSendOptions } from '@shared-web/browser/rallar-core.ts';
import type {
    RallarRealtimeListener,
    RallarRealtimeMessage,
    RallarRoomRealtimeSendResult
} from '@shared-web/browser/rallar-realtime.ts';

import { computeRemoteClockWindow } from '@shared/resilience/remote-clock.ts';
import { TOWN_MATCH_BUILD, TOWN_MATCH_PROTOCOL, type TownMatchFrame } from '../../../apps/grumpy-town/src/match/match-protocol.ts';
import { TownMatchTransport } from '../../../apps/grumpy-town/src/match/realtime/town-match-transport.ts';
import { createMessageDelivery } from '../shared-web/messages/test-message-delivery.ts';

const frame: TownMatchFrame = {
    protocol: TOWN_MATCH_PROTOCOL,
    build: TOWN_MATCH_BUILD,
    roomRef: { applicationId: 'grumpy-town', workspaceId: 'default', groupId: 'town' },
    epoch: 1,
    matchId: 'round',
    sequence: 5,
    action: { kind: 'controls', x: 1, z: 0, dash: 1 }
};
const poses: TownMatchFrame = { ...frame, action: { kind: 'poses', tick: 1, players: [] } };
const ack: TownMatchFrame = { ...frame, action: { kind: 'ack', digest: 'a'.repeat(64), proposalSequence: 4 } };
const sent: RallarRoomRealtimeSendResult = {
    transport: 'rtc',
    status: 'sent',
    laneId: 'realtime',
    peerIds: ['bob'],
    desiredPeerIds: ['bob'],
    results: [{ peerId: 'bob', laneId: 'realtime', result: { status: 'sent', bufferedAmount: 0 } }]
};

interface WsAttempt {
    readonly wire: string;
    readonly options: RallarTypedWsSendOptions<string> | undefined;
}

function unavailableWs(): never {
    throw new Error('WS unavailable');
}

function admittedWs(): RallarMessageHandle {
    return createMessageDelivery('ws', { kind: 'admitted', durable: false, queuedAttempts: 1 }).handle;
}

function recordWs(
    attempts: WsAttempt[],
    send: (attempt: number) => RallarMessageHandle
): TownMatchTransport.Dependencies['messages'] {
    return {
        onWs: () => () => {},
        async sendWs(wire, options) {
            attempts.push({ wire, options });
            return send(attempts.length);
        }
    };
}

function createRtcMessage(content: object): RallarRealtimeMessage<string> {
    const data = JSON.stringify(content);
    return { peerId: 'bob', laneId: 'realtime', data, event: new MessageEvent('message', { data }), receivedAtEpochMs: 0 };
}

describe('RTC-first game transport with scoped WS fallback', () => {
    it('gives live frames to RTC and tops up the rest over WS as the same short-lived wire frame, reporting the carriers used', async () => {
        const attempts: WsAttempt[] = [];
        const results: RallarRoomRealtimeSendResult[] = [sent, { ...sent, status: 'partial', desiredPeerIds: ['bob', 'carol'] }];
        let nowMs = 0;
        const transport = new TownMatchTransport({
            timers: { nowMs: () => nowMs },
            messages: recordWs(attempts, admittedWs),
            realtime: {
                on: () => () => {},
                send: async () => {
                    const result = results.shift();
                    if (!result) {
                        throw new Error('RTC closed');
                    }
                    return result;
                }
            }
        });
        await transport.write(frame, ['bob']);
        expect(transport.getLiveSend()).toBe('rtc');
        await transport.write(frame, ['bob', 'carol']);
        expect(transport.getLiveSend()).toBe('mixed');
        nowMs = 100;
        await transport.write(frame, ['bob']);
        expect(transport.getLiveSend()).toBe('ws');
        expect(attempts).toEqual([
            { wire: JSON.stringify(frame), options: { scope: 'room', recipientPeerIds: ['carol'], ttlMs: 1000, reliability: 'best-effort', ack: 'none' } },
            { wire: JSON.stringify(frame), options: { scope: 'room', recipientPeerIds: ['bob'], ttlMs: 1000, reliability: 'best-effort', ack: 'none' } }
        ]);
        transport.stop();
    });

    it.each([{ live: frame }, { live: poses }])(
        'sends $live.action.kind over WS at most ten times a second, and every one again once RTC carries them',
        async ({ live }) => {
            const attempts: WsAttempt[] = [];
            let nowMs = 0;
            let rtcSends = 0;
            let rtcOpen = false;
            const transport = new TownMatchTransport({
                timers: { nowMs: () => nowMs },
                messages: recordWs(attempts, admittedWs),
                realtime: {
                    on: () => () => {},
                    send: async () => {
                        rtcSends += 1;
                        if (!rtcOpen) {
                            throw new Error('RTC closed');
                        }
                        return sent;
                    }
                }
            });
            for (; nowMs < 1_000; nowMs += 50) {
                await transport.write(live, ['bob']);
            }
            expect(attempts).toHaveLength(10);

            rtcOpen = true;
            rtcSends = 0;
            for (; nowMs < 2_000; nowMs += 50) {
                await transport.write(live, ['bob']);
            }
            expect(rtcSends).toBe(20);
            expect(attempts).toHaveLength(10);
            transport.stop();
        }
    );

    it('sends an acknowledgement over WS at once while live frames wait for their next turn', async () => {
        const attempts: WsAttempt[] = [];
        const transport = new TownMatchTransport({
            timers: { nowMs: () => 0 },
            messages: recordWs(attempts, admittedWs),
            realtime: { on: () => () => {}, send: () => Promise.reject(new Error('RTC closed')) }
        });
        await transport.write(poses, ['bob']);
        await transport.write(poses, ['bob']);
        await transport.write(ack, ['bob']);
        expect(attempts.map(({ wire }) => wire)).toEqual([JSON.stringify(poses), JSON.stringify(ack)]);
        transport.stop();
    });

    it.each([3, 125, 275, 495, 900].flatMap((roundTripMs) => [{ roundTripMs, live: frame }, { roundTripMs, live: poses }]))(
        'keeps live $live.action.kind sent over WS alive in transit when both ends share a $roundTripMs ms clock sample',
        async ({ roundTripMs, live }) => {
            const attempts: WsAttempt[] = [];
            const transport = new TownMatchTransport({
                timers: { nowMs: () => 0 },
                messages: recordWs(attempts, admittedWs),
                realtime: { on: () => () => {}, send: () => Promise.reject(new Error('RTC closed')) }
            });
            await transport.write(live, ['bob']);
            // A sample's round trip widens the window: a lifetime starts and ends at its latest instant.
            const readClock = (nowMonotonicMs: number) =>
                computeRemoteClockWindow({
                    observation: { remoteEpochMs: 1_000_000, requestStartedAtMonotonicMs: 0, responseReceivedAtMonotonicMs: roundTripMs },
                    policy: { maxUncertaintyMs: 1_000, maxRelativeDriftPpm: 1_000, maxMonotonicErrorMs: 2 },
                    nowMonotonicMs,
                    unmeasuredElapsedMs: 0
                }).right!;
            const sentAt = 5_000;
            const measuredTransitMs = 155;
            const expiresAt = readClock(sentAt).latestEpochMs + attempts[0].options!.ttlMs!;
            expect(expiresAt).toBeGreaterThan(readClock(sentAt + measuredTransitMs).latestEpochMs);
            transport.stop();
        }
    );

    it.each(['throw', 'failed'] as const)('surfaces a live frame whose WS copy %s', async (failure) => {
        const transport = new TownMatchTransport({
            timers: { nowMs: () => 0 },
            messages: recordWs([], () => {
                if (failure === 'throw') {
                    throw new Error('WS unavailable');
                }
                return createMessageDelivery('ws', { kind: 'failed', detail: 'offline' }).handle;
            }),
            realtime: { on: () => () => {}, send: async () => ({ ...sent, status: 'partial', desiredPeerIds: ['bob', 'carol'] }) }
        });
        await expect(transport.write(frame, ['bob', 'carol']))
            .rejects.toThrow(failure === 'throw' ? 'WS unavailable' : 'Match traffic could not reach Rallar');
        transport.stop();
    });

    it('gives agreement to RTC alone for a peer it hears there, and repeats it over both', async () => {
        let nowMs = 0;
        let receiveRtc: RallarRealtimeListener<string> = () => {};
        const attempts: WsAttempt[] = [];
        const rtcKeys: (string | undefined)[] = [];
        const transport = new TownMatchTransport({
            timers: { nowMs: () => nowMs },
            messages: recordWs(attempts, admittedWs),
            realtime: {
                on: (listener) => {
                    receiveRtc = listener;
                    return () => {};
                },
                send: async (_wire, options) => {
                    rtcKeys.push(options?.key);
                    return sent;
                }
            }
        });
        const nextAck: TownMatchFrame = { ...ack, sequence: 6, action: { kind: 'ack', digest: 'b'.repeat(64), proposalSequence: 5 } };
        transport.start(async () => {});
        await receiveRtc(createRtcMessage(frame));
        await transport.write(ack, ['bob']);
        await transport.write(nextAck, ['bob', 'carol']);
        expect(attempts).toEqual([
            { wire: JSON.stringify(nextAck), options: { scope: 'room', recipientPeerIds: ['carol'], ttlMs: 2000, reliability: 'best-effort', ack: 'none' } }
        ]);
        expect(new Set(rtcKeys).size).toBe(2);

        nowMs = 999;
        await transport.write(ack, ['bob']);
        expect(rtcKeys).toHaveLength(2);
        nowMs = 1000;
        await transport.write(ack, ['bob']);
        expect(rtcKeys).toHaveLength(3);
        expect(attempts.slice(1).map(({ wire, options }) => [wire, options?.recipientPeerIds])).toEqual([[JSON.stringify(ack), ['bob']]]);
        transport.stop();
    });

    it('gives agreement to both carriers for a peer whose link takes it but has been silent', async () => {
        let nowMs = 0;
        let receiveRtc: RallarRealtimeListener<string> = () => {};
        const attempts: WsAttempt[] = [];
        const transport = new TownMatchTransport({
            timers: { nowMs: () => nowMs },
            messages: recordWs(attempts, admittedWs),
            realtime: {
                on: (listener) => {
                    receiveRtc = listener;
                    return () => {};
                },
                send: async () => sent
            }
        });
        transport.start(async () => {});
        const nextAck = (proposalSequence: number): TownMatchFrame => ({ ...ack, action: { kind: 'ack', digest: 'a'.repeat(64), proposalSequence } });
        await transport.write(nextAck(1), ['bob']);
        expect(attempts).toHaveLength(1);
        await receiveRtc(createRtcMessage(frame));
        nowMs = 2000;
        await transport.write(nextAck(2), ['bob']);
        expect(attempts).toHaveLength(1);
        nowMs = 2001;
        // One WS send serves the silent peer and the peer RTC does not take it for: the server counts sends (D1237).
        await transport.write(nextAck(3), ['bob', 'carol']);
        expect(attempts.map(({ options }) => options?.recipientPeerIds)).toEqual([['bob'], ['bob', 'carol']]);
        transport.stop();
    });

    it('receives every kind of frame over RTC from the peer the link belongs to, for the room the frame names', async () => {
        let receiveRtc: RallarRealtimeListener<string> = () => {};
        const receptions: TownMatchTransport.Reception[] = [];
        const transport = new TownMatchTransport({
            timers: { nowMs: () => 0 },
            messages: recordWs([], admittedWs),
            realtime: {
                on: (listener) => {
                    receiveRtc = listener;
                    return () => {};
                },
                send: async () => sent
            }
        });
        transport.start(async (reception) => {
            receptions.push(reception);
        });
        for (const received of [ack, frame, {}]) {
            await receiveRtc(createRtcMessage(received));
        }
        expect(receptions).toEqual([ack, frame].map((received) => ({
            frame: received,
            senderId: 'bob',
            targetRoomRef: frame.roomRef,
            transport: 'rtc'
        })));
        transport.stop();
    });

    it.each(['throw', 'rejected', 'failed'] as const)('retries the same agreement immediately after a %s send', async (failure) => {
        const attempts: WsAttempt[] = [];
        const transport = new TownMatchTransport({
            timers: { nowMs: () => 0 },
            messages: recordWs(attempts, (attempt) => {
                if (attempt > 1) {
                    return admittedWs();
                }
                if (failure === 'throw') {
                    throw new Error('socket closed');
                }
                return createMessageDelivery(
                    'ws',
                    failure === 'rejected'
                        ? { kind: 'refused', reason: 'unauthorized', detail: 'access refused' }
                        : { kind: 'failed', detail: 'offline' }
                ).handle;
            }),
            realtime: { on: () => () => {}, send: () => Promise.reject(new Error('RTC closed')) }
        });

        await expect(transport.write(ack, ['bob'])).rejects.toThrow();
        await transport.write({ ...ack, sequence: 6 }, ['bob']);
        await transport.write({ ...ack, sequence: 7 }, ['bob']);
        expect(attempts.map((attempt) => JSON.parse(attempt.wire).sequence)).toEqual([5, 6]);
        transport.stop();
    });

    it.each([100, 1000])('keeps the host pump running and releases only the refused send at %i ms', async (retryMs) => {
        let now = 0;
        const pending = createMessageDelivery('ws', undefined);
        const attempts: WsAttempt[] = [];
        const transport = new TownMatchTransport({
            timers: { nowMs: () => now },
            messages: recordWs(attempts, (attempt) => attempt === 1 ? pending.handle : admittedWs()),
            realtime: { on: () => () => {}, send: () => Promise.reject(new Error('RTC closed')) }
        });
        const pump = transport.write(ack, ['bob']);
        const outcome = await Promise.race([
            pump.then(() => 'pump advanced'),
            new Promise((resolve) => setTimeout(() => resolve('pump blocked'), 0))
        ]);
        expect(outcome).toBe('pump advanced');
        await transport.write({ ...ack, sequence: 6 }, ['bob']);
        now = retryMs;
        await transport.write({ ...ack, sequence: 7 }, ['bob']);
        pending.registry.record({
            kind: 'admission',
            carrier: 'ws',
            atMs: now,
            msgId: pending.handle.msgId,
            traceId: pending.handle.traceId,
            trackedReceiptAlgo: 'none',
            verdict: { kind: 'refused', reason: 'unauthorized', detail: 'disconnected' }
        });
        // Let the admission observation settle before the next host pump issues its retry.
        await new Promise((resolve) => setTimeout(resolve, 0));
        await transport.write({ ...ack, sequence: 8 }, ['bob']);
        expect(attempts.map((attempt) => JSON.parse(attempt.wire).sequence)).toEqual(retryMs === 100 ? [5, 8] : [5, 7]);
        transport.stop();
    });

    it('resends lost agreement without flooding slow peers, and immediately reaches a newly joined peer', async () => {
        let now = 0;
        const attempts: WsAttempt[] = [];
        const transport = new TownMatchTransport({
            timers: { nowMs: () => now },
            messages: recordWs(attempts, admittedWs),
            realtime: { on: () => () => {}, send: () => Promise.reject(new Error('RTC closed')) }
        });
        async function pump(sequence: number, recipients: readonly string[]) {
            await transport.write({ ...ack, sequence }, recipients);
        }

        await pump(5, ['bob']);
        now = 100;
        await pump(6, ['bob', 'carol']);
        for (now = 200; now < 1000; now += 100) {
            await pump(now, ['bob', 'carol']);
        }
        expect(attempts.map((attempt) => attempt.options?.recipientPeerIds)).toEqual([['bob'], ['carol']]);
        now = 1100;
        await pump(1000, ['bob', 'carol']);
        expect(attempts[2]?.options?.recipientPeerIds).toEqual(['bob', 'carol']);
        const next: TownMatchFrame = { ...frame, sequence: 1001, action: { kind: 'ack', digest: 'b'.repeat(64), proposalSequence: 7 } };
        await transport.write(next, ['bob', 'carol']);
        expect(JSON.parse(attempts[3].wire)).toEqual(next);
        transport.stop();
    });

    it('cannot start a fallback after the owning match stops during an RTC send', async () => {
        const attempts: WsAttempt[] = [];
        const pending = Promise.withResolvers<RallarRoomRealtimeSendResult>();
        const transport = new TownMatchTransport({
            timers: { nowMs: () => 0 },
            messages: recordWs(attempts, unavailableWs),
            realtime: { on: () => () => {}, send: async () => await pending.promise }
        });
        const write = transport.write(frame, ['bob', 'carol']);
        transport.stop();
        pending.resolve(sent);
        await write;
        expect(attempts).toEqual([]);
    });
});
