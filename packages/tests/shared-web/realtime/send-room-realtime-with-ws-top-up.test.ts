import { describe, expect, it } from 'vitest';

import type { RallarMessageHandle, RallarTypedWsSendOptions } from '@shared-web/browser/rallar-core.ts';
import {
    sendRoomRealtimeAndWs,
    sendRoomRealtimeWithWsTopUp,
    type RallarRoomRealtimeJsonSendOptions,
    type RallarRoomRealtimeSendResult,
    type RallarRoomRealtimeTopUpChannels
} from '@shared-web/browser/rallar-realtime.ts';
import type { RtcDataChannelSendResult } from '@shared/webrtc/qrtc-data-channel.ts';

import { createMessageDelivery } from '../messages/test-message-delivery.ts';

interface Frame {
    readonly kind: 'pose';
    readonly x: number;
}

interface RtcAttempt {
    readonly frame: Frame;
    readonly options: RallarRoomRealtimeJsonSendOptions<Frame> | undefined;
}

interface WsAttempt {
    readonly frame: Frame;
    readonly options: RallarTypedWsSendOptions<Frame> | undefined;
}

interface RecordedChannels {
    readonly channels: RallarRoomRealtimeTopUpChannels<Frame>;
    readonly rtc: RtcAttempt[];
    readonly ws: WsAttempt[];
    readonly handle: RallarMessageHandle;
}

const frame: Frame = { kind: 'pose', x: 3 };

function rtcResult(results: Readonly<Record<string, RtcDataChannelSendResult['status']>>): RallarRoomRealtimeSendResult {
    return {
        transport: 'rtc',
        status: 'partial',
        laneId: 'realtime',
        peerIds: Object.keys(results),
        desiredPeerIds: Object.keys(results),
        results: Object.entries(results).map(([peerId, status]) => ({ peerId, laneId: 'realtime', result: { status, bufferedAmount: 0 } }))
    };
}

function recordChannels(sendRtc: () => Promise<RallarRoomRealtimeSendResult>): RecordedChannels {
    const rtc: RtcAttempt[] = [];
    const ws: WsAttempt[] = [];
    const handle = createMessageDelivery('ws', { kind: 'admitted', durable: false, queuedAttempts: 1 }).handle;
    return {
        rtc,
        ws,
        handle,
        channels: {
            realtime: {
                async send(sent, options) {
                    rtc.push({ frame: sent, options });
                    return await sendRtc();
                }
            },
            messages: {
                async sendWs(sent, options) {
                    ws.push({ frame: sent, options });
                    return handle;
                }
            }
        }
    };
}

function send(channels: RallarRoomRealtimeTopUpChannels<Frame>, recipientPeerIds: readonly string[], signal = new AbortController().signal) {
    return sendRoomRealtimeWithWsTopUp(channels, {
        payload: frame,
        recipientPeerIds,
        rtcKey: 'pose:alice',
        rtcMaxAgeMs: 100,
        wsTtlMs: 250,
        wsReliability: 'fast',
        signal
    });
}

function sendBoth(channels: RallarRoomRealtimeTopUpChannels<Frame>, recipientPeerIds: readonly string[], signal = new AbortController().signal) {
    return sendRoomRealtimeAndWs(channels, {
        payload: frame,
        recipientPeerIds,
        rtcKey: 'pose:alice',
        rtcMaxAgeMs: 100,
        wsTtlMs: 250,
        wsReliability: 'fast',
        signal
    });
}

