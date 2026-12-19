import { afterEach, describe, expect, it, onTestFinished, vi, type MockInstance } from 'vitest';

import type { OverlayInfo } from '@shared/api/api-config.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    DEFAULT_WEB_RTC_PEER_CONNECTION_ATTEMPT_BUDGET_POLICY,
    DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY,
    type WebRtcConnectionService
} from '@shared/services/web-rtc-connection-service.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';
import { QRtcSignalingAdmissionError } from '@shared/webrtc/qrtc-signaling-admission.ts';
import type { QRtcSignalingMessage } from '@shared/webrtc/qrtc-signaling-contracts.ts';

import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime,
    SimulatedNativeRtcPeerConnection,
    type NativeRtcConnectionFixture,
    type NativeRtcRuntime
} from '../native-rtc-connection-fixture.ts';
import { UNGATED_TEST_PEER_ADMISSION } from '../ungated-test-peer-admission.ts';
import {
    acceptActiveLayoutGroup,
    createGroupSnapshot,
    createTestGroupPeerLedger
} from '../web-rtc-group-manager-test-fixture.ts';

// Chromium's refusal of the offerer's own description in run 50354920816 (sendLocalOffer's setLocalDescription).
const CHROMIUM_NO_IDENTITY_REFUSAL = 'Failed to execute \'setLocalDescription\' on \'RTCPeerConnection\': ' +
    'Failed to set local offer sdp: Failed to apply the description for m= section with mid=\'0\': ' +
    'Fingerprint provided but no identity available.';

// The room readiness wait that timed out was 30 s, and the stranded peer was created 0.9 s into it.
const RENEGOTIATION_BOUND_MS = 5_000;

// 'a-self' > '0-peer': this side is impolite, so it is the default initiator, as the sender was.
const IMPOLITE_ROOM = { selfId: 'a-self', peerId: '0-peer' } as const;

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

interface PeerLifecycleRecord {
    readonly kind: 'created' | 'deleted' | 'timeout' | 'exhausted';
    readonly peerId: string;
    readonly atEpochMs: number;
    readonly native: RTCPeerConnection | undefined;
    /** The service's in-flight setups when the record was made. */
    readonly inFlightPeerIds: readonly string[];
}

interface RefusedOfferRoom {
    readonly fixture: NativeRtcConnectionFixture;
    readonly nativeRuntime: NativeRtcRuntime;
    readonly manager: WebRtcGroupManager;
    readonly acceptedOverlayCache: LatestRepository<string, OverlayInfo>;
    readonly failures: readonly QRtcPeerConnection.SignalingFailure[];
    readonly lifecycle: readonly PeerLifecycleRecord[];
    /** The signaling state of the failing hop's native connection when its failure was reported. */
    readonly failedSignalingStates: readonly RTCSignalingState[];
}

/** The browser's service policies (initialise-browser-rtc-runtime.ts), so the 30 s establishment timeout is armed. */
function createBrowserPolicyInput(sessionId: string): WebRtcConnectionService.InputDto {
    return {
        sessionId,
        token: 'fixture-token',
        iceCandidates: { iceServers: [], expiresAtEpochMs: Date.now() + 600_000 },
        dataChannelName: 'rtc-data-channel',
        rtcSignalingTopicId: 'rtc',
        peerEstablishmentTimeout: { ...DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY, enabled: true },
        peerConnectionAttemptBudget: { ...DEFAULT_WEB_RTC_PEER_CONNECTION_ATTEMPT_BUDGET_POLICY, enabled: true }
    };
}

