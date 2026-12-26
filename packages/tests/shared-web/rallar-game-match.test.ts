import { describe, expect, it, vi, type Mock } from 'vitest';
import { createMessageDelivery } from './messages/test-message-delivery.ts';
import { createGameRoomStateFixture } from './rallar-game-room-state-fixture.ts';

import type { RallarSubscriptionScope } from '@shared-web/browser/rallar-shared-contracts.ts';
import type {
    RallarDirectorIntentLifetime,
    RallarDirectorRelayClaim,
    RallarDirectorRelayConfig,
    RallarDirectorRelayHandle,
    RallarDirectorRelaySendResult,
    RallarDirectorStatus,
    RallarMessage,
    RallarMessageHandle,
    RallarMessageListener,
    RallarMessageSelectorInput,
    RallarPeopleState,
    RallarRealtimeJsonSendInput,
    RallarRealtimeListener,
    RallarRealtimeMessage,
    RallarRealtimeSendResult,
    RallarRoomMember,
    RallarRoomPresenceWaitResult,
    RallarRoomRealtimeJsonDefaults,
    RallarRoomRealtimeJsonSendOptions,
    RallarRoomRealtimeSendResult,
    RallarRoomState,
    RallarRoomTransportStatus,
    RallarRtcRoomLaneWaitOptions,
    RallarRtcRoomLaneWaitResult,
    RallarRtcStatus,
    RallarRtcStatusListener,
    RallarStateListener,
    RallarWsSendInput,
    RallarWsStatus
} from '@shared-web/browser/rallar.ts';
import { createRallarFacade } from '@shared-web/browser/rallar.ts';
import type { RallarGameEnvelope, RallarGameMatchConfig, RallarGameRallarFacade } from '@shared-web/game/mod.ts';
import { createRallarGameEnvelope, createRallarGameMatch } from '@shared-web/game/mod.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

interface Input {
    readonly x: number;
}
interface Intent {
    readonly action: string;
}
interface Snapshot {
    readonly tick: number;
}
interface Event {
    readonly kind: string;
}

const roomRef: GroupRef = {
    applicationId: 'app-1',
    workspaceId: 'workspace-1',
    groupId: 'room-1'
};

