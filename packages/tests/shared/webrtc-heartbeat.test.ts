import { WebRtcHeartbeatService, type PingResult } from '@shared/services/web-rtc-heartbeat-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    type SimulatedNativeRtcDataChannel
} from './native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from './ungated-test-peer-admission.ts';

/** The channel's own policy drops a new send from here on. */
const FULL_CHANNEL_BYTES = 64 * 1024;

interface HeartbeatRuntime {
    readonly service: WebRtcHeartbeatService;
    readonly channel: SimulatedNativeRtcDataChannel;
    readonly reports: PingResult[];
    readonly missedPeers: string[];
}

describe('WebRtcHeartbeatService', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('sends pings, responds to remote pings and resets the missed count on a measured pong', async () => {
        const runtime = await createHeartbeatRuntime(3);
        let now = 1_000;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        await vi.advanceTimersByTimeAsync(5);
        expect(runtime.channel.sent).toEqual(['{"type":"ping","pingType":"ping","ts":1000}']);

        await runtime.channel.receive('{"type":"ping","pingType":"ping","ts":123}');
        expect(runtime.channel.sent[1]).toBe('{"type":"ping","pingType":"pong","ts":123}');
        now = 1_042;
        await runtime.channel.receive('{"type":"ping","pingType":"pong","ts":1000}');
        expect(runtime.reports).toEqual([{ peerSessionId: 'peer-1', rttMsecs: 42, version: 2 }]);

        await vi.advanceTimersByTimeAsync(15);
        expect(runtime.missedPeers).toEqual([]);
        await vi.advanceTimersByTimeAsync(5);
        expect(runtime.missedPeers).toEqual(['peer-1']);
    });

    it('reports a missing peer after exactly the configured unanswered ping threshold', async () => {
        const runtime = await createHeartbeatRuntime(2);
        await vi.advanceTimersByTimeAsync(10);
        expect(runtime.channel.sent).toHaveLength(2);
        expect(runtime.missedPeers).toEqual([]);
        await vi.advanceTimersByTimeAsync(5);
        expect(runtime.missedPeers).toEqual(['peer-1']);
    });

    it('goes on pinging a silent peer, reports each silence once, and ends it with the next pong', async () => {
        const runtime = await createHeartbeatRuntime(2);
        await vi.advanceTimersByTimeAsync(50);
        expect(runtime.channel.sent).toHaveLength(10);
        expect(runtime.missedPeers).toEqual(['peer-1']);

        await runtime.channel.receive(toPong(runtime.channel.sent.at(-1)));
        expect(runtime.reports).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(15);
        expect(runtime.missedPeers).toEqual(['peer-1', 'peer-1']);
    });

    it('measures again once a channel that dropped every ping has room', async () => {
        const runtime = await createHeartbeatRuntime(2);
        runtime.channel.bufferedAmount = FULL_CHANNEL_BYTES;
        await vi.advanceTimersByTimeAsync(50);
        expect(runtime.channel.sent).toEqual([]);

        runtime.channel.bufferedAmount = 0;
        await vi.advanceTimersByTimeAsync(5);
        await runtime.channel.receive(toPong(runtime.channel.sent.at(-1)));
        expect(runtime.reports).toHaveLength(1);
    });

    it('measures each late pong against its own ping, the newest pong last', async () => {
        const runtime = await createHeartbeatRuntime(2);
        let now = 1_000;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        await vi.advanceTimersByTimeAsync(5);
        now = 6_000;
        await vi.advanceTimersByTimeAsync(5);
        now = 6_100;
        for (const ping of [...runtime.channel.sent]) {
            await runtime.channel.receive(toPong(ping));
        }
        expect(runtime.reports.map(({ rttMsecs }) => rttMsecs)).toEqual([5_100, 100]);
        expect(runtime.reports[1]!.version).toBeGreaterThan(runtime.reports[0]!.version);
    });

    it('stops reporting when the native data channel closes', async () => {
        const runtime = await createHeartbeatRuntime(2);
        await vi.advanceTimersByTimeAsync(5);
        const sentBeforeClose = [...runtime.channel.sent];
        await runtime.channel.close();
        await vi.advanceTimersByTimeAsync(50);
        expect(runtime.channel.sent).toEqual(sentBeforeClose);
        expect(runtime.missedPeers).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('stops periodic pings and incoming pong responses when explicitly stopped', async () => {
        const runtime = await createHeartbeatRuntime(2);
        runtime.service.stop();
        await runtime.channel.receive('{"type":"ping","pingType":"ping","ts":123}');
        await vi.advanceTimersByTimeAsync(50);
        expect(runtime.channel.sent).toEqual([]);
        expect(runtime.reports).toEqual([]);
        expect(runtime.missedPeers).toEqual([]);
        expect(vi.getTimerCount()).toBe(0);
    });
});

function toPong(ping: unknown): string {
    return String(ping).replace('"pingType":"ping"', '"pingType":"pong"');
}

async function createHeartbeatRuntime(maxMissedPings: number): Promise<HeartbeatRuntime> {
    vi.useFakeTimers();
    const native = installNativeRtcRuntime();
    const fixture = createNativeRtcConnectionFixture(
        {
            sessionId: 'self',
            token: 'fixture-token',

            iceCandidates: { iceServers: [], expiresAtEpochMs: 60_000 },
            dataChannelName: 'heartbeat',
            rtcSignalingTopicId: 'rtc'
        },
        native,
        { faultPort: createPassThroughTransportFaultPort(), peerAdmission: UNGATED_TEST_PEER_ADMISSION }
    );
    const connected = fixture.service.ensurePeerConnectionStarted('peer-1', true);
    if (!connected.right) {
        throw new Error('Heartbeat fixture failed to establish its peer');
    }
    const nativePeer = fixture.nativePeer('peer-1');
    nativePeer.setConnected();
    const channel = nativePeer.channels[0];
    if (!channel) {
        throw new Error('Heartbeat fixture has no native data channel');
    }
    await channel.open();
    const reports: PingResult[] = [];
    const missedPeers: string[] = [];
    const service = new WebRtcHeartbeatService({
        sessionId: 'self',
        peerSessionId: 'peer-1',
        channel: connected.right.peer.channel,
        maxMissedPings,
        pingFrequencyMsecs: 5
    });
    onTestFinished(() => {
        service.stop();
        fixture.dispose();
        native.dispose();
    });
    service.start({
        onHeartbeat: async (report) => {
            reports.push(report);
        },
        onMissedHeartbeat: async (peerId) => {
            missedPeers.push(peerId);
        }
    });
    return { service, channel, reports, missedPeers };
}