/** One two-member room under the browser's policies, reconciled until this side dialed the other member. */
async function createRefusedOfferRoom(room: { readonly selfId: string; readonly peerId: string; }): Promise<RefusedOfferRoom> {
    const nativeRuntime = installNativeRtcRuntime();
    const fixture = createNativeRtcConnectionFixture(createBrowserPolicyInput(room.selfId), nativeRuntime, {
        faultPort: createPassThroughTransportFaultPort(),
        peerAdmission: UNGATED_TEST_PEER_ADMISSION
    });
    await fixture.service.connectSignaler();
    const groupCache = new LatestRepository<string, GroupSnapshot>();
    const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
    const manager = new WebRtcGroupManager(
        fixture.service,
        createTestGroupPeerLedger(room.selfId, { groupCache, acceptedOverlayCache }, { overlayTransitionGraceMs: 0 }),
        { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {}, timers: createDefaultTimers() }
    );
    manager.startReconcileWakes();
    // Wakes stop before the native runtime is torn down, so teardown cannot redial.
    onTestFinished(() => {
        manager.stopReconcileWakes();
        fixture.dispose();
        nativeRuntime.dispose();
    });
    const failures: QRtcPeerConnection.SignalingFailure[] = [];
    const failedSignalingStates: RTCSignalingState[] = [];
    const lifecycle: PeerLifecycleRecord[] = [];
    const record = (kind: PeerLifecycleRecord['kind'], peer: { readonly peerId: string; }, native?: RTCPeerConnection) =>
        lifecycle.push({
            kind,
            peerId: peer.peerId,
            atEpochMs: Date.now(),
            native,
            inFlightPeerIds: fixture.service.inFlightPeerIds()
        });
    fixture.service.onRtcPeerLifecycleDo('refused-offer-observer', {
        onCreated: (peer) => record('created', peer, peer.connection.status.pc),
        onDeleted: (peer) => record('deleted', peer),
        onConnectTimeout: (peer) => record('timeout', peer, peer.connection.status.pc),
        onConnectExhausted: (event) => record('exhausted', event),
        onSignalingFailed: (peer, failure) => {
            failures.push(failure);
            failedSignalingStates.push(peer.connection.status.pc?.signalingState ?? 'closed');
        }
    });
    await acceptActiveLayoutGroup(
        manager,
        acceptedOverlayCache,
        createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: [room.selfId, room.peerId] })
    );
    return { fixture, nativeRuntime, manager, acceptedOverlayCache, failures, lifecycle, failedSignalingStates };
}

async function fireNegotiationNeeded(native: SimulatedNativeRtcPeerConnection): Promise<void> {
    await native.onnegotiationneeded?.call(native, new Event('negotiationneeded'));
}

function offersTo(fixture: NativeRtcConnectionFixture, peerId: string): readonly QRtcSignalingMessage[] {
    return fixture.sentSignals.filter((signal) => signal.signalType === 'Offer' && signal.toId === peerId);
}