describe('Rallar Game match', () => {
    it('accepts a reconnected sender and rejects delayed messages from its previous presence generation', async () => {
        const fake = createFakeRallar({ directorPeerId: 'peer-a', directorIsFresh: true });
        const accepted: number[] = [];
        const match = createMatch(fake, {
            onPresence: (message) => {
                accepted.push(message.seq);
            }
        });
        await match.start();
        const previous = envelope({ kind: 'presence', senderId: 'peer-b', seq: 500, payload: { x: 1 } });
        await fake.emitRealtime('game-input', 'peer-b', previous);
        const state = fake.rallar.rooms.state();
        if (!state.currentRoom) {
            throw new Error('Expected current room fixture.');
        }
        const currentRoom = {
            ...state.currentRoom,
            activeSessions: state.currentRoom.activeSessions.map((session) =>
                session.sessionId === 'peer-b' ? { ...session, generationId: 'reconnected-peer-b' } : session
            )
        };
        fake.rallar.rooms.state = () => ({ ...state, currentRoom });
        const current = { ...previous, senderGenerationId: 'reconnected-peer-b', seq: 1 };
        await fake.emitRealtime('game-input', 'peer-b', current);
        await fake.emitRealtime('game-input', 'peer-b', { ...previous, seq: 9999 });
        await fake.emitRealtime('game-input', 'peer-b', current);
        expect(accepted).toEqual([500, 1]);
        match.stop();
    });

    it('keeps sender sequences increasing when the same browser recreates its match handle', async () => {
        const fake = createFakeRallar({ directorPeerId: 'peer-a', directorIsFresh: true });
        const accepted: RallarGameEnvelope<Input>[] = [];
        const first = createMatch(fake, {
            onInput: (message) => {
                accepted.push(message);
            }
        });
        await first.start();
        await first.sendInput({ x: 1 });
        first.stop();
        const second = createMatch(fake, {
            onInput: (message) => {
                accepted.push(message);
            }
        });
        await second.start();
        await second.sendInput({ x: 2 });
        expect(accepted).toHaveLength(2);
        expect(accepted[1].seq).toBeGreaterThan(accepted[0].seq);
        expect(accepted[1]).toMatchObject({ senderGenerationId: 'generation-peer-a' });
        second.stop();
    });

    it('keeps spectator synchronization while refusing gameplay and host authority', async () => {
        const fake = createFakeRallar({ localRole: 'spectator', directorPeerId: 'peer-b', directorIsFresh: true });
        const match = createMatch(fake);
        await match.start();
        const writes = await Promise.all([
            match.reportCapability({ canHost: true }),
            match.sendInput({ x: 1 }),
            match.sendPresence({ x: 2 }),
            match.sendIntent({ action: 'start' }),
            match.publishEvent({ kind: 'damage' }),
            match.publishSnapshot({ tick: 9 })
        ]);
        expect(writes.every((result) => result.status === 'skipped')).toBe(true);
        expect(match.canAppointDirector().allowed).toBe(false);
        expect((await match.appointIfElected()).status).toBe('not-authorized');
        expect((await match.requestSync({ reason: 'watch' })).status).toBe('sent');
        expect(fake.realtimeSendCount + fake.roomRealtimeSendCount).toBe(0);
        match.stop();
    });

    it('rejects gameplay from a spectator before invoking the game authority', async () => {
        const fake = createFakeRallar({ directorPeerId: 'peer-a', directorIsFresh: true });
        const state = fake.rallar.rooms.state();
        const watcherState = {
            ...state,
            members: state.members.map((member) => member.principalId === 'principal-b' ? { ...member, role: 'spectator' as const } : member)
        };
        fake.rallar.rooms.state = () => createGameRoomStateFixture(roomRef, watcherState.members);
        const accepted: string[] = [];
        const match = createMatch(fake, {
            onInput: () => {
                accepted.push('input');
            },
            onIntent: () => {
                accepted.push('intent');
            },
            onPresence: () => {
                accepted.push('presence');
            }
        });
        await match.start();
        await fake.emitRealtime('game-input', 'peer-b', envelope({ kind: 'input', senderId: 'peer-b', seq: 1, payload: { x: 4 } }));
        await fake.emitRealtime('game-input', 'peer-b', envelope({ kind: 'presence', senderId: 'peer-b', seq: 1, payload: { x: 4 } }));
        await emitRelayIntent(fake, 1);
        expect(accepted).toEqual([]);
        match.stop();
    });

    it('configures the director relay with the game wire topics', async () => {
        const fake = createFakeRallar();
        const match = createMatch(fake);

        await match.start();

        expect(fake.relayConfig).toMatchObject({
            topicId: 'game.topic',
            intentTypeId: 'game.topic.intent.v1',
            outputTypeId: 'game.topic.event.v1',
            snapshotTypeId: 'game.topic.snapshot.v1',
            syncRequestTypeId: 'rallar.game.snapshot-request.v1',
            heartbeatTypeId: 'game.topic.heartbeat.v1'
        });
    });

    it.each(['queued', 'rejected', 'superseded'] as const)('waits for capability admission before reporting %s', async (state) => {
        const fake = createFakeRallar();
        const match = createMatch(fake);
        await match.start();
        const delivery = createMessageDelivery('ws', undefined);
        fake.wsSend.mockResolvedValueOnce(delivery.handle);
        let completed = false;
        const sending = match.reportCapability({ scoreBias: 5 }).then((result) => {
            completed = true;
            return result;
        });
        await Promise.resolve();
        await Promise.resolve();
        expect(completed).toBe(false);
        delivery.registry.record({
            kind: 'admission',
            carrier: 'ws',
            msgId: delivery.handle.msgId,
            atMs: Date.now(),
            trackedReceiptAlgo: delivery.handle.lifecycle().receiptAlgo,
            verdict: state === 'queued'
                ? { kind: 'admitted', durable: true, queuedAttempts: 1 }
                : state === 'rejected'
                ? { kind: 'refused', reason: 'unauthorized', detail: 'Denied' }
                : { kind: 'superseded', detail: 'Replaced' },
            traceId: 'trace-rallar-game-match'
        });
        expect(await sending).toEqual(
            state === 'queued'
                ? { status: 'sent', transport: 'ws', ws: delivery.handle }
                : { status: 'failed', transport: 'ws', ws: delivery.handle, reason: state === 'rejected' ? 'Denied' : 'Replaced' }
        );
        match.stop();
    });

    it('sends capability reports as room-scoped WS messages', async () => {
        const fake = createFakeRallar();
        const match = createMatch(fake, {
            readCapability: () => ({
                fps: 60,
                hardwareConcurrency: 8
            })
        });
        await match.start();

        const result = await match.reportCapability({ scoreBias: 5 });

        expect(result).toMatchObject({ status: 'sent', transport: 'ws' });
        expect(fake.wsSend).toHaveBeenCalledWith(
            expect.objectContaining({
                topicId: 'game.topic',
                typeId: 'game.topic.capability.v1',
                scope: 'room',
                roomRef
            })
        );
        expect(fake.wsSend.mock.calls[0][0].payload).toMatchObject({
            protocol: 'test.game.v1',
            kind: 'capability',
            roomRef,
            senderId: 'peer-a',
            payload: {
                peerId: 'peer-a',
                fps: 60,
                hardwareConcurrency: 8,
                scoreBias: 5
            }
        });
    });

    it('appoints the elected local peer as director', async () => {
        const fake = createFakeRallar({ localRole: 'owner' });
        const match = createMatch(fake, {
            readCapability: () => ({ scoreBias: 100 }),
            scoreHost: (capability) => capability.scoreBias ?? 0
        });
        await match.start();
        await match.reportCapability();

        const result = await match.appointIfElected();

        expect(result.status).toBe('appointed');
        expect(fake.appoint).toHaveBeenCalledWith(roomRef, {
            heartbeatTtlMs: 10_000
        });
        expect(match.status()).toMatchObject({
            phase: 'active',
            directorPeerId: 'peer-a',
            directorIsFresh: true
        });
    });

    it('marks a solo auto-appointed director as active with empty realtime egress', async () => {
        const fake = createFakeRallar({
            localRole: 'owner',
            remoteMemberKnown: false
        });
        fake.waitForRoomLane.mockResolvedValue({
            transport: 'rtc',
            roomId: 'room-1',
            laneId: 'game-snapshot',
            status: 'empty',
            rtcStatus: {
                sessionId: 'peer-a',
                laneId: 'game-snapshot',
                knownPeerIds: [],
                activePeerIds: [],
                peerIdsWithNoReconnectableLanes: [],
                readyPeerIds: [],
                peers: []
            },
            ready: [],
            notReady: [],
            readyPeerIds: [],
            notReadyPeerIds: [],
            missingPeerIds: [],
            extraPeerIds: [],
            observedCount: 0,
            expectedCount: 0
        });
        const match = createMatch(fake, {
            readCapability: () => ({ scoreBias: 100 }),
            scoreHost: (capability) => capability.scoreBias ?? 0
        });

        await match.start();
        await match.reportCapability();
        await match.appointIfElected();
        await match.waitForReadyLanes({
            laneIds: ['game-snapshot'],
            expect: { exact: 0 },
            timeoutMs: 10
        });

        expect(match.status()).toMatchObject({
            directorPeerId: 'peer-a',
            directorIsFresh: true,
            directorAuthority: 'active',
            egress: {
                reliable: 'ready',
                realtime: 'empty'
            }
        });
        expect(match.diagnostics()).toMatchObject({
            directorAuthority: 'active',
            egress: {
                reliable: 'ready',
                realtime: 'empty'
            }
        });
    });

    it.each(
        [
            { laneStatus: 'timeout', realtime: 'timeout', issue: 'rtc-timeout' },
            // A peer that went away while the wait ran: its lane ended, the wait's time did not.
            { laneStatus: 'not-ready', realtime: 'warming', issue: 'rtc-warming' }
        ] as const
    )('keeps local director authority active while remote realtime lanes report $laneStatus', async (
        { laneStatus, realtime, issue }
    ) => {
        const fake = createFakeRallar({ localRole: 'owner' });
        fake.waitForRoomLane.mockResolvedValue({
            transport: 'rtc',
            roomId: 'room-1',
            laneId: 'game-snapshot',
            status: laneStatus,
            rtcStatus: {
                sessionId: 'peer-a',
                laneId: 'game-snapshot',
                knownPeerIds: ['peer-b'],
                activePeerIds: ['peer-b'],
                peerIdsWithNoReconnectableLanes: [],
                readyPeerIds: [],
                peers: []
            },
            ready: [],
            notReady: [],
            readyPeerIds: [],
            notReadyPeerIds: ['peer-b'],
            missingPeerIds: [],
            extraPeerIds: [],
            observedCount: 0,
            expectedCount: 1
        });
        const match = createMatch(fake, {
            readCapability: () => ({ scoreBias: 100 }),
            scoreHost: (capability) => capability.scoreBias ?? 0
        });

        await match.start();
        await match.reportCapability();
        await match.appointIfElected();
        await match.waitForReadyLanes({
            laneIds: ['game-snapshot'],
            expect: { exact: 1 },
            timeoutMs: 1
        });

        expect(match.status()).toMatchObject({
            directorAuthority: 'active',
            egress: {
                reliable: 'ready',
                realtime
            }
        });
        expect(match.diagnostics().issues).toContain(issue);
    });

    it('allows the elected active member to appoint when owners are offline by default', async () => {
        const fake = createFakeRallar({
            localRole: 'member',
            remoteMemberKnown: false
        });
        const match = createMatch(fake, {
            readCapability: () => ({ scoreBias: 100 }),
            scoreHost: (capability) => capability.scoreBias ?? 0
        });
        await match.start();
        await match.reportCapability();

        expect(match.canAppointDirector()).toMatchObject({
            allowed: true,
            status: 'allowed',
            localRole: 'member'
        });

        const result = await match.appointIfElected();

        expect(result.status).toBe('appointed');
        expect(fake.appoint).toHaveBeenCalledWith(roomRef, {
            heartbeatTtlMs: 10_000
        });
    });

    it('does not appoint a non-admin local peer with the strict metadata-backed policy', async () => {
        const fake = createFakeRallar({ localRole: 'member' });
        fake.failOnAppointment();
        const match = createMatch(fake, {
            directorAppointmentPolicy: 'metadata-owner-admin',
            readCapability: () => ({ scoreBias: 100 }),
            scoreHost: (capability) => capability.scoreBias ?? 0
        });
        await match.start();
        await match.reportCapability();

        const result = await match.appointIfElected();

        expect(result.status).toBe('not-authorized');
        expect(result.reason).toBe('Only active room owners/admins can appoint the browser director.');
        expect(match.canAppointDirector()).toMatchObject({
            allowed: false,
            status: 'not-authorized'
        });
        expect(match.diagnostics()).toMatchObject({
            appointment: expect.objectContaining({
                status: 'not-authorized',
                localRole: 'member'
            })
        });
        expect(match.diagnostics().issues).toContain('director-not-authorized');
    });

    it('does not use member fallback while another director appointment is active', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-b',
            directorIsFresh: true,
            localRole: 'member',
            remoteMemberKnown: false
        });
        fake.failOnAppointment();
        const match = createMatch(fake, {
            readCapability: () => ({ scoreBias: 100 }),
            scoreHost: (capability) => capability.scoreBias ?? 0
        });
        await match.start();
        await match.reportCapability();

        const result = await match.appointIfElected();

        expect(result.status).toBe('not-authorized');
        expect(result.reason).toBe(
            'Cannot appoint a fallback director while another director is active.'
        );
        expect(match.canAppointDirector()).toMatchObject({
            allowed: false,
            status: 'not-authorized',
            localRole: 'member'
        });
    });

    it('does not use member fallback until the local session is active', async () => {
        const fake = createFakeRallar({
            localRole: 'member',
            localSessionIds: [],
            remoteMemberKnown: false
        });
        fake.failOnAppointment();
        const match = createMatch(fake, {
            readCapability: () => ({ scoreBias: 100 }),
            scoreHost: (capability) => capability.scoreBias ?? 0
        });
        await match.start();
        await match.reportCapability();

        const result = await match.appointIfElected();

        expect(result.status).toBe('not-ready');
        expect(result.reason).toBe('Current room participation is not confirmed.');
    });

    it('waits for local membership before metadata-backed director appointment', async () => {
        const fake = createFakeRallar({ localMemberKnown: false });
        fake.failOnAppointment();
        const match = createMatch(fake, {
            readCapability: () => ({ scoreBias: 100 }),
            scoreHost: (capability) => capability.scoreBias ?? 0
        });
        await match.start();
        await match.reportCapability();

        const result = await match.appointIfElected();

        expect(result.status).toBe('not-ready');
        expect(result.reason).toBe('Current room participation is not confirmed.');
        expect(match.diagnostics().issues).toContain('director-eligibility-not-ready');
    });

    it('decides nothing while the page holds no server time, and keeps the local peer electable for its return', async () => {
        const fake = createFakeRallar({ localRole: 'owner', directorPeerId: 'peer-a', directorIsFresh: true });
        fake.failOnAppointment();
        const match = createMatch(fake, { readCapability: () => ({ canHost: true }) });
        await match.start();
        await match.reportCapability();
        const readServerTime = fake.rallar.deadlineAfter;
        fake.rallar.deadlineAfter = () => undefined;

        const writes = await Promise.all([
            match.reportCapability(),
            match.sendInput({ x: 1 }),
            match.sendPresence({ x: 2 }),
            match.sendIntent({ action: 'start' }),
            match.publishEvent({ kind: 'damage' }),
            match.publishSnapshot({ tick: 9 })
        ]);
        expect(writes.map((result) => result.status)).toEqual(Array(6).fill('not-ready'));
        expect(match.election().host).toBeUndefined();
        expect((await match.appointIfElected()).status).toBe('not-ready');

        fake.rallar.deadlineAfter = readServerTime;
        expect(match.election().host?.peerId).toBe('peer-a');
        match.stop();
    });

    it.each([130_000, -130_000])('sends for a player whose device is %i ms from the server', async (skewMs) => {
        const fake = createFakeRallar({ directorPeerId: 'peer-a', directorIsFresh: true });
        const serverEpochMs = Date.now();
        fake.rallar.deadlineAfter = (durationMs) => serverEpochMs + durationMs;
        const match = createMatch(fake);
        await match.start();
        const clock = vi.spyOn(Date, 'now').mockReturnValue(serverEpochMs + skewMs);
        try {
            expect((await match.sendPresence({ x: 7 })).status).toBe('sent');
        }
        finally {
            clock.mockRestore();
            match.stop();
        }
    });

    it('does not appoint a non-elected local peer', async () => {
        const fake = createFakeRallar({ localRole: 'owner' });
        fake.failOnAppointment();
        const match = createMatch(fake, {
            readCapability: () => ({ scoreBias: 1 }),
            scoreHost: (capability) => capability.scoreBias ?? 0
        });
        await match.start();
        await match.reportCapability();
        await fake.emitCapability({
            peerId: 'peer-b',
            reportedAtEpochMs: Date.now(),
            scoreBias: 50
        });

        const result = await match.appointIfElected();

        expect(result.status).toBe('not-elected');
    });

    it('publishes presence over realtime room scope with replace-by-key defaults', async () => {
        const fake = createFakeRallar();
        const match = createMatch(fake);
        await match.start();

        const result = await match.sendPresence({ x: 7 });

        expect(result).toMatchObject({ status: 'sent', transport: 'realtime' });
        expect(fake.realtimeSendJson).toHaveBeenCalledWith(expect.objectContaining({
            laneId: 'game-input',
            roomRef,
            data: expect.objectContaining({
                kind: 'presence',
                payload: { x: 7 },
                senderId: 'peer-a'
            }),
            key: 'presence:peer-a',
            maxAgeMs: 250,
            openTimeoutMs: 500
        }));
    });

    it.each([
        {
            name: 'an explicit room ID outside the current room',
            config: { roomId: 'room-explicit', roomRef: undefined },
            expectedRoomId: 'room-explicit',
            expectedRoomRef: undefined
        },
        {
            name: 'an explicit scope over a conflicting bare room ID',
            config: { roomId: 'room-explicit', roomRef },
            expectedRoomId: 'room-1',
            expectedRoomRef: roomRef
        },
        {
            name: 'the current scope for a matching explicit room ID',
            config: { roomId: 'room-1', roomRef: undefined },
            expectedRoomId: 'room-1',
            expectedRoomRef: roomRef
        }
    ])('keeps one presence identity for $name', async ({ config, expectedRoomId, expectedRoomRef }) => {
        const fake = createFakeRallar();
        const match = createMatch(fake, config);
        await match.start();

        const result = await match.sendPresence({ x: 7 });
        if (!expectedRoomRef) {
            expect(result.status).toBe('not-ready');
            expect(fake.realtimeSendCount).toBe(0);
            return;
        }
        expect(result).toMatchObject({ status: 'sent', transport: 'realtime' });
        expect(fake.realtimeSendJson).toHaveBeenCalledWith(expect.objectContaining({
            roomId: expectedRoomRef ? undefined : expectedRoomId,
            roomRef: expectedRoomRef,
            data: expect.objectContaining({ roomRef: expectedRoomRef, payload: { x: 7 } })
        }));
        expect(match.status()).toMatchObject({ roomId: expectedRoomId, roomRef: expectedRoomRef });
    });

    it('keeps the room facade as the only presence send owner when no target is ready', async () => {
        const fake = createFakeRallar();
        fake.setRoomRealtimeSendResult({
            transport: 'rtc',
            status: 'no-targets',
            laneId: 'game-input',
            roomRef,
            peerIds: [],
            desiredPeerIds: ['peer-b'],
            results: [],
            reason: 'Room RTC has no ready peers.'
        });
        const match = createMatch(fake);
        await match.start();

        const result = await match.sendPresence({ x: 7 });

        expect(result).toMatchObject({ status: 'not-ready', transport: 'realtime' });
        expect(fake.roomRealtimeSendCount).toBe(1);
        expect(fake.realtimeSendCount).toBe(0);
    });

    it('delivers peer presence envelopes to subscribers', async () => {
        const fake = createFakeRallar();
        const receivedPresence: RallarGameEnvelope<Input>[] = [];
        const match = createMatch(fake, {
            onPresence: (presence) => {
                receivedPresence.push(presence);
            }
        });
        await match.start();

        await fake.emitRealtime(
            'game-input',
            'peer-b',
            envelope({ kind: 'presence', senderId: 'peer-b', payload: { x: 4 }, seq: 51 })
        );

        expect(receivedPresence).toHaveLength(1);
        expect(receivedPresence[0]).toMatchObject({
            senderId: 'peer-b',
            payload: { x: 4 }
        });
    });

    it('sends input only to a fresh director', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-b',
            directorIsFresh: true
        });
        const match = createMatch(fake);
        await match.start();

        expect(await match.sendInput({ x: 1 })).toMatchObject({
            status: 'sent',
            transport: 'realtime'
        });
        expect(fake.realtimeSendJson).toHaveBeenCalledWith(
            expect.objectContaining({
                laneId: 'game-input',
                peerIds: ['peer-b'],
                key: 'input:peer-a'
            })
        );

        fake.setDirector('peer-b', false);
        expect(await match.sendInput({ x: 2 })).toMatchObject({
            status: 'no-director'
        });
        expect(fake.realtimeSendCount).toBe(1);
    });

    it('rejects snapshots that do not come from the fresh director', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-b',
            directorIsFresh: true
        });
        const receivedSnapshots: RallarGameEnvelope<Snapshot>[] = [];
        const match = createMatch(fake, {
            onSnapshot: (snapshot) => {
                receivedSnapshots.push(snapshot);
            }
        });
        await match.start();

        await fake.emitRealtime(
            'game-snapshot',
            'peer-c',
            envelope({ kind: 'snapshot', senderId: 'peer-c', payload: { tick: 1 }, seq: 1 })
        );
        await fake.emitRealtime(
            'game-snapshot',
            'peer-b',
            envelope({ kind: 'snapshot', senderId: 'peer-b', payload: { tick: 2 }, seq: 2 })
        );

        expect(receivedSnapshots).toHaveLength(1);
        expect(receivedSnapshots[0].payload).toEqual({ tick: 2 });
    });

    it('rejects realtime input from a different match identity', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-a',
            directorIsFresh: true
        });
        const receivedInputs: RallarGameEnvelope<Input>[] = [];
        const match = createMatch(fake, {
            matchId: 'match-b',
            onInput: (input) => {
                receivedInputs.push(input);
            }
        });
        await match.start();

        await fake.emitRealtime(
            'game-input',
            'peer-b',
            envelope({ kind: 'input', senderId: 'peer-b', payload: { x: 4 }, seq: 1, matchId: 'match-a' })
        );

        expect(receivedInputs).toEqual([]);
    });

    it('rejects relay snapshots from a different match identity', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-a',
            directorIsFresh: true
        });
        const receivedSnapshots: RallarGameEnvelope<Snapshot>[] = [];
        const match = createMatch(fake, {
            matchId: 'match-b',
            onSnapshot: (snapshot) => {
                receivedSnapshots.push(snapshot);
            }
        });
        await match.start();

        await emitRelaySnapshot(fake, 'match-a');

        expect(receivedSnapshots).toEqual([]);
    });

    it('rejects realtime input without a configured match identity', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-a',
            directorIsFresh: true
        });
        const receivedInputs: RallarGameEnvelope<Input>[] = [];
        const match = createMatch(fake, {
            matchId: 'match-b',
            onInput: (input) => {
                receivedInputs.push(input);
            }
        });
        await match.start();

        await fake.emitRealtime(
            'game-input',
            'peer-b',
            envelope({ kind: 'input', senderId: 'peer-b', payload: { x: 4 }, seq: 1 })
        );

        expect(receivedInputs).toEqual([]);
    });

    it('rejects relay snapshots without a configured match identity', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-a',
            directorIsFresh: true
        });
        const receivedSnapshots: RallarGameEnvelope<Snapshot>[] = [];
        const match = createMatch(fake, {
            matchId: 'match-b',
            onSnapshot: (snapshot) => {
                receivedSnapshots.push(snapshot);
            }
        });
        await match.start();

        await emitRelaySnapshot(fake);

        expect(receivedSnapshots).toEqual([]);
    });

    it('routes a relayed intent that arrives out of order and drops its replay (C10)', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-a',
            directorIsFresh: true
        });
        const received: number[] = [];
        const match = createMatch(fake, {
            onIntent: (intent) => {
                received.push(intent.seq);
            }
        });
        await match.start();

        for (const seq of [5, 3, 5, 3, 4]) {
            await emitRelayIntent(fake, seq);
        }

        expect(received).toEqual([5, 3, 4]);
    });

    it('routes an intent relayed on both lanes once, refusing the fallback copy as a duplicate (C10)', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-a',
            directorIsFresh: true
        });
        const received: number[] = [];
        const match = createMatch(fake, {
            onIntent: (intent) => {
                received.push(intent.seq);
            }
        });
        await match.start();

        await emitRelayIntent(fake, 7, 'rtc');
        await emitRelayIntent(fake, 7, 'ws');

        expect(received).toEqual([7]);
    });

    it('delegates sync request to Director Relay and exposes readSnapshot for relay sync responses', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-b',
            directorIsFresh: true
        });
        const match = createMatch(fake, {
            readSnapshot: () => ({ tick: 99 })
        });
        await match.start();

        await match.requestSync({ reason: 'join-late' });

        expect(fake.relay.requestSync).toHaveBeenCalledWith(
            expect.objectContaining({
                kind: 'sync-request',
                payload: { reason: 'join-late' }
            })
        );

        fake.setDirector('peer-a', true);
        const snapshot = await fake.relayConfig?.readSnapshot?.();
        expect(snapshot).toMatchObject({
            kind: 'snapshot',
            senderId: 'peer-a',
            payload: { tick: 99 }
        });
    });

    it('hands the fresh local director\'s own sync request to its handler and its relay\'s snapshot window, sending no snapshot itself', async () => {
        const fake = createFakeRallar({ directorPeerId: 'peer-a', directorIsFresh: true });
        const effects = recordOwnSyncRequestEffects(fake);
        const match = createMatch(fake, {
            onSyncRequest: (request) => {
                effects.push({ effect: 'onSyncRequest', envelope: toTestJsonValue(request) });
            },
            readSnapshot: () => ({ tick: 99 })
        });
        await match.start();

        const result = await match.requestSync({ reason: 'arena-join' });

        expect(result).toEqual({ status: 'sent', transport: 'local' });
        const syncRequest = expect.objectContaining({ kind: 'sync-request', payload: { reason: 'arena-join' } });
        expect(effects).toEqual([
            { effect: 'onSyncRequest', envelope: syncRequest },
            { effect: 'relay.requestSync', envelope: syncRequest }
        ]);
    });

    it('does not hand the fresh local director\'s own sync request to its relay when the match reads no snapshot', async () => {
        const fake = createFakeRallar({ directorPeerId: 'peer-a', directorIsFresh: true });
        const effects = recordOwnSyncRequestEffects(fake);
        const match = createMatch(fake, {
            onSyncRequest: (request) => {
                effects.push({ effect: 'onSyncRequest', envelope: toTestJsonValue(request) });
            }
        });
        await match.start();

        expect(await match.requestSync({ reason: 'arena-join' })).toEqual({ status: 'sent', transport: 'local' });
        expect(effects).toEqual([
            { effect: 'onSyncRequest', envelope: expect.objectContaining({ kind: 'sync-request' }) }
        ]);
    });

    it('sends a sync request made before a fresh director is known once one is, without waiting for a peer', async () => {
        const fake = createFakeRallar({ directorPeerId: 'peer-b', directorIsFresh: false });
        const effects = recordOwnSyncRequestEffects(fake);
        const match = createMatch(fake, { readSnapshot: () => ({ tick: 99 }) });
        await match.start();
        // No peer lane ever opens, so a request that waited for one would never be sent.
        fake.waitForRoomLane.mockImplementation(() => new Promise(() => {}));

        const result = await match.requestSync({ reason: 'arena-join' });

        expect(result.status).toBe('no-director');
        expect(effects).toEqual([]);

        fake.setDirector('peer-b', true);
        await fake.emitDirectorStatus();
        await fake.emitDirectorStatus();

        await vi.waitFor(() =>
            expect(effects).toEqual([{
                effect: 'relay.requestSync',
                envelope: expect.objectContaining({ kind: 'sync-request', payload: { reason: 'arena-join' } })
            }])
        );
    });

    it('sets recovery status when the director is stale', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-b',
            directorIsFresh: false
        });
        const match = createMatch(fake);

        await match.start();

        expect(match.status()).toMatchObject({
            phase: 'recovering',
            directorPeerId: 'peer-b',
            directorIsFresh: false,
            recovery: {
                status: 'recovering',
                reason: 'No fresh director is available.'
            }
        });

        fake.setDirector('peer-b', true);
        await fake.emitDirectorStatus();
        expect(match.status()).toMatchObject({
            phase: 'active',
            directorIsFresh: true,
            recovery: { status: 'idle' }
        });
    });

    it('stops subscriptions and prevents later handler calls', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-b',
            directorIsFresh: true
        });
        const receivedSnapshots: RallarGameEnvelope<Snapshot>[] = [];
        const match = createMatch(fake, {
            onSnapshot: (snapshot) => {
                receivedSnapshots.push(snapshot);
            }
        });
        await match.start();

        match.stop();
        await fake.emitRealtime(
            'game-snapshot',
            'peer-b',
            envelope({ kind: 'snapshot', senderId: 'peer-b', payload: { tick: 1 }, seq: 1 })
        );

        expect(match.status()).toMatchObject({
            phase: 'stopped',
            stopped: true
        });
        expect(receivedSnapshots).toEqual([]);
        expect(fake.relayStopped).toBe(true);
    });

    it('relays an intent with the resource it claims and reads the relay\'s held-by-other as its own', async () => {
        const fake = createFakeRallar({ directorPeerId: 'peer-b', directorIsFresh: true });
        const match = createMatch(fake);
        await match.start();
        const refused: RallarDirectorRelaySendResult = {
            status: 'held-by-other',
            reason: 'The server relay refused the message: held-by-other.'
        };
        vi.mocked(fake.relay.sendIntent).mockResolvedValueOnce(refused);

        const result = await match.sendIntent({ action: 'pickup' }, { resourceId: 'pickup-1', ttlMs: 4_000 });

        expect(fake.relay.sendIntent).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'intent', payload: { action: 'pickup' } }),
            { resourceId: 'pickup-1', ttlMs: 4_000 }
        );
        expect(result).toEqual({
            status: 'held-by-other',
            transport: 'director-relay',
            relay: refused,
            reason: refused.reason
        });
    });

    it('routes the fresh local director\'s own intent to its own handler, claiming nothing', async () => {
        const fake = createFakeRallar({ directorPeerId: 'peer-a', directorIsFresh: true });
        const receivedIntents: RallarGameEnvelope<Intent>[] = [];
        const match = createMatch(fake, {
            onIntent: (intent) => {
                receivedIntents.push(intent);
            }
        });
        await match.start();

        expect(await match.sendIntent({ action: 'pickup' }, { resourceId: 'pickup-1', ttlMs: 4_000 }))
            .toEqual({ status: 'sent', transport: 'local' });
        expect(receivedIntents.map((intent) => intent.payload)).toEqual([{ action: 'pickup' }]);
        expect(fake.relay.sendIntent).not.toHaveBeenCalled();
    });

    it('returns stopped for network methods after stop without touching transports', async () => {
        const fake = createFakeRallar({
            directorPeerId: 'peer-a',
            directorIsFresh: true
        });
        const match = createMatch(fake, {
            readSnapshot: () => ({ tick: 99 })
        });
        await match.start();
        match.stop();
        fake.failOnRelayCreation();
        vi.mocked(fake.relay.sendIntent).mockImplementation(() => {
            throw new Error('A stopped match cannot send an intent.');
        });
        vi.mocked(fake.relay.sendOutput).mockImplementation(() => {
            throw new Error('A stopped match cannot send an output.');
        });
        vi.mocked(fake.relay.sendSnapshot).mockImplementation(() => {
            throw new Error('A stopped match cannot send a snapshot.');
        });
        vi.mocked(fake.relay.requestSync).mockImplementation(() => {
            throw new Error('A stopped match cannot request sync.');
        });
        fake.realtimeSendJson.mockImplementation(() => {
            throw new Error('A stopped match cannot send realtime data.');
        });
        fake.wsSend.mockImplementation(() => {
            throw new Error('A stopped match cannot send websocket data.');
        });
        fake.waitForRoomLane.mockImplementation(() => {
            throw new Error('A stopped match cannot wait for room lanes.');
        });

        const sendResults = await Promise.all([
            match.sendInput({ x: 1 }),
            match.sendIntent({ action: 'dash' }),
            match.publishSnapshot({ tick: 2 }),
            match.publishEvent({ kind: 'hit' }),
            match.requestSync({ reason: 'late-join' }),
            match.sendPresence({ x: 3 })
        ]);
        const readiness = await match.waitForReadyLanes();

        expect(sendResults).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ status: 'stopped' })
            ])
        );
        expect(sendResults.every((result) => result.status === 'stopped')).toBe(true);
        expect(readiness).toMatchObject({
            status: 'aborted',
            reason: 'Rallar Game match is stopped.'
        });
    });
});

