import type { BlackBoxRallarEvent } from '@shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-runtime.ts';
import { afterEach, expect, it, vi } from 'vitest';

import { EndurancePage } from '../../../scripts/hosted-rallar/mixed-rtc/endurance/endurance-page.ts';
import { observeSelectedPairs } from '../../../scripts/hosted-rallar/mixed-rtc/observe-selected-pairs.ts';

const roomRef = { applicationId: 'rallar-server', workspaceId: 'default', groupId: 'run-1' };
const acceptedLayoutIdentity = { groupRevision: 3, presenceRevision: 2, version: 1, state: 'active' };
const rtc = {
    state: 'open',
    laneId: 'realtime',
    desiredPeerIds: ['other'],
    readyPeerIds: ['other'],
    acceptedLayoutIdentity
};

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

async function openPage() {
    const document = Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => true });
    vi.stubGlobal('document', document);
    const waitForRoom = vi.fn(async () => ({ roomRef, rtc }));
    const send = vi.fn(async () => ({
        status: 'sent',
        connection: 'absenceRtc',
        roomRef,
        roomId: roomRef.groupId,
        laneId: 'realtime',
        transport: 'realtime',
        peerIds: ['other'],
        selection: { source: 'room-ready', room: rtc },
        results: [{ peerId: 'other', laneId: 'realtime', result: { status: 'sent' } }]
    }));
    const runtime = {
        waitForRoom,
        send,
        health: vi.fn(async () => ({ session: { sessionId: 'self' }, connected: true, roomRef, connection: 'absenceRtc', transport: 'realtime' }))
    };
    vi.stubGlobal('window', Object.assign(new EventTarget(), { __blackBoxRallar: runtime }));
    const page = new EndurancePage(
        {
            addInitScript: evaluate,
            evaluate
        },
        'run-1',
        'github-01'
    );
    await page.install();
    const forwarded: BlackBoxRallarEvent[] = [];
    window.__blackBoxRallarEmit = (event) => {
        forwarded.push(event);
    };
    return { page, document, waitForRoom, send, forwarded, health: runtime.health };
}

async function evaluate<T, A>(fn: (arg: A) => T | Promise<T>, arg: A): Promise<T> {
    return await fn(arg);
}

it('observes readiness without reconnecting and refuses changed send selections', async () => {
    const { page, waitForRoom, send } = await openPage();
    const { observation } = await page.read();
    expect(waitForRoom).toHaveBeenCalledWith(expect.objectContaining({ connect: false }));
    if (!observation) {
        throw new Error('Missing room observation');
    }
    expect(await page.send(1, observation)).toBe(true);
    send.mockResolvedValueOnce({ ...await send(), peerIds: ['wrong'] });
    expect(await page.send(2, observation)).toBe(false);
    waitForRoom.mockResolvedValueOnce({ roomRef: { ...roomRef, groupId: 'other' }, rtc });
    expect((await page.read()).observation).toBeUndefined();
});

it('tracks page suspension and preserves scoped duplicate receipts without suppressing the event bridge', async () => {
    const { page, document, forwarded } = await openPage();
    await page.read();
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    const event = {
        kind: 'message',
        topic: 'rallar.browser.realtime.message',
        connection: 'absenceRtc',
        transport: 'realtime',
        laneId: 'realtime',
        roomRef,
        roomId: 'run-1',
        peerId: 'self',
        remotePeerId: 'other',
        atEpochMs: 1,
        data: { topic: 'mixed-rtc.endurance', runId: 'run-1', round: 1, sender: 'other' }
    } as const;
    const traffic = [
        event,
        { ...event, roomRef: { ...roomRef, workspaceId: 'foreign' } },
        { ...event, remotePeerId: 'foreign' },
        event
    ];
    for (const message of traffic) {
        window.__blackBoxRallarEmit?.(message);
    }
    expect(forwarded).toEqual(traffic);
    expect(await page.receipts(1)).toEqual(['other', 'other']);
    expect(await page.receipts(2)).toEqual([]);
    const { lifecycle, observation } = await page.read();
    expect(observation?.visible).toBe(false);
    expect(lifecycle.events).toContainEqual(expect.objectContaining({ kind: 'visibilitychange', visible: false }));
});

it('keeps the last lifecycle and diagnostic evidence when a hidden page loses its clock', async () => {
    const { page, document, health, waitForRoom } = await openPage();
    document.visibilityState = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    window.__blackBoxRallarEmit?.({ kind: 'diagnostic', topic: 'rallar.browser.server_clock.renewal_failed', atEpochMs: 1 });
    health.mockRejectedValueOnce(new Error('private health details'));
    waitForRoom.mockRejectedValueOnce(new Error('private wait details'));
    for (const read of [await page.read(), await page.read()]) {
        expect(read.observation).toBeUndefined();
        expect(read.counters.clockFailures).toBe(1);
        expect(read.lifecycle.events.at(-1)).toMatchObject({ kind: 'visibilitychange', visible: false });
    }
});

