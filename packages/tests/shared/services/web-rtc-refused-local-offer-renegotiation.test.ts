import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { OverlayInfo } from '@shared/api/api-config.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';
import {
    DEFAULT_WEB_RTC_PEER_CONNECTION_ATTEMPT_BUDGET_POLICY,
    DEFAULT_WEB_RTC_PEER_ESTABLISHMENT_TIMEOUT_POLICY,
    type WebRtcConnectionService
} from '@shared/services/web-rtc-connection-service.ts';
import { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { QRtcPeerConnection } from '@shared/webrtc/qrtc-peer-connection.ts';

import {
    createNativeRtcConnectionFixture,
    installNativeRtcRuntime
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

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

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

describe('a local offer the browser refuses', () => {
    it('is followed by another attempt for the desired peer well inside the room readiness budget', async () => {
        vi.useFakeTimers();
        const nativeRuntime = installNativeRtcRuntime();
        // 'a-self' > '0-peer': this side is impolite, so it is the default initiator, as the sender was.
        const fixture = createNativeRtcConnectionFixture(createBrowserPolicyInput('a-self'), nativeRuntime, {
            faultPort: createPassThroughTransportFaultPort(),
            peerAdmission: UNGATED_TEST_PEER_ADMISSION
        });
        const groupCache = new LatestRepository<string, GroupSnapshot>();
        const acceptedOverlayCache = new LatestRepository<string, OverlayInfo>();
        const manager = new WebRtcGroupManager(
            fixture.service,
            createTestGroupPeerLedger('a-self', { groupCache, acceptedOverlayCache }, { overlayTransitionGraceMs: 0 }),
            { onOverlayAdopted: async () => {}, onReconcilePassEnded: () => {} }
        );
        manager.startReconcileWakes();
        // Wakes stop before the native runtime is torn down, so teardown cannot redial.
        onTestFinished(() => {
            manager.stopReconcileWakes();
            fixture.dispose();
            nativeRuntime.dispose();
        });
        const failures: QRtcPeerConnection.SignalingFailure[] = [];
        fixture.service.onRtcPeerLifecycleDo('refused-offer-observer', {
            onCreated: () => {},
            onDeleted: () => {},
            onSignalingFailed: (_peer, failure) => {
                failures.push(failure);
            }
        });

        await acceptActiveLayoutGroup(
            manager,
            acceptedOverlayCache,
            createGroupSnapshot({ groupId: 'group-1', membershipVersion: 1, memberSessionIds: ['a-self', '0-peer'] })
        );
        const stranded = fixture.nativePeer('0-peer');
        expect(stranded.channels.map((channel) => channel.label)).toEqual(['rtc-data-channel']);
        vi.spyOn(stranded, 'setLocalDescription').mockRejectedValueOnce(
            new DOMException(CHROMIUM_NO_IDENTITY_REFUSAL, 'OperationError')
        );
        vi.spyOn(console, 'error').mockImplementation(() => {});

        await stranded.onnegotiationneeded?.call(stranded, new Event('negotiationneeded'));

        // The refusal is reported and leaves the native connection as the artifact recorded it.
        expect(failures).toMatchObject([{
            peerSessionId: '0-peer',
            signalType: 'Offer',
            admission: { outcome: 'never-admitted' },
            error: { message: CHROMIUM_NO_IDENTITY_REFUSAL }
        }]);
        expect(stranded.signalingState).toBe('stable');
        expect(stranded.localDescription).toBeNull();
        expect(fixture.sentSignals.filter((signal) => signal.signalType === 'Offer')).toEqual([]);

        await vi.advanceTimersByTimeAsync(RENEGOTIATION_BOUND_MS);
        await manager.whenReconciled();

        // Another attempt: an offer for the peer left some native connection, or the peer was dialled on a new one.
        const offersToPeer = fixture.sentSignals.filter((signal) => signal.signalType === 'Offer' && signal.toId === '0-peer');
        const currentNative = fixture.service.readPeer('0-peer')?.connection.status.pc;
        const attempt = {
            offersToPeer: offersToPeer.length,
            peerStillOnStrandedConnection: currentNative === stranded,
            strandedConnectionState: stranded.connectionState,
            nativeConnectionsCreated: nativeRuntime.createdConnections.length
        };
        expect(
            attempt.offersToPeer > 0 || (currentNative !== undefined && !attempt.peerStillOnStrandedConnection),
            `no further attempt within ${RENEGOTIATION_BOUND_MS} ms: ${JSON.stringify(attempt)}`
        ).toBe(true);
    });
});