/** What a director's own sync request reached, in order: its handler, its relay's sync request or a snapshot send. */
interface OwnSyncRequestEffect {
    readonly effect: 'onSyncRequest' | 'relay.requestSync' | 'relay.sendSnapshot';
    /** The envelope as JSON, as the wire would carry it. */
    readonly envelope: ApiJsonValue | undefined;
}

/** The fake relay's sync request and snapshot sends, recorded into the log the test's handler also writes. */
function recordOwnSyncRequestEffects(fake: FakeRallar): OwnSyncRequestEffect[] {
    const effects: OwnSyncRequestEffect[] = [];
    vi.mocked(fake.relay.requestSync).mockImplementation(async (envelope) => {
        effects.push({ effect: 'relay.requestSync', envelope: toTestJsonValue(envelope) });
        return { status: 'sent' };
    });
    vi.mocked(fake.relay.sendSnapshot).mockImplementation(async (envelope) => {
        effects.push({ effect: 'relay.sendSnapshot', envelope: toTestJsonValue(envelope) });
        return { status: 'sent' };
    });
    return effects;
}

function createMatch(
    fake: FakeRallar,
    overrides: Partial<RallarGameMatchConfig<Input, Intent, Snapshot, Event>> = {}
) {
    return createRallarGameMatch<Input, Intent, Snapshot, Event>({
        rallar: fake.rallar,
        nowEpochMs: Date.now,
        protocol: 'test.game.v1',
        topicId: 'game.topic',
        ...overrides
    });
}