describe('a local offer the browser refuses', () => {
    it('is followed by another attempt for the desired peer well inside the room readiness budget', async () => {
        vi.useFakeTimers();
        const { fixture, nativeRuntime, manager, failures, failedSignalingStates } = await createRefusedOfferRoom(
            IMPOLITE_ROOM
        );
        const stranded = fixture.nativePeer('0-peer');
        expect(stranded.channels.map((channel) => channel.label)).toEqual(['rtc-data-channel']);
        vi.spyOn(stranded, 'setLocalDescription').mockRejectedValueOnce(
            new DOMException(CHROMIUM_NO_IDENTITY_REFUSAL, 'OperationError')
        );
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await fireNegotiationNeeded(stranded);

        // The refusal is reported and leaves the native connection with no local description.
        expect(failures).toMatchObject([{
            peerSessionId: '0-peer',
            signalType: 'Offer',
            admission: { outcome: 'never-admitted' },
            error: { message: CHROMIUM_NO_IDENTITY_REFUSAL }
        }]);
        expect(failedSignalingStates).toEqual(['stable']);
        expect(stranded.localDescription).toBeNull();
        expect(offersTo(fixture, '0-peer')).toEqual([]);

        await vi.advanceTimersByTimeAsync(RENEGOTIATION_BOUND_MS);
        await manager.whenReconciled();

        // Another attempt: the peer was dialled on a new native connection, which offers to it.
        const currentNative = fixture.service.readPeer('0-peer')?.connection.status.pc;
        const attempt = {
            peerStillOnStrandedConnection: currentNative === stranded,
            strandedConnectionState: stranded.connectionState,
            nativeConnectionsCreated: nativeRuntime.createdConnections.length
        };
        expect(attempt, `no further attempt within ${RENEGOTIATION_BOUND_MS} ms`).toEqual({
            peerStillOnStrandedConnection: false,
            strandedConnectionState: 'closed',
            nativeConnectionsCreated: 2
        });
        const replacement = fixture.nativePeer('0-peer');
        expect(replacement.channels.map((channel) => channel.label)).toEqual(['rtc-data-channel']);
        await fireNegotiationNeeded(replacement);
        expect(offersTo(fixture, '0-peer')).toMatchObject([{ payload: { description: { type: 'offer' } } }]);
    });

    it('releases the stranded setup once, and only its replacement is dialled, watched and counted', async () => {
        vi.useFakeTimers();
        const { fixture, nativeRuntime, manager, lifecycle } = await createRefusedOfferRoom(IMPOLITE_ROOM);
        const stranded = fixture.nativePeer('0-peer');
        vi.spyOn(stranded, 'setLocalDescription').mockRejectedValueOnce(
            new DOMException(CHROMIUM_NO_IDENTITY_REFUSAL, 'OperationError')
        );

        await fireNegotiationNeeded(stranded);
        await manager.whenReconciled();

        const replacement = fixture.nativePeer('0-peer');
        expect(lifecycle.map(({ kind, native, inFlightPeerIds }) => ({ kind, native, inFlightPeerIds }))).toEqual([
            { kind: 'created', native: stranded, inFlightPeerIds: ['0-peer'] },
            // The edge-setup slot is free when the deletion wakes the reconciler.
            { kind: 'deleted', native: undefined, inFlightPeerIds: [] },
            { kind: 'created', native: replacement, inFlightPeerIds: ['0-peer'] }
        ]);
        expect(stranded.connectionState).toBe('closed');
        expect(nativeRuntime.createdConnections).toEqual([stranded, replacement]);
        // The released attempt stays spent.
        expect(fixture.service.peerConnectionAttemptDiagnostics('0-peer')).toMatchObject({ attempts: 2 });

        replacement.setConnected();
        await vi.advanceTimersByTimeAsync(5 * DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY.timeoutMs);
        await manager.whenReconciled();

        // No timer of the stranded setup fires later: no timeout and no second removal or dial.
        expect(lifecycle.map(({ kind }) => kind)).toEqual(['created', 'deleted', 'created']);
        expect(fixture.service.readPeer('0-peer')?.connection.status.pc).toBe(replacement);
        expect(nativeRuntime.createdConnections).toHaveLength(2);
    });

    it('releases a setup whose offer never reached the transport the same way', async () => {
        vi.useFakeTimers();
        const { fixture, nativeRuntime, manager, failures, failedSignalingStates } = await createRefusedOfferRoom(
            IMPOLITE_ROOM
        );
        const stranded = fixture.nativePeer('0-peer');
        vi.spyOn(fixture.signaler, 'send').mockRejectedValueOnce(new Error('Signaling socket closed'));

        await fireNegotiationNeeded(stranded);
        await manager.whenReconciled();

        expect(failures).toMatchObject([{ signalType: 'Offer', admission: { outcome: 'never-admitted' } }]);
        expect(failedSignalingStates).toEqual(['have-local-offer']);
        expect(stranded.connectionState).toBe('closed');
        expect(nativeRuntime.createdConnections).toHaveLength(2);
        expect(fixture.nativePeer('0-peer')).toBe(nativeRuntime.createdConnections[1]);
    });

    it('keeps a setup whose offer the transport refused to admit until its establishment timeout', async () => {
        vi.useFakeTimers();
        const { fixture, nativeRuntime, manager, failures, failedSignalingStates, lifecycle } = await createRefusedOfferRoom(IMPOLITE_ROOM);
        const startedAtEpochMs = Date.now();
        const stranded = fixture.nativePeer('0-peer');
        vi.spyOn(fixture.signaler, 'send').mockRejectedValueOnce(
            new QRtcSignalingAdmissionError(
                { kind: 'deferred', reason: 'not-yet-in-sync', detail: 'recipient not yet in sync' },
                'offer-msg',
                'recipient not yet in sync'
            )
        );

        await fireNegotiationNeeded(stranded);
        await manager.whenReconciled();
        await vi.advanceTimersByTimeAsync(DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY.timeoutMs - 1);
        await manager.whenReconciled();

        expect(failures).toMatchObject([{ signalType: 'Offer', admission: { outcome: 'rejected', messageId: 'offer-msg' } }]);
        expect(failedSignalingStates).toEqual(['have-local-offer']);
        expect(lifecycle.map(({ kind }) => kind)).toEqual(['created']);
        expect(fixture.nativePeer('0-peer')).toBe(stranded);
        expect(nativeRuntime.createdConnections).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(1);
        await manager.whenReconciled();

        // The establishment timeout releases it, as it releases any setup that never connects.
        expect(lifecycle.filter(({ kind }) => kind === 'timeout').map(({ atEpochMs }) => atEpochMs - startedAtEpochMs))
            .toEqual([DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY.timeoutMs]);
        expect(stranded.connectionState).toBe('closed');
        expect(nativeRuntime.createdConnections).toHaveLength(2);
    });

    it('keeps an established peer whose later offer the browser refuses', async () => {
        vi.useFakeTimers();
        const { fixture, nativeRuntime, manager, failures, lifecycle } = await createRefusedOfferRoom(IMPOLITE_ROOM);
        const established = fixture.nativePeer('0-peer');
        established.setConnected();
        vi.spyOn(established, 'setLocalDescription').mockRejectedValueOnce(
            new DOMException(CHROMIUM_NO_IDENTITY_REFUSAL, 'OperationError')
        );

        await fireNegotiationNeeded(established);
        await manager.whenReconciled();

        expect(failures).toMatchObject([{ signalType: 'Offer', admission: { outcome: 'never-admitted' } }]);
        expect(lifecycle.map(({ kind }) => kind)).toEqual(['created']);
        expect(fixture.nativePeer('0-peer')).toBe(established);
        expect(nativeRuntime.createdConnections).toHaveLength(1);
    });

    it('never reaches the polite side, whose setup makes no offer and keeps its peer when an answer is lost', async () => {
        vi.useFakeTimers();
        // '0-self' < 'a-peer': this side is polite, so it receives the data channel and answers.
        const { fixture, nativeRuntime, manager, failures, lifecycle } = await createRefusedOfferRoom({
            selfId: '0-self',
            peerId: 'a-peer'
        });
        const answering = fixture.nativePeer('a-peer');
        expect(answering.channels).toEqual([]);
        vi.spyOn(fixture.signaler, 'send').mockRejectedValueOnce(new Error('Signaling socket closed'));
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await fixture.receive({
            channel: 'RtcSignal',
            type: 'Signal',
            fromId: 'a-peer',
            toId: '0-self',
            sessionId: 'a-peer',
            token: 'fixture-token',
            signalType: 'Offer',
            offerId: 'remote-offer',
            connectionGeneration: 1,
            payload: { description: { type: 'offer', sdp: 'remote-offer-sdp' }, candidate: null }
        }).catch(() => {});
        await manager.whenReconciled();

        expect(failures).toMatchObject([{ signalType: 'Answer', admission: { outcome: 'never-admitted' } }]);
        expect(offersTo(fixture, 'a-peer')).toEqual([]);
        expect(lifecycle.map(({ kind }) => kind)).toEqual(['created']);
        expect(fixture.nativePeer('a-peer')).toBe(answering);
        expect(nativeRuntime.createdConnections).toHaveLength(1);
    });

    it('releases nothing when the refusal settles after its setup was already removed', async () => {
        vi.useFakeTimers();
        const { fixture, nativeRuntime, manager, failures, lifecycle } = await createRefusedOfferRoom(IMPOLITE_ROOM);
        const stranded = fixture.nativePeer('0-peer');
        let refuse: ((error: Error) => void) | undefined;
        vi.spyOn(stranded, 'setLocalDescription').mockImplementationOnce(() =>
            new Promise<void>((_resolve, reject) => {
                refuse = reject;
            })
        );
        const negotiation = fireNegotiationNeeded(stranded);
        await vi.advanceTimersByTimeAsync(0);
        expect(refuse, 'the browser is still setting the local offer').toBeDefined();
        fixture.service.disconnectPeer('0-peer', { resetAttemptBudget: false });
        await manager.whenReconciled();
        const replacement = fixture.nativePeer('0-peer');
        expect(replacement).not.toBe(stranded);

        refuse?.(new DOMException(CHROMIUM_NO_IDENTITY_REFUSAL, 'OperationError'));
        await negotiation;
        await manager.whenReconciled();

        expect(failures).toEqual([]);
        expect(lifecycle.map(({ kind }) => kind)).toEqual(['created', 'deleted', 'created']);
        expect(fixture.nativePeer('0-peer')).toBe(replacement);
        expect(nativeRuntime.createdConnections).toHaveLength(2);
    });
});