class Candidate {
    connectionState = 'connected';
    local = { candidateType: 'relay' };
    async getStats() {
        return new Map<string, object>([
            ['transport', { type: 'transport', selectedCandidatePairId: 'pair' }],
            ['pair', { state: 'succeeded', localCandidateId: 'local', remoteCandidateId: 'remote', currentRoundTripTime: 0.02 }],
            ['local', this.local],
            ['remote', { candidateType: 'host' }]
        ]);
    }
}

function openPeer() {
    vi.useFakeTimers();
    Reflect.set(window, 'RTCPeerConnection', Candidate);
    observeSelectedPairs();
    return new window.RTCPeerConnection();
}

it('follows a changing route beyond 2500 ticks and expires the last sample after silence', async () => {
    const { page } = await openPage();
    const peer = openPeer();
    await vi.advanceTimersByTimeAsync(500000);
    expect((await page.read()).counters.route).toBe('TURN');
    Reflect.set(peer, 'local', { candidateType: 'host' });
    await vi.advanceTimersByTimeAsync(400);
    expect((await page.read()).counters).toMatchObject({ route: 'direct', iceRttMs: 20 });
    Reflect.set(peer, 'connectionState', 'closed');
    await vi.advanceTimersByTimeAsync(3000);
    expect((await page.read()).counters).toMatchObject({ route: 'unknown', iceRttMs: undefined });
});

it('does not retain the previous ICE route after disconnect', async () => {
    const { page, health } = await openPage();
    openPeer();
    await vi.advanceTimersByTimeAsync(400);
    expect((await page.read()).counters.route).toBe('TURN');
    health.mockResolvedValueOnce({ ...await health(), connected: false });
    expect((await page.read()).counters.route).toBe('unknown');
});

it('keeps the bounded original sample history for ordinary qualification', async () => {
    vi.stubGlobal('window', new EventTarget());
    openPeer();
    await vi.advanceTimersByTimeAsync(500400);
    expect(Reflect.get(window, 'mixedRtcSamples')).toHaveLength(2500);
    expect(vi.getTimerCount()).toBe(0);
});

it.each([
    { connection: 'foreign' },
    { roomRef: { ...roomRef, workspaceId: 'foreign' } },
    { laneId: 'foreign' },
    { results: ['sent', 'closed'].map((status) => ({ peerId: 'other', laneId: 'realtime', result: { status } })) }
])('refuses conflicting send evidence %j', async (change) => {
    const { page, send } = await openPage();
    const { observation } = await page.read();
    if (!observation) {
        throw new Error('Missing room observation');
    }
    send.mockResolvedValueOnce({ ...await send(), ...change });
    expect(await page.send(1, observation)).toBe(false);
});

it('counts scoped lifecycle and signal applications without counting other stages or ALM types', async () => {
    const { page } = await openPage();
    const lifecycle = {
        kind: 'diagnostic',
        topic: 'rallar.browser.rtc.lifecycle',
        atEpochMs: 1,
        roomRef,
        connection: 'absenceRtc',
        transport: 'realtime'
    } as const;
    for (const kind of ['peer-created', 'peer-established', 'peer-deleted', 'lane-open', 'lane-close']) {
        window.__blackBoxRallarEmit?.({ ...lifecycle, data: { kind, laneId: 'realtime' } });
    }
    window.__blackBoxRallarEmit?.({ ...lifecycle, data: { kind: 'lane-open', laneId: 'reliable' } });
    window.__blackBoxRallarEmit?.({ ...lifecycle, roomRef: { ...roomRef, groupId: 'foreign' }, data: { kind: 'peer-created' } });
    const signal = { kind: 'diagnostic', topic: 'rallar.browser.rtc.signaling_diagnostics', atEpochMs: 2 } as const;
    for (const signalType of ['Offer', 'Answer', 'IceCandidate']) {
        for (const disposition of ['application-started', 'application-returned']) {
            window.__blackBoxRallarEmit?.({ ...signal, data: { kind: 'native-signal-decision', signalType, disposition } });
        }
    }
    for (const typeId of ['client-state.event', 'rtc-signaling']) {
        const outbound = { ...signal, topic: 'rallar.browser.alm.outbound_diagnostics' };
        const inbound = { ...signal, topic: 'rallar.browser.alm.inbound_diagnostics' };
        window.__blackBoxRallarEmit?.({ ...outbound, data: { typeId, kind: 'commit-phases', origin: 'send', commitOutcome: 'committed' } });
        window.__blackBoxRallarEmit?.({ ...inbound, data: { typeId, kind: 'admission-outcome', outcome: 'committed', reason: 'admitted' } });
        for (const outcome of ['returned', 'not-invoked']) {
            window.__blackBoxRallarEmit?.({ ...inbound, data: { typeId, kind: 'consumer-invocation', outcome } });
        }
    }
    expect((await page.read()).counters).toMatchObject({
        peersCreated: 1,
        peersEstablished: 1,
        peersDeleted: 1,
        lanesOpened: 1,
        lanesClosed: 1,
        offersStarted: 1,
        answersStarted: 1,
        candidatesStarted: 1,
        signaling: 6,
        signalCommits: 1,
        signalAdmissions: 1,
        signalReturns: 1
    });
});