function envelope<T>(input: TestEnvelopeInput<T>): RallarGameEnvelope<T> {
    const { kind, senderId, payload, seq, matchId } = input;
    return createRallarGameEnvelope({
        protocol: 'test.game.v1',
        kind,
        roomRef,
        matchId,
        senderId,
        senderGenerationId: `generation-${senderId}`,
        seq,
        directorEpoch: 1,
        sentAtEpochMs: 1_000 + seq,
        payload
    });
}

async function emitRelaySnapshot(
    fake: FakeRallar,
    matchId?: string
): Promise<void> {
    const snapshot = envelope({ kind: 'snapshot', senderId: 'peer-a', payload: { tick: 1 }, seq: 2, matchId: matchId });
    await fake.relayConfig?.onSnapshot?.({
        transport: 'rtc',
        senderId: 'peer-a',
        data: toTestJsonValue(snapshot) ?? null,
        envelope: {
            protocol: 'rallar.director.relay.v1',
            topicId: 'game.topic',
            typeId: 'game.topic.snapshot.v1',
            roomId: 'room-1',
            epoch: 1,
            sentAtEpochMs: 1_002,
            payload: toTestJsonValue(snapshot) ?? null
        },
        receivedAtEpochMs: 1_003
    });
}

async function emitRelayIntent(fake: FakeRallar, seq: number, transport: 'rtc' | 'ws' = 'rtc'): Promise<void> {
    const intent = toTestJsonValue(
        envelope({ kind: 'intent', senderId: 'peer-b', payload: { action: `move-${seq}` }, seq })
    ) ?? null;
    await fake.relayConfig?.onIntent?.({
        transport,
        senderId: 'peer-b',
        data: intent,
        envelope: {
            protocol: 'rallar.director.relay.v1',
            topicId: 'game.topic',
            typeId: 'game.topic.intent.v1',
            roomId: 'room-1',
            epoch: 1,
            sentAtEpochMs: 1_000 + seq,
            payload: intent
        },
        receivedAtEpochMs: 1_100 + seq
    }, fake.relay);
}