/** As a browser does, a created data channel fires `negotiationneeded` on its native connection a turn later. */
function fireNegotiationNeededOnChannelCreation(): void {
    const prototype = SimulatedNativeRtcPeerConnection.prototype;
    const createDataChannel = prototype.createDataChannel;
    vi.spyOn(prototype, 'createDataChannel').mockImplementation(function (
        this: SimulatedNativeRtcPeerConnection,
        label,
        init
    ) {
        const channel = createDataChannel.call(this, label, init);
        queueMicrotask(() => void fireNegotiationNeeded(this));
        return channel;
    });
}

function refuseLocalOffers(): MockInstance<SimulatedNativeRtcPeerConnection['setLocalDescription']> {
    return vi.spyOn(SimulatedNativeRtcPeerConnection.prototype, 'setLocalDescription');
}

/** The page's console errors and warnings, kept off the test output: the product's own log of what failed. */
function captureConsoleLog(): readonly string[] {
    const logged: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((text) => logged.push(String(text)));
    vi.spyOn(console, 'warn').mockImplementation((text) => logged.push(String(text)));
    return logged;
}

function createdAtMs(lifecycle: readonly PeerLifecycleRecord[], startedAtEpochMs: number): readonly number[] {
    return lifecycle.filter(({ kind }) => kind === 'created').map(({ atEpochMs }) => atEpochMs - startedAtEpochMs);
}