describe('a room realtime send topped up over WS for each recipient RTC did not accept', () => {
    it('sends no WS copy to a recipient whose RTC lane accepted the frame', async () => {
        const recorded = recordChannels(async () => rtcResult({ bob: 'sent', carol: 'queued', dave: 'replaced' }));
        const signal = new AbortController().signal;

        await expect(send(recorded.channels, ['bob', 'carol', 'dave'], signal))
            .resolves.toEqual({ rtcPeerIds: ['bob', 'carol', 'dave'], wsPeerIds: [], ws: undefined });
        expect(recorded.rtc).toEqual([{
            frame,
            options: { key: 'pose:alice', maxAgeMs: 100, waitForReady: false, openTimeoutMs: 0, signal }
        }]);
        expect(recorded.ws).toEqual([]);
    });

    it('sends exactly one WS copy, in the room, to each recipient RTC did not accept', async () => {
        const recorded = recordChannels(async () => rtcResult({ bob: 'sent', carol: 'closed', dave: 'expired' }));

        // erin has no RTC lane at all, as a guest without ICE; carol is named twice.
        await expect(send(recorded.channels, ['bob', 'carol', 'dave', 'erin', 'carol'])).resolves.toEqual({
            rtcPeerIds: ['bob'],
            wsPeerIds: ['carol', 'dave', 'erin'],
            ws: recorded.handle
        });
        expect(recorded.ws).toEqual([{
            frame,
            options: {
                scope: 'room',
                recipientPeerIds: ['carol', 'dave', 'erin'],
                ttlMs: 250,
                reliability: 'fast',
                ack: 'none'
            }
        }]);
    });

    it('addresses no peer the caller did not name, and nobody when it names no recipient', async () => {
        const recorded = recordChannels(async () => rtcResult({ zoe: 'sent', bob: 'closed' }));

        await expect(send(recorded.channels, ['bob'])).resolves.toEqual({ rtcPeerIds: [], wsPeerIds: ['bob'], ws: recorded.handle });
        expect(recorded.ws.map((attempt) => attempt.options?.recipientPeerIds)).toEqual([['bob']]);

        const idle = recordChannels(async () => rtcResult({ zoe: 'sent' }));
        await expect(send(idle.channels, [])).resolves.toEqual({ rtcPeerIds: [], wsPeerIds: [], ws: undefined });
        expect(idle.rtc).toEqual([]);
        expect(idle.ws).toEqual([]);
    });

    it('tops up every recipient over WS when the RTC send fails', async () => {
        const recorded = recordChannels(async () => {
            throw new Error('RTC closed');
        });

        await expect(send(recorded.channels, ['bob', 'carol']))
            .resolves.toEqual({ rtcPeerIds: [], wsPeerIds: ['bob', 'carol'], ws: recorded.handle });
        expect(recorded.ws.map((attempt) => attempt.options?.recipientPeerIds)).toEqual([['bob', 'carol']]);
    });

    it('starts no WS copy once its signal aborts during the RTC send', async () => {
        const pending = Promise.withResolvers<RallarRoomRealtimeSendResult>();
        const recorded = recordChannels(async () => await pending.promise);
        const lifetime = new AbortController();

        const sending = send(recorded.channels, ['bob', 'carol'], lifetime.signal);
        lifetime.abort();
        pending.resolve(rtcResult({ bob: 'sent' }));

        await expect(sending).resolves.toEqual({ rtcPeerIds: ['bob'], wsPeerIds: [], ws: undefined });
        expect(recorded.ws).toEqual([]);
    });

    it('refuses a WS lifetime of 0 before either copy goes out', async () => {
        const recorded = recordChannels(async () => rtcResult({ bob: 'sent' }));

        const refused = sendRoomRealtimeWithWsTopUp(recorded.channels, {
            payload: frame,
            recipientPeerIds: ['bob', 'carol'],
            rtcKey: 'pose:alice',
            rtcMaxAgeMs: 100,
            wsTtlMs: 0,
            wsReliability: 'fast',
            signal: new AbortController().signal
        });

        await expect(refused).rejects.toMatchObject({
            name: 'RallarValidationError',
            issues: [{ path: '$.wsTtlMs', code: 'expires-at-once' }]
        });
        expect([recorded.rtc, recorded.ws]).toEqual([[], []]);
    });

    it('passes a refused WS copy to the caller', async () => {
        const recorded = recordChannels(async () => rtcResult({}));
        const refusing: RallarRoomRealtimeTopUpChannels<Frame> = {
            realtime: recorded.channels.realtime,
            messages: {
                async sendWs() {
                    throw new Error('WS unavailable');
                }
            }
        };

        await expect(send(refusing, ['bob'])).rejects.toThrow('WS unavailable');
    });
});

describe('a room realtime send that goes over RTC and WS at once', () => {
    it('sends the WS copy to every recipient, also to those whose RTC lane accepted the frame', async () => {
        const recorded = recordChannels(async () => rtcResult({ bob: 'sent', zoe: 'sent' }));
        const signal = new AbortController().signal;

        await expect(sendBoth(recorded.channels, ['bob', 'carol', 'bob'], signal)).resolves.toBe(recorded.handle);
        expect(recorded.rtc).toEqual([{
            frame,
            options: { key: 'pose:alice', maxAgeMs: 100, waitForReady: false, openTimeoutMs: 0, signal }
        }]);
        expect(recorded.ws).toEqual([{
            frame,
            options: { scope: 'room', recipientPeerIds: ['bob', 'carol'], ttlMs: 250, reliability: 'fast', ack: 'none' }
        }]);
    });

    it('answers with the WS copy while the RTC send has not settled', async () => {
        const recorded = recordChannels(() => new Promise(() => {}));
        await expect(sendBoth(recorded.channels, ['bob'])).resolves.toBe(recorded.handle);
    });

    it('sends the WS copy when the RTC send fails', async () => {
        const recorded = recordChannels(async () => {
            throw new Error('RTC closed');
        });
        await expect(sendBoth(recorded.channels, ['bob'])).resolves.toBe(recorded.handle);
    });

    it('offers the RTC copy and passes the failure to the caller when WS refuses', async () => {
        const recorded = recordChannels(async () => rtcResult({ bob: 'sent' }));
        const refusing: RallarRoomRealtimeTopUpChannels<Frame> = {
            realtime: recorded.channels.realtime,
            messages: { sendWs: () => Promise.reject(new Error('WS unavailable')) }
        };
        await expect(sendBoth(refusing, ['bob'])).rejects.toThrow('WS unavailable');
        expect(recorded.rtc).toHaveLength(1);
    });

    it('sends nothing without a recipient, once aborted, or with a WS lifetime of 0', async () => {
        const recorded = recordChannels(async () => rtcResult({ bob: 'sent' }));
        await expect(sendBoth(recorded.channels, [])).resolves.toBeUndefined();
        await expect(sendBoth(recorded.channels, ['bob'], AbortSignal.abort())).resolves.toBeUndefined();
        await expect(sendRoomRealtimeAndWs(recorded.channels, {
            payload: frame,
            recipientPeerIds: ['bob'],
            rtcKey: 'pose:alice',
            rtcMaxAgeMs: 100,
            wsTtlMs: 0,
            wsReliability: 'fast',
            signal: new AbortController().signal
        })).rejects.toMatchObject({ issues: [{ path: '$.wsTtlMs', code: 'expires-at-once' }] });
        expect([recorded.rtc, recorded.ws]).toEqual([[], []]);
    });
});