interface FakeRallarOptions {
    readonly directorPeerId?: string;
    readonly directorIsFresh?: boolean;
    readonly localRole?: 'owner' | 'admin' | 'member' | 'spectator';
    readonly localStatus?: 'active' | 'left' | 'removed' | 'banned' | 'invited';
    readonly localSessionIds?: readonly string[];
    readonly localMemberKnown?: boolean;
    readonly remoteMemberKnown?: boolean;
}

interface FakeRallarState {
    directorStatus: RallarDirectorStatus;
    relayConfig:
        | Pick<
            RallarDirectorRelayConfig<ApiJsonValue, ApiJsonValue>,
            | 'topicId'
            | 'intentTypeId'
            | 'outputTypeId'
            | 'snapshotTypeId'
            | 'syncRequestTypeId'
            | 'heartbeatTypeId'
            | 'readSnapshot'
            | 'onSnapshot'
            | 'onIntent'
        >
        | undefined;
    relayStopped: boolean;
    realtimeSendCount: number;
    roomRealtimeSendCount: number;
    appointmentMustFail: boolean;
    relayCreationMustFail: boolean;
    roomRealtimeSendResult: RallarRoomRealtimeSendResult | undefined;
}

interface FakeRallarHandlers {
    readonly roomChangeHandlers: Array<RallarStateListener<RallarRoomState>>;
    readonly peopleChangeHandlers: Array<RallarStateListener<RallarPeopleState>>;
    readonly directorStatusHandlers: Array<(status: RallarDirectorStatus) => void | Promise<void>>;
    readonly rtcStatusHandlers: RallarRtcStatusListener[];
    readonly wsMessageListeners: Array<RallarMessageListener<ApiJsonValue>>;
    readonly realtimeJsonListeners: Map<string, Array<RallarRealtimeListener<ApiJsonValue>>>;
}