const CHROMIUM_REFUSAL = new DOMException(CHROMIUM_NO_IDENTITY_REFUSAL, 'OperationError');

describe('consecutive local offers the browser refuses', () => {
    it('release the first setup at once and each later one after a growing delay', async () => {
        vi.useFakeTimers();
        const startedAtEpochMs = Date.now();
        fireNegotiationNeededOnChannelCreation();
        refuseLocalOffers().mockRejectedValueOnce(CHROMIUM_REFUSAL).mockRejectedValueOnce(CHROMIUM_REFUSAL)
            .mockRejectedValueOnce(CHROMIUM_REFUSAL);
        captureConsoleLog();

        const { nativeRuntime, lifecycle } = await createRefusedOfferRoom(IMPOLITE_ROOM);
        await vi.advanceTimersByTimeAsync(0);
        expect(createdAtMs(lifecycle, startedAtEpochMs)).toEqual([0, 0]);
        await vi.advanceTimersByTimeAsync(999);
        expect(nativeRuntime.createdConnections).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(1);
        await vi.advanceTimersByTimeAsync(1_999);
        expect(createdAtMs(lifecycle, startedAtEpochMs)).toEqual([0, 0, 1_000]);
        await vi.advanceTimersByTimeAsync(1);

        // The fourth offer is taken; its setup stays.
        expect(createdAtMs(lifecycle, startedAtEpochMs)).toEqual([0, 0, 1_000, 3_000]);
        expect(nativeRuntime.createdConnections.at(-1)?.localDescription).toMatchObject({ type: 'offer' });
    });

    it('start over at once after the peer is established', async () => {
        vi.useFakeTimers();
        const startedAtEpochMs = Date.now();
        fireNegotiationNeededOnChannelCreation();
        refuseLocalOffers().mockRejectedValueOnce(CHROMIUM_REFUSAL).mockRejectedValueOnce(CHROMIUM_REFUSAL);
        captureConsoleLog();
        const { fixture, lifecycle, manager } = await createRefusedOfferRoom(IMPOLITE_ROOM);
        await vi.advanceTimersByTimeAsync(1_000);
        fixture.nativePeer('0-peer').setConnected();
        await vi.advanceTimersByTimeAsync(10_000);

        refuseLocalOffers().mockRejectedValueOnce(CHROMIUM_REFUSAL);
        fixture.service.disconnectPeer('0-peer', { resetAttemptBudget: false });
        await manager.whenReconciled();
        await vi.advanceTimersByTimeAsync(0);

        // The refused offer of the setup after the established one is released at once, as the first one was.
        expect(createdAtMs(lifecycle, startedAtEpochMs)).toEqual([0, 0, 1_000, 11_000, 11_000]);
    });

    it('cancel a waiting release when its setup is removed first', async () => {
        vi.useFakeTimers();
        fireNegotiationNeededOnChannelCreation();
        refuseLocalOffers().mockRejectedValueOnce(CHROMIUM_REFUSAL).mockRejectedValueOnce(CHROMIUM_REFUSAL);
        captureConsoleLog();
        const { fixture, nativeRuntime, lifecycle, manager } = await createRefusedOfferRoom(IMPOLITE_ROOM);
        await vi.advanceTimersByTimeAsync(500);

        fixture.service.disconnectPeer('0-peer', { resetAttemptBudget: false });
        await manager.whenReconciled();
        const replacement = fixture.nativePeer('0-peer');
        await vi.advanceTimersByTimeAsync(5_000);

        // The waiting release never fires on the setup that replaced its own.
        expect(lifecycle.map(({ kind }) => kind)).toEqual(['created', 'deleted', 'created', 'deleted', 'created']);
        expect(fixture.nativePeer('0-peer')).toBe(replacement);
        expect(nativeRuntime.createdConnections).toHaveLength(3);
    });
});

