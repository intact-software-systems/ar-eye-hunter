import { WebRtcHeartbeatService, type PingResult } from '@shared/services/web-rtc-heartbeat-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    type SimulatedNativeRtcDataChannel
} from './native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from './ungated-test-peer-admission.ts';

/** The channel's default high watermark: from here on it drops a new send. */
const FULL_CHANNEL_BYTES = 64 * 1024;

interface HeartbeatRuntime {
    readonly service: WebRtcHeartbeatService;
    readonly channel: SimulatedNativeRtcDataChannel;
    readonly reports: PingResult[];
    readonly missedPeers: string[];
    startReporting(): void;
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

    it.each([
        // Less than 10 ms away from the reported 20 ms.
        { answers: [20, 20, 20, 29, 29, 21], reports: [20, 20, 20, 21] },
        // Less than a quarter away from the reported 200 ms.
        { answers: [200, 200, 200, 249, 249, 201], reports: [200, 200, 200, 201] }
    ])('reports the first three answers and then every third while they stay alike: $answers', async (steady) => {
        const runtime = await createHeartbeatRuntime(5);
        await answerEach(runtime, steady.answers);
        expect(toRoundTrips(runtime)).toEqual(steady.reports);
        expect(runtime.reports.map(({ version }) => version)).toEqual([2, 3, 4, 5]);
    });

    it.each([
        { change: 'slower', changed: [50, 51] },
        { change: 'faster', changed: [30, 29] }
    ])('reports a $change round trip at the second answer in a row that shows it', async ({ changed }) => {
        const runtime = await createHeartbeatRuntime(5);
        await answerEach(runtime, [40, 40, 40, changed[0]]);
        expect(toRoundTrips(runtime)).toEqual([40, 40, 40]);
        await answerEach(runtime, [changed[1]]);
        expect(toRoundTrips(runtime)).toEqual([40, 40, 40, changed[1]]);
    });

    it('does not take two changed answers with an unchanged one between them for a change', async () => {
        const runtime = await createHeartbeatRuntime(5);
        await answerEach(runtime, [40, 40, 40]);
        for (const lateRttMs of [90, 40, 90]) {
            await receiveAnswer(runtime, lateRttMs);
        }
        expect(toRoundTrips(runtime)).toEqual([40, 40, 40]);
    });

    it('reports the next answer once three pings went out since the last report, answered or not', async () => {
        const runtime = await createHeartbeatRuntime(5);
        await answerEach(runtime, [40, 40, 40]);
        await vi.advanceTimersByTimeAsync(10);
        await answerEach(runtime, [41]);
        expect(toRoundTrips(runtime)).toEqual([40, 40, 40, 41]);
    });

    it('reports the first answer again after reporting was stopped and started', async () => {
        const runtime = await createHeartbeatRuntime(5);
        await answerEach(runtime, [40, 40, 40]);
        runtime.service.stopReporting();
        runtime.startReporting();
        await answerEach(runtime, [41]);
        expect(toRoundTrips(runtime)).toEqual([40, 40, 40, 41]);
    });

    it('reports a round trip under half a millisecond as 1 ms, the least that the server accepts', async () => {
        const runtime = await createHeartbeatRuntime(5);
        await answerEach(runtime, [0.3]);
        expect(toRoundTrips(runtime)).toEqual([1]);
    });

    it('counts an answer that is not reported as an answer', async () => {
        const runtime = await createHeartbeatRuntime(2);
        await answerEach(runtime, Array.from({ length: 9 }, () => 40));
        expect(runtime.reports).toHaveLength(5);
        expect(runtime.missedPeers).toEqual([]);
    });

    it('reports a missing peer after exactly the configured unanswered ping threshold', async () => {
        const runtime = await createHeartbeatRuntime(2);
        await vi.advanceTimersByTimeAsync(10);
        expect(runtime.channel.sent).toHaveLength(2);
        expect(runtime.missedPeers).toEqual([]);
        await vi.advanceTimersByTimeAsync(5);
        expect(runtime.missedPeers).toEqual(['peer-1']);
    });

    it('goes on pinging a silent peer, reports each silence once and reports the pong that ends it', async () => {
        const runtime = await createHeartbeatRuntime(5);
        await answerEach(runtime, [40, 40, 40]);
        await vi.advanceTimersByTimeAsync(50);
        expect(runtime.channel.sent).toHaveLength(13);
        expect(runtime.missedPeers).toEqual(['peer-1']);

        await receiveAnswer(runtime, 41);
        expect(toRoundTrips(runtime)).toEqual([40, 40, 40, 41]);

        await vi.advanceTimersByTimeAsync(50);
        expect(runtime.missedPeers).toEqual(['peer-1', 'peer-1']);
    });

    it('measures again once a channel that was full and dropped every ping has room', async () => {
        const runtime = await createHeartbeatRuntime(5);
        runtime.channel.bufferedAmount = FULL_CHANNEL_BYTES;
        await vi.advanceTimersByTimeAsync(50);
        expect(runtime.channel.sent).toEqual([]);

        runtime.channel.bufferedAmount = 0;
        await answerEach(runtime, [40]);
        expect(runtime.channel.sent).toHaveLength(1);
        expect(toRoundTrips(runtime)).toEqual([40]);
    });

    it.each<{ end: string; endPings: (runtime: HeartbeatRuntime) => void | Promise<void>; }>([
        { end: 'the channel closes', endPings: ({ channel }) => channel.close() },
        { end: 'reporting stops', endPings: ({ service }) => service.stopReporting() },
        { end: 'the service stops', endPings: ({ service }) => service.stop() }
    ])('ends the pings to a silent peer when $end', async ({ endPings }) => {
        const runtime = await createHeartbeatRuntime(2);
        await vi.advanceTimersByTimeAsync(20);
        const sentInSilence = [...runtime.channel.sent];
        await endPings(runtime);
        await vi.advanceTimersByTimeAsync(50);
        expect(runtime.channel.sent).toEqual(sentInSilence);
        expect(runtime.missedPeers).toEqual(['peer-1']);
        expect(vi.getTimerCount()).toBe(0);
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

async function answerEach(runtime: HeartbeatRuntime, rttsMs: readonly number[]): Promise<void> {
    for (const rttMs of rttsMs) {
        await vi.advanceTimersByTimeAsync(5);
        await receiveAnswer(runtime, rttMs);
    }
}

async function receiveAnswer({ channel }: HeartbeatRuntime, rttMs: number): Promise<void> {
    vi.spyOn(performance, 'now').mockReturnValue(1_000 + rttMs);
    await channel.receive('{"type":"ping","pingType":"pong","ts":1000}');
}

function toRoundTrips({ reports }: HeartbeatRuntime): number[] {
    return reports.map(({ rttMsecs }) => rttMsecs);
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
    const startReporting = (): void =>
        service.start({
            onHeartbeat: async (report) => {
                reports.push(report);
            },
            onMissedHeartbeat: async (peerId) => {
                missedPeers.push(peerId);
            }
        });
    startReporting();
    return { service, channel, reports, missedPeers, startReporting };
}