interface FakeRelayPorts {
    readonly relay: {
        status(): RallarDirectorStatus;
        sendIntent<T>(intent: T, lifetime?: RallarDirectorIntentLifetime | RallarDirectorRelayClaim): Promise<RallarDirectorRelaySendResult>;
        sendOutput<T>(output: T): Promise<RallarDirectorRelaySendResult>;
        sendHeartbeat(): Promise<RallarDirectorRelaySendResult>;
        sendSnapshot<T>(snapshot?: T): Promise<RallarDirectorRelaySendResult>;
        requestSync<T>(payload?: T): Promise<RallarDirectorRelaySendResult>;
        stop(): void;
    };
    readonly createRelay: RallarGameRallarFacade['director']['createRelay'];
    readonly appoint: Mock<RallarGameRallarFacade['director']['appoint']>;
}

interface FakeRealtimePorts {
    readonly realtimeSendJson: Mock<RallarGameRallarFacade['realtime']['sendJson']>;
    readonly roomRealtimeSend: Mock<
        <T>(
            defaults: RallarRoomRealtimeJsonDefaults,
            data: T,
            options?: RallarRoomRealtimeJsonSendOptions<T>
        ) => Promise<RallarRoomRealtimeSendResult>
    >;
}

interface FakeWaitPorts {
    readonly waitForRoomLane: Mock<RallarGameRallarFacade['rtc']['waitForRoomLane']>;
    readonly waitForPresence: Mock<RallarGameRallarFacade['rooms']['waitForPresence']>;
}

interface FakeRallar extends FakeRallarHandlers, FakeRelayPorts, FakeRealtimePorts, FakeWaitPorts {
    readonly wsSend: Mock<RallarGameRallarFacade['messages']['ws']['send']>;
    readonly rallar: RallarGameRallarFacade;
    readonly relayStopped: boolean;
    readonly realtimeSendCount: number;
    readonly roomRealtimeSendCount: number;
    readonly relayConfig: FakeRallarState['relayConfig'];
    failOnAppointment(): void;
    failOnRelayCreation(): void;
    setDirector(peerId: string | undefined, isFresh: boolean): void;
    setRoomRealtimeSendResult(result: RallarRoomRealtimeSendResult | undefined): void;
    emitDirectorStatus(): Promise<void>;
    emitCapability(capability: { readonly peerId: string; readonly reportedAtEpochMs: number; readonly scoreBias?: number; }): Promise<void>;
    emitRealtime(laneId: string, peerId: string, data: object): Promise<void>;
}

interface FakeRallarAssembly {
    readonly baseFacade: RallarGameRallarFacade;
    readonly handlers: FakeRallarHandlers;
    readonly session: AuthSession;
    readonly roomState: RallarRoomState;
    readonly state: FakeRallarState;
    readonly relayPorts: FakeRelayPorts;
    readonly realtimePorts: FakeRealtimePorts;
    readonly waitPorts: FakeWaitPorts;
    readonly wsSend: ReturnType<typeof createFakeWsSend>;
}

interface EmitFakeRealtimeInput {
    readonly assembly: FakeRallarAssembly;
    readonly laneId: string;
    readonly peerId: string;
    readonly data: object;
}

function createFakeRallar(options: FakeRallarOptions = {}): FakeRallar {
    const handlers = createFakeRallarHandlers();
    const session = createFakeRallarSession();
    const roomState = createFakeRallarRoomState(options);
    const state = createFakeRallarState(options);
    const relayPorts = createFakeRelayPorts(state);
    const realtimePorts = createFakeRealtimePorts(state);
    const waitPorts = createFakeWaitPorts(session, roomState);
    const wsSend = createFakeWsSend();
    const baseFacade = createRallarFacade();
    const assembly = { baseFacade, handlers, session, roomState, state, relayPorts, realtimePorts, waitPorts, wsSend };
    return {
        ...handlers,
        ...relayPorts,
        ...realtimePorts,
        ...waitPorts,
        wsSend,
        failOnRelayCreation: () => {
            state.relayCreationMustFail = true;
        },
        failOnAppointment: () => {
            state.appointmentMustFail = true;
        },
        get relayStopped() {
            return state.relayStopped;
        },
        get realtimeSendCount() {
            return state.realtimeSendCount;
        },
        get roomRealtimeSendCount() {
            return state.roomRealtimeSendCount;
        },
        get relayConfig() {
            return state.relayConfig;
        },
        rallar: createFakeRallarFacade(assembly),
        setDirector(peerId: string | undefined, isFresh: boolean) {
            state.directorStatus = createDirectorStatus(peerId, isFresh);
        },
        setRoomRealtimeSendResult(result: RallarRoomRealtimeSendResult | undefined) {
            state.roomRealtimeSendResult = result;
        },
        emitDirectorStatus: () => emitFakeDirectorStatus(assembly),
        emitCapability: (capability: Readonly<{ peerId: string; reportedAtEpochMs: number; scoreBias?: number; }>) => emitFakeCapability(assembly, capability),
        emitRealtime: (laneId: string, peerId: string, data: object) => emitFakeRealtime({ assembly, laneId, peerId, data })
    };
}

function createFakeRallarHandlers(): FakeRallarHandlers {
    return {
        roomChangeHandlers: [],
        peopleChangeHandlers: [],
        directorStatusHandlers: [],
        rtcStatusHandlers: [],
        wsMessageListeners: [],
        realtimeJsonListeners: new Map<string, Array<RallarRealtimeListener<ApiJsonValue>>>()
    };
}

function createFakeRallarSession(): AuthSession {
    return {
        clientId: 'principal-a',
        sessionId: 'peer-a',
        username: 'alice',
        accessToken: 'token',
        expiresAtEpochMs: Date.now() + 60_000
    };
}

function createFakeRallarRoomState(options: FakeRallarOptions): RallarRoomState {
    const localMember: RallarRoomMember = {
        principalId: 'principal-a',
        username: 'alice',
        role: options.localRole ?? 'owner',
        status: options.localStatus ?? 'active',
        isOwner: (options.localRole ?? 'owner') === 'owner',
        isOnline: (options.localSessionIds ?? ['peer-a']).length > 0,
        sessionIds: options.localSessionIds ?? ['peer-a'],
        topicGrants: {}
    };
    const remoteMember: RallarRoomMember = {
        principalId: 'principal-b',
        username: 'bob',
        role: 'member',
        status: 'active',
        isOwner: false,
        isOnline: true,
        sessionIds: ['peer-b'],
        topicGrants: {}
    };
    return createGameRoomStateFixture(roomRef, [
        ...(options.localMemberKnown === false ? [] : [localMember]),
        ...(options.remoteMemberKnown === false ? [] : [remoteMember])
    ]);
}