describe('a local offer the browser always refuses', () => {
    async function createExhaustedRoom(): Promise<RefusedOfferRoom & { readonly startedAtEpochMs: number; readonly consoleLog: readonly string[]; }> {
        vi.useFakeTimers();
        const startedAtEpochMs = Date.now();
        fireNegotiationNeededOnChannelCreation();
        refuseLocalOffers().mockRejectedValue(CHROMIUM_REFUSAL);
        const consoleLog = captureConsoleLog();
        const room = await createRefusedOfferRoom(IMPOLITE_ROOM);
        await vi.advanceTimersByTimeAsync(EXHAUSTED_AT_MS);
        return { ...room, startedAtEpochMs, consoleLog };
    }

    const policy = DEFAULT_WEB_RTC_PEER_CONNECTION_ATTEMPT_BUDGET_POLICY;
    // At once, then 1, 2, 4 and 4 s; the sixth setup's release, 4 s later, finds the budget spent.
    const BACKED_OFF_CREATIONS_MS = [0, 0, 1_000, 3_000, 7_000, 11_000];
    const EXHAUSTED_AT_MS = 15_000;

    it('spreads the attempt budget over the backoff, then dials no more while the budget cools down', async () => {
        const { fixture, failures, lifecycle, startedAtEpochMs, consoleLog } = await createExhaustedRoom();
        await vi.advanceTimersByTimeAsync(policy.cooldownMs - 1);

        expect(createdAtMs(lifecycle, startedAtEpochMs)).toEqual(BACKED_OFF_CREATIONS_MS);
        expect(lifecycle.filter(({ kind }) => kind === 'exhausted').map(({ atEpochMs }) => atEpochMs - startedAtEpochMs))
            .toEqual([EXHAUSTED_AT_MS]);
        expect(failures).toHaveLength(policy.maxAttempts);
        // Each released refusal is reported to the lifecycle listeners, not logged; only the exhausted dial is.
        expect(consoleLog).toEqual(['Failed to connect peer 0-peer. Owners=["group-1"]. Cause=connect-exhausted']);
        expect(fixture.service.peerConnectionAttemptDiagnostics('0-peer')).toMatchObject({
            attempts: policy.maxAttempts,
            exhaustedAtEpochMs: startedAtEpochMs + EXHAUSTED_AT_MS,
            retryAfterEpochMs: startedAtEpochMs + EXHAUSTED_AT_MS + policy.cooldownMs
        });
    });

    it('dials the peer again with one reconcile when the cooldown ends', async () => {
        const { manager, nativeRuntime, lifecycle, startedAtEpochMs } = await createExhaustedRoom();
        refuseLocalOffers().mockRestore();
        await vi.advanceTimersByTimeAsync(policy.cooldownMs - 1);
        const reconcilesBefore = manager.readDiagnostics().reconcileRunCount;

        await vi.advanceTimersByTimeAsync(1);
        await manager.whenReconciled();

        expect(createdAtMs(lifecycle, startedAtEpochMs).slice(policy.maxAttempts)).toEqual([
            EXHAUSTED_AT_MS + policy.cooldownMs
        ]);
        expect(manager.readDiagnostics().reconcileRunCount - reconcilesBefore).toBe(1);
        expect(nativeRuntime.createdConnections.at(-1)?.localDescription).toMatchObject({ type: 'offer' });
        // The wake fired once; the new setup waits for its answer until its establishment timeout.
        await vi.advanceTimersByTimeAsync(DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY.timeoutMs - 1);
        expect(manager.readDiagnostics().reconcileRunCount - reconcilesBefore).toBe(1);
    });

    it('wakes no reconcile at the cooldown end once the peer is no longer desired', async () => {
        const { manager, acceptedOverlayCache, nativeRuntime } = await createExhaustedRoom();
        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 2, memberSessionIds: [IMPOLITE_ROOM.selfId] })
        );
        const reconcilesBefore = manager.readDiagnostics().reconcileRunCount;

        await vi.advanceTimersByTimeAsync(10 * policy.cooldownMs);

        expect(manager.readDiagnostics().reconcileRunCount).toBe(reconcilesBefore);
        expect(nativeRuntime.createdConnections).toHaveLength(policy.maxAttempts);
    });

    it('wakes no reconcile at the cooldown end once the reconcile wakes stop', async () => {
        const { manager, nativeRuntime } = await createExhaustedRoom();
        manager.stopReconcileWakes();
        const reconcilesBefore = manager.readDiagnostics().reconcileRunCount;

        await vi.advanceTimersByTimeAsync(10 * policy.cooldownMs);

        expect(manager.readDiagnostics().reconcileRunCount).toBe(reconcilesBefore);
        expect(nativeRuntime.createdConnections).toHaveLength(policy.maxAttempts);
    });
});