function createFakeRallarState(options: FakeRallarOptions): FakeRallarState {
    return {
        directorStatus: createDirectorStatus(options.directorPeerId, options.directorIsFresh ?? false),
        relayConfig: undefined,
        relayStopped: false,
        realtimeSendCount: 0,
        roomRealtimeSendCount: 0,
        appointmentMustFail: false,
        relayCreationMustFail: false,
        roomRealtimeSendResult: undefined
    };
}

function createFakeRelayPorts(state: FakeRallarState): FakeRelayPorts {
    const relay = {
        status: () => state.directorStatus,
        sendIntent: vi.fn(async <T>(_intent: T, _lifetime?: RallarDirectorIntentLifetime | RallarDirectorRelayClaim) => ({ status: 'sent' as const })),
        sendOutput: vi.fn(async <T>(_output: T) => ({ status: 'sent' as const })),
        sendHeartbeat: vi.fn(async () => ({ status: 'sent' as const })),
        sendSnapshot: vi.fn(async <T>(_snapshot?: T) => ({ status: 'sent' as const })),
        requestSync: vi.fn(async <T>(_payload?: T) => ({ status: 'sent' as const })),
        stop: vi.fn(() => {
            state.relayStopped = true;
        })
    };
    const createRelay = <TIntent, TOutput, TSnapshot = TOutput>(
        config: RallarDirectorRelayConfig<TIntent, TOutput, TSnapshot>
    ): RallarDirectorRelayHandle<TIntent, TOutput, TSnapshot> => {
        if (state.relayCreationMustFail) {
            throw new Error('Relay creation forbidden by this test.');
        }
        state.relayConfig = {
            topicId: config.topicId,
            intentTypeId: config.intentTypeId,
            outputTypeId: config.outputTypeId,
            snapshotTypeId: config.snapshotTypeId,
            syncRequestTypeId: config.syncRequestTypeId,
            heartbeatTypeId: config.heartbeatTypeId,
            readSnapshot: async () => toTestJsonValue(await config.readSnapshot?.()),
            onSnapshot: config.onSnapshot as RallarDirectorRelayConfig<ApiJsonValue, ApiJsonValue>['onSnapshot'],
            onIntent: config.onIntent as RallarDirectorRelayConfig<ApiJsonValue, ApiJsonValue>['onIntent']
        };
        return relay;
    };
    const appoint = vi.fn(async () => {
        if (state.appointmentMustFail) {
            throw new Error('Appointment was forbidden by this test.');
        }
        state.directorStatus = createDirectorStatus('peer-a', true);
        return state.directorStatus;
    });
    return { relay, createRelay, appoint };
}

function createFakeWsSend() {
    return vi.fn(async <T>(_input: RallarWsSendInput<T>): Promise<RallarMessageHandle> =>
        createMessageDelivery('ws', { kind: 'admitted', durable: true, queuedAttempts: 1 }).handle
    );
}

function createFakeRealtimePorts(state: FakeRallarState): FakeRealtimePorts {
    const realtimeSendJson = vi.fn(
        async <T>(
            input: RallarRealtimeJsonSendInput<T>
        ): Promise<readonly RallarRealtimeSendResult[]> => {
            state.realtimeSendCount += 1;
            return (input.peerIds ?? ['peer-b']).map((peerId) => ({
                peerId,
                laneId: input.laneId ?? 'realtime',
                result: { status: 'sent' as const, bufferedAmount: 0 }
            }));
        }
    );
    const roomRealtimeSend = vi.fn(async <T>(
        defaults: RallarRoomRealtimeJsonDefaults,
        data: T,
        options: RallarRoomRealtimeJsonSendOptions<T> = {}
    ): Promise<RallarRoomRealtimeSendResult> => {
        state.roomRealtimeSendCount += 1;
        if (state.roomRealtimeSendResult) {
            return state.roomRealtimeSendResult;
        }
        const results = await realtimeSendJson({ ...defaults, ...options, data });
        return {
            transport: 'rtc' as const,
            status: 'sent' as const,
            laneId: defaults.laneId ?? 'realtime',
            roomId: defaults.roomId,
            roomRef: defaults.roomRef,
            peerIds: results.map((result) => result.peerId),
            desiredPeerIds: results.map((result) => result.peerId),
            results
        };
    });
    return { realtimeSendJson, roomRealtimeSend };
}

function createFakeWaitPorts(
    session: AuthSession,
    roomState: RallarRoomState
): FakeWaitPorts {
    const waitForRoomLane = vi.fn(async (
        _room: string | GroupRef,
        laneId: string,
        _options?: RallarRtcRoomLaneWaitOptions
    ): Promise<RallarRtcRoomLaneWaitResult> => ({
        transport: 'rtc' as const,
        roomId: 'room-1',
        laneId,
        status: 'open' as const,
        rtcStatus: {
            sessionId: session.sessionId,
            laneId,
            knownPeerIds: ['peer-b'],
            activePeerIds: ['peer-b'],
            peerIdsWithNoReconnectableLanes: [],
            readyPeerIds: ['peer-b'],
            peers: []
        },
        ready: [],
        notReady: [],
        readyPeerIds: ['peer-b'],
        notReadyPeerIds: [],
        missingPeerIds: [],
        extraPeerIds: [],
        observedCount: 1,
        expectedCount: 1
    }));
    const waitForPresence = vi.fn(async (): Promise<RallarRoomPresenceWaitResult> => ({
        status: 'ready' as const,
        roomId: 'room-1',
        roomRef,
        activeSessionIds: roomState.members.flatMap((member) => member.sessionIds),
        observedSessionIds: roomState.members.flatMap((member) => member.sessionIds),
        missingSessionIds: [],
        extraSessionIds: [],
        observedCount: roomState.members.flatMap((member) => member.sessionIds).length,
        expectedCount: 1,
        timedOut: false
    }));
    return { waitForRoomLane, waitForPresence };
}

function createFakeRtcStatus(input: FakeRallarAssembly): RallarRtcStatus {
    return {
        sessionId: input.session.sessionId,
        laneId: 'game-input',
        knownPeerIds: ['peer-b'],
        activePeerIds: ['peer-b'],
        peerIdsWithNoReconnectableLanes: [],
        readyPeerIds: ['peer-b'],
        peers: []
    };
}

function createFakeRoomTransportStatus(input: FakeRallarAssembly): RallarRoomTransportStatus {
    const rtc: RallarRoomTransportStatus['rtc'] = {
        desired: true,
        mode: 'lazy',
        state: 'open',
        desiredPeerIds: ['peer-b'],
        knownPeerIds: ['peer-b'],
        activePeerIds: ['peer-b'],
        readyPeerIds: ['peer-b'],
        failedPeerIds: [],
        peers: [],
        laneId: 'game-input'
    };
    return { ws: createFakeWsStatus(input), rtc };
}

function createFakeWsStatus(input: FakeRallarAssembly): RallarWsStatus {
    return {
        sessionId: input.session.sessionId,
        connectState: 'connected',
        readyState: 'open',
        isOpen: true,
        reconnecting: false,
        reconnectEnabled: true,
        reconnectAttempts: 0,
        maxReconnectAttempts: 5,
        reconnectExhausted: false
    };
}

function createFakeRallarFacade(input: FakeRallarAssembly): RallarGameRallarFacade {
    return {
        deadlineAfter: (durationMs) => Date.now() + durationMs,
        session: () => input.session,
        subscriptions: createSubscriptionScope,
        rooms: createFakeRoomsFacade(input),
        people: createFakePeopleFacade(input),
        director: createFakeDirectorFacade(input),
        rtc: createFakeRtcFacade(input),
        realtime: createFakeRealtimeFacade(input),
        messages: createFakeMessagesFacade(input),
        ws: createFakeWsFacade(input)
    };
}

function createFakeRoomsFacade(input: FakeRallarAssembly): RallarGameRallarFacade['rooms'] {
    return {
        ...input.baseFacade.rooms,
        state: () => input.roomState,
        waitForPresence: input.waitPorts.waitForPresence,
        onChange: (handler: RallarStateListener<RallarRoomState>) => {
            input.handlers.roomChangeHandlers.push(handler);
            return () => remove(input.handlers.roomChangeHandlers, handler);
        }
    };
}

function createFakePeopleFacade(input: FakeRallarAssembly): RallarGameRallarFacade['people'] {
    return {
        ...input.baseFacade.people,
        state: (): RallarPeopleState => ({ people: [] }),
        onChange: (handler: RallarStateListener<RallarPeopleState>) => {
            input.handlers.peopleChangeHandlers.push(handler);
            return () => remove(input.handlers.peopleChangeHandlers, handler);
        }
    };
}

function createFakeDirectorFacade(input: FakeRallarAssembly): RallarGameRallarFacade['director'] {
    return {
        ...input.baseFacade.director,
        status: () => input.state.directorStatus,
        onStatus: (handler: (status: RallarDirectorStatus) => void | Promise<void>) => {
            input.handlers.directorStatusHandlers.push(handler);
            return () => remove(input.handlers.directorStatusHandlers, handler);
        },
        appoint: input.relayPorts.appoint,
        createRelay: input.relayPorts.createRelay
    };
}

function createFakeRtcFacade(input: FakeRallarAssembly): RallarGameRallarFacade['rtc'] {
    return {
        ...input.baseFacade.rtc,
        status: () => createFakeRtcStatus(input),
        onStatus: (handler: RallarRtcStatusListener) => {
            input.handlers.rtcStatusHandlers.push(handler);
            return () => remove(input.handlers.rtcStatusHandlers, handler);
        },
        waitForRoomLane: input.waitPorts.waitForRoomLane
    };
}

function createFakeRealtimeFacade(input: FakeRallarAssembly): RallarGameRallarFacade['realtime'] {
    return {
        ...input.baseFacade.realtime,
        sendJson: input.realtimePorts.realtimeSendJson,
        room: <T>(defaults: RallarRoomRealtimeJsonDefaults = {}) => ({
            send: async (data: T, options: RallarRoomRealtimeJsonSendOptions<T> = {}) => await input.realtimePorts.roomRealtimeSend(defaults, data, options),
            on: (listener: RallarRealtimeListener<T>) => subscribeFakeRealtime(input, defaults.laneId ?? 'realtime', listener),
            status: () => createFakeRoomTransportStatus(input),
            wait: async () => createFakeRoomTransportStatus(input)
        }),
        onJson: <T>(
            laneId: string,
            listener: RallarRealtimeListener<T>
        ) => subscribeFakeRealtime(input, laneId, listener),
        health: () => []
    };
}

function subscribeFakeRealtime<T>(
    input: FakeRallarAssembly,
    laneId: string,
    listener: RallarRealtimeListener<T>
): () => void {
    const listeners = input.handlers.realtimeJsonListeners.get(laneId) ?? [];
    const storedListener = listener as RallarRealtimeListener<ApiJsonValue>;
    listeners.push(storedListener);
    input.handlers.realtimeJsonListeners.set(laneId, listeners);
    return () => remove(listeners, storedListener);
}

function createFakeMessagesFacade(input: FakeRallarAssembly): RallarGameRallarFacade['messages'] {
    return {
        ...input.baseFacade.messages,
        ws: {
            ...input.baseFacade.messages.ws,
            send: input.wsSend,
            onMessage: <T = never>(
                _selector: RallarMessageSelectorInput,
                listener: RallarMessageListener<T>
            ) => {
                const storedListener = listener as RallarMessageListener<ApiJsonValue>;
                input.handlers.wsMessageListeners.push(storedListener);
                return () => remove(input.handlers.wsMessageListeners, storedListener);
            }
        }
    };
}

function createFakeWsFacade(input: FakeRallarAssembly): RallarGameRallarFacade['ws'] {
    const status = () => createFakeWsStatus(input);
    return {
        status,
        onStatus: () => () => undefined,
        onLifecycle: () => () => undefined,
        waitForOpen: async () => ({
            transport: 'ws',
            status: 'open',
            wsStatus: status()
        })
    };
}

async function emitFakeDirectorStatus(input: FakeRallarAssembly): Promise<void> {
    await Promise.all(
        input.handlers.directorStatusHandlers.map((handler) => handler(input.state.directorStatus))
    );
}

async function emitFakeCapability(
    input: FakeRallarAssembly,
    capability: Readonly<{ peerId: string; reportedAtEpochMs: number; scoreBias?: number; }>
): Promise<void> {
    const payload = toTestJsonValue(envelope({ kind: 'capability', senderId: capability.peerId, payload: capability, seq: 100 })) ?? null;
    const raw = {
        id: { v: 4 as const, msgId: 'capability-message', ts: 1_100, senderId: capability.peerId, traceId: 'trace-rallar-game-match' },
        route: { topicId: 'game.topic', resourceId: 'capability', contextId: 'room-1' },
        payload: { typeId: 'game.topic.capability.v1', contentType: 'application/json' as const, resource: JSON.stringify(payload) }
    };
    const message: RallarMessage<ApiJsonValue> = {
        transport: 'ws',
        typeId: 'game.topic.capability.v1',
        topicId: 'game.topic',
        contextId: 'room-1',
        resourceId: 'capability',
        senderId: capability.peerId,
        traceId: raw.id.traceId,
        payload,
        raw,
        receivedAtEpochMs: 1_100,
        reply: vi.fn()
    };
    await Promise.all(input.handlers.wsMessageListeners.map((listener) => listener(message)));
}

async function emitFakeRealtime(input: EmitFakeRealtimeInput): Promise<void> {
    const listeners = input.assembly.handlers.realtimeJsonListeners.get(input.laneId) ?? [];
    const data = toTestJsonValue(input.data) ?? null;
    const message: RallarRealtimeMessage<ApiJsonValue> = {
        peerId: input.peerId,
        laneId: input.laneId,
        data,
        event: new MessageEvent('message', { data: JSON.stringify(data) }),
        receivedAtEpochMs: 2_000
    };
    await Promise.all(listeners.map((listener) => listener(message)));
}

function createDirectorStatus(
    directorPeerId: string | undefined,
    isFresh: boolean
): RallarDirectorStatus {
    const appointment = directorPeerId
        ? {
            version: 1 as const,
            mode: 'appointed-spa' as const,
            sessionId: directorPeerId,
            principalId: directorPeerId === 'peer-a'
                ? 'principal-a'
                : 'principal-b',
            epoch: 1,
            appointedAtEpochMs: 1_000,
            heartbeatTtlMs: 10_000
        }
        : undefined;

    return {
        roomId: 'room-1',
        roomRef,
        role: !appointment
            ? 'none'
            : directorPeerId === 'peer-a'
            ? 'director'
            : 'client',
        state: !appointment ? 'none' : isFresh ? 'fresh' : 'stale',
        appointment,
        isDirector: directorPeerId === 'peer-a',
        isFresh,
        active: Boolean(appointment),
        freshness: !appointment ? 'none' : isFresh ? 'fresh' : 'stale',
        nowEpochMs: Date.now()
    };
}

function createSubscriptionScope(): RallarSubscriptionScope {
    const unsubscribes: Array<() => void> = [];
    return {
        add(unsubscribe?: (() => void) | null) {
            if (unsubscribe) {
                unsubscribes.push(unsubscribe);
            }
            return this;
        },
        unsubscribe() {
            while (unsubscribes.length > 0) {
                unsubscribes.pop()?.();
            }
        },
        size() {
            return unsubscribes.length;
        }
    };
}

function remove<T>(values: T[], value: T): void {
    const index = values.indexOf(value);
    if (index >= 0) {
        values.splice(index, 1);
    }
}

function toTestJsonValue<T>(value: T): ApiJsonValue | undefined {
    const serialized = JSON.stringify(value);
    // The wire boundary accepts JSON; each generic callback owns its application payload contract.
    return serialized === undefined ? undefined : JSON.parse(serialized) as ApiJsonValue;
}

interface TestEnvelopeInput<T> {
    readonly kind: RallarGameEnvelope<T>['kind'];
    readonly senderId: string;
    readonly payload: T;
    readonly seq: number;
    readonly matchId?: string;
}
