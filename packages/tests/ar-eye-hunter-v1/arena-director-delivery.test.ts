// @vitest-environment happy-dom
// First: its auth mock must be in place before a shared-web module binds the page's tab session (D1135).
import {
    createRallarTestFacade,
    getRallarFacadeMocks,
    resetRallarFacadeTestRuntime,
    setRallarFacadeRoomSnapshots
} from '../shared-web/messages/rallar-facade-test-runtime.ts';

import {
    answerDirectorOfferWithoutArena,
    arenaMembershipSnapshot,
    arenaRoomRef,
    ArenaRuntimeTestHarness,
    emitAuthState,
    emptyPeerReadiness,
    freshDirectorStatus,
    mockMatch,
    mockRallar,
    session,
    waitForState
} from './arena-runtime-test-harness.ts';
import { createPlayerPoseFixture } from './player-pose-fixture.ts';

import { act } from 'react';

import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { BrowserDirectorOutputChannels } from '@shared-web/browser/director/browser-director-output-channels.ts';
import { BrowserDirectorRelayTransport } from '@shared-web/browser/director/browser-director-relay-transport.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';

import {
    createRallarGameEnvelope,
    type RallarGameEnvelope,
    type RallarGameEnvelopeListener,
    type RallarGameMatchStatus,
    type RallarGamePeerReadiness,
    type RallarGameSendResult
} from '@shared-web/game/mod.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';

import { type ArenaSnapshot, type MatchEndedAccepted, type ShotAccepted, type ShotIntent } from '@ar-eye-hunter/arena-contracts.ts';
import {
    createInitialArenaState,
    toArenaSnapshot
} from '@ar-eye-hunter/simulation.ts';
import {
    GAME_DIRECTOR_TOPIC_ID,
    type ArenaDirectorPoseFrame,
    type GameRealtimeMessage,
    type PlayerPose
} from '../../../apps/ar-eye-hunter-v1/src/game/arena-contracts.ts';
import {
    createArenaRallarGameMatch,
    type ArenaRallarGameMatchHandle
} from '../../../apps/ar-eye-hunter-v1/src/game/rallar-game-match-adapter.ts';

import { finishArenaMatchIfDue, startArenaMatch } from '@ar-eye-hunter/arena-match.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';
import { createMessageDelivery, type MessageDeliveryFixture } from '../shared-web/messages/test-message-delivery.ts';
import { toExpiredRoomState } from '../shared-web/rooms/to-expired-room-state.ts';

/** The director's own Rallar session and room cache, for the one case that sends a match output through the real relay. */
const directorRallar = getRallarFacadeMocks();

describe('arena director delivery and appointment', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => arena.dispose());

    it.each(
        [
            [undefined, 'pending', undefined],
            [{ kind: 'admitted', durable: false, queuedAttempts: 1 }, 'pending', undefined],
            [{ kind: 'admitted', durable: false, queuedAttempts: 0 }, 'pending', undefined],
            [{ kind: 'deferred', reason: 'not-yet-in-sync', detail: 'waiting for authority' }, 'pending', undefined],
            [{ kind: 'refused', reason: 'unauthorized', detail: 'membership denied' }, 'failed', 'membership denied'],
            [{ kind: 'failed', detail: 'queue unavailable' }, 'failed', 'queue unavailable'],
            [{ kind: 'expired', detail: 'deadline elapsed' }, 'expired', 'deadline elapsed'],
            [{ kind: 'superseded', detail: 'newer report' }, 'superseded', 'newer report']
        ] satisfies readonly [ALDeliveryAdmissionVerdict | undefined, string, string | undefined][]
    )('observes initial capability delivery %j', async (verdict, state, reason) => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const delivery = createMessageDelivery('ws', verdict);
        mockMatch.reportCapability.mockResolvedValueOnce({ status: 'sent', ws: delivery.handle });
        await act(async () => {
            await arena.current?.appointSelfAsDirector();
        });
        expect(arena.current?.directorAttempt).toMatchObject({ status: 'not-elected', capabilityDelivery: { state, reason } });
    });

    it('keeps delivery observation after appointment completion and preserves both outcomes', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const delivery = createMessageDelivery('ws', undefined);
        const appointment = Promise.withResolvers<Awaited<ReturnType<ArenaRallarGameMatchHandle['appointIfElected']>>>();
        mockMatch.reportCapability.mockResolvedValueOnce({ status: 'sent', ws: delivery.handle });
        mockMatch.appointIfElected.mockReturnValueOnce(appointment.promise);
        let completion: Promise<void> | undefined;
        await act(async () => {
            completion = arena.current?.appointSelfAsDirector();
        });
        expect(arena.current?.directorAttempt).toMatchObject({ status: 'pending', capabilityDelivery: { state: 'pending' } });
        await act(async () => {
            delivery.registry.record({
                kind: 'attempt-settled',
                msgId: delivery.handle.msgId,
                carrier: 'ws',
                atMs: Date.now(),
                attemptId: 'ws-attempt',
                outcome: 'not-ready',
                submissionAttempted: false,
                detail: 'connecting',
                willRetry: true,
                traceId: 'trace-arena-director-delivery'
            });
        });
        expect(arena.current?.directorAttempt).toMatchObject({ status: 'pending', capabilityDelivery: { state: 'pending' } });
        await act(async () => {
            appointment.resolve({ status: 'failed', election: { candidates: [], nowEpochMs: 2, capabilityTtlMs: 10_000 }, reason: 'appointment denied' });
            await completion;
        });
        expect(arena.current?.directorAttempt).toMatchObject({ status: 'failed', reason: 'appointment denied', capabilityDelivery: { state: 'pending' } });
        const finishedAtEpochMs = arena.current?.directorAttempt.finishedAtEpochMs;
        await act(async () => {
            delivery.registry.releaseAll();
        });
        expect(arena.current?.directorAttempt).toMatchObject({
            status: 'failed',
            reason: 'appointment denied',
            finishedAtEpochMs,
            capabilityDelivery: { state: 'unobservable' }
        });
    });

    it('fences replaced reports and releases delivery listeners on replacement and network end', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        vi.spyOn(Date, 'now').mockReturnValue(10_000);
        const report = Promise.withResolvers<Awaited<ReturnType<ArenaRallarGameMatchHandle['reportCapability']>>>();
        mockMatch.reportCapability.mockReturnValueOnce(report.promise);
        let oldCompletion: Promise<void> | undefined;
        await act(async () => {
            oldCompletion = arena.current?.appointSelfAsDirector();
        });
        const delivery = createMessageDelivery('ws', undefined);
        const listeners = new Set<Parameters<RallarMessageHandle['onEvent']>[0]>();
        const originalOnEvent = delivery.handle.onEvent.bind(delivery.handle);
        const callbacks: Parameters<RallarMessageHandle['onEvent']>[0][] = [];
        vi.spyOn(delivery.handle, 'onEvent').mockImplementation((listener) => {
            listeners.add(listener);
            callbacks.push(listener);
            const unsubscribeDelivery = originalOnEvent(listener);
            return () => {
                listeners.delete(listener);
                unsubscribeDelivery();
            };
        });
        mockMatch.reportCapability.mockResolvedValueOnce({ status: 'sent', ws: delivery.handle });
        await act(async () => {
            await arena.current?.appointSelfAsDirector();
        });
        expect(listeners.size).toBe(1);
        const replacement = arena.current?.directorAttempt;
        mockMatch.appointIfElected.mockClear();
        await act(async () => {
            report.resolve({ status: 'sent', ws: createMessageDelivery('ws', undefined).handle });
            await oldCompletion;
        });
        expect(arena.current?.directorAttempt).toEqual(replacement);
        expect(mockMatch.appointIfElected).not.toHaveBeenCalled();
        await act(async () => {
            await arena.current?.appointSelfAsDirector();
        });
        expect(listeners.size).toBe(0);
        const latest = arena.current?.directorAttempt;
        await act(async () => {
            callbacks[0](delivery.handle.lifecycle());
        });
        expect(arena.current?.directorAttempt).toEqual(latest);
        mockMatch.reportCapability.mockResolvedValueOnce({ status: 'sent', ws: delivery.handle });
        await act(async () => {
            await arena.current?.appointSelfAsDirector();
        });
        expect(listeners.size).toBe(1);
        await emitAuthState({ authenticated: false, reason: 'expired' });
        expect(listeners.size).toBe(0);
        await act(async () => {
            callbacks.at(-1)?.(delivery.handle.lifecycle());
        });
        expect(arena.current?.directorAttempt.status).toBe('idle');
        expect(delivery.handle.lifecycle().state).toBe('submitted');
        vi.restoreAllMocks();
    });

    it('preserves transport confirmation when appointment completes and unsubscribes on unmount', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const delivery = createMessageDelivery('ws', undefined);
        const appointment = Promise.withResolvers<Awaited<ReturnType<ArenaRallarGameMatchHandle['appointIfElected']>>>();
        const originalOnEvent = delivery.handle.onEvent.bind(delivery.handle);
        const listeners = new Set<Parameters<RallarMessageHandle['onEvent']>[0]>();
        vi.spyOn(delivery.handle, 'onEvent').mockImplementation((listener) => {
            listeners.add(listener);
            const unsubscribeDelivery = originalOnEvent(listener);
            return () => {
                listeners.delete(listener);
                unsubscribeDelivery();
            };
        });
        mockMatch.reportCapability.mockResolvedValueOnce({ status: 'sent', ws: delivery.handle });
        mockMatch.appointIfElected.mockReturnValueOnce(appointment.promise);
        let completion: Promise<void> | undefined;
        await act(async () => {
            completion = arena.current?.appointSelfAsDirector();
        });
        await act(async () => {
            delivery.registry.record({
                kind: 'attempt-settled',
                msgId: delivery.handle.msgId,
                carrier: 'ws',
                atMs: Date.now(),
                attemptId: 'ws-attempt',
                outcome: 'sent',
                submissionAttempted: true,
                detail: undefined,
                willRetry: false,
                traceId: 'trace-arena-director-delivery'
            });
        });
        expect(arena.current?.directorAttempt).toMatchObject({ status: 'pending', capabilityDelivery: { state: 'confirmed', evidence: 'transport-accepted' } });
        await act(async () => {
            appointment.resolve({
                status: 'appointed',
                election: { candidates: [], nowEpochMs: 2, capabilityTtlMs: 10_000 },
                directorStatus: freshDirectorStatus()
            });
            await completion;
        });
        expect(arena.current?.directorAttempt).toMatchObject({
            status: 'succeeded',
            capabilityDelivery: { state: 'confirmed', evidence: 'transport-accepted' }
        });
        expect(listeners.size).toBe(1);
        await arena.unmount();
        expect(listeners.size).toBe(0);
        expect(delivery.handle.lifecycle().state).toBe('transport-accepted');
    });

    it('does not appoint after an old capability report resolves across logout', async () => {
        await arena.render();
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');
        const report = Promise.withResolvers<Awaited<ReturnType<ArenaRallarGameMatchHandle['reportCapability']>>>();
        mockMatch.reportCapability.mockReturnValueOnce(report.promise);
        let completion: Promise<void> | undefined;
        await act(async () => {
            completion = arena.current?.appointSelfAsDirector();
        });
        await emitAuthState({ authenticated: false, reason: 'expired' });
        mockMatch.appointIfElected.mockClear();
        await act(async () => {
            report.resolve({ status: 'sent', ws: createMessageDelivery('ws', undefined).handle });
            await completion;
        });
        expect(arena.current?.directorAttempt.status).toBe('idle');
        expect(mockMatch.appointIfElected).not.toHaveBeenCalled();
    });

    it('records director appointment attempts and exposes transport diagnostics', async () => {
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await waitForState(() => arena.current?.directorAttempt.status === 'not-elected');

        expect(arena.current?.directorAttempt).toMatchObject({
            source: 'auto',
            status: 'not-elected',
            reason: 'The local peer is not the elected host.'
        });

        mockMatch.appointIfElected.mockResolvedValueOnce({
            status: 'failed',
            election: {
                candidates: [],
                nowEpochMs: 2,
                capabilityTtlMs: 10_000
            },
            reason: 'director write timed out'
        });

        await act(async () => {
            await arena.current?.appointSelfAsDirector();
        });

        expect(arena.current?.directorAttempt).toMatchObject({
            source: 'manual',
            status: 'failed',
            reason: 'director write timed out'
        });

        await act(async () => {
            await arena.current?.refreshDiagnostics({ includeRtcStats: true });
        });

        expect(arena.current?.transportDiagnostics.ws?.readyState).toBe('open');
        expect(arena.current?.transportDiagnostics.rtc?.readyPeerIds).toEqual(['peer-b']);
        expect(arena.current?.transportDiagnostics.rtcDiagnostics?.connectedPeerCount).toBe(1);
        expect(arena.current?.gameDiagnostics?.phase).toBe('starting');
    });

    it('requests solo arena sync immediately after director appointment without waiting for RTC lanes', async () => {
        const laneWait = Promise.withResolvers<RallarGamePeerReadiness>();
        mockRallar.director.status.mockReturnValue(freshDirectorStatus());
        mockMatch.appointIfElected.mockResolvedValueOnce({
            status: 'appointed',
            election: {
                candidates: [],
                nowEpochMs: 2,
                capabilityTtlMs: 10_000
            },
            directorStatus: freshDirectorStatus()
        });
        mockMatch.diagnostics.mockReturnValue({
            generatedAtEpochMs: 1,
            phase: 'active',
            directorIsFresh: true,
            directorAuthority: 'active',
            egress: {
                reliable: 'ready',
                realtime: 'empty'
            },
            recovery: { status: 'idle' },
            knownPeerIds: [],
            readyPeerIds: [],
            notReadyPeerIds: [],
            capabilityCount: 0,
            rtcPeerCount: 0,
            realtimeHealth: [],
            issues: []
        });
        mockMatch.waitForReadyLanes.mockReturnValueOnce(laneWait.promise);

        await arena.render();
        await waitForState(() => mockMatch.appointIfElected.mock.calls.length > 0);
        await act(async () => {
            await Promise.resolve();
        });

        expect(mockMatch.requestSync).toHaveBeenCalledWith({ reason: 'arena-join' });
        expect(arena.current?.gameDiagnostics).toMatchObject({
            directorAuthority: 'active',
            egress: {
                reliable: 'ready',
                realtime: 'empty'
            }
        });

        await act(async () => {
            laneWait.resolve(emptyPeerReadiness());
            await laneWait.promise;
        });
    });

    it('starts the peer-ready sync while the director has not yet confirmed the join sync', async () => {
        const joinSync = Promise.withResolvers<RallarGameSendResult>();
        mockMatch.requestSync.mockReturnValueOnce(joinSync.promise);
        mockMatch.waitForReadyLanes.mockResolvedValueOnce({ ...emptyPeerReadiness(), readyPeerIds: ['peer-b'] });

        await arena.render();

        // One ready peer: its sync request goes out while the join sync still waits on the director.
        await vi.waitFor(() => expect(mockMatch.requestSync).toHaveBeenCalledWith({ reason: 'arena-peer-ready' }));
        expect(mockMatch.requestSync).toHaveBeenCalledWith({ reason: 'arena-join' });
        await act(async () => {
            joinSync.resolve({ status: 'sent', transport: 'director-relay' });
            await joinSync.promise;
        });
    });

    it('auto-appoints regular room members when the owner is offline', async () => {
        mockMatch.appointIfElected.mockResolvedValueOnce({
            status: 'appointed',
            election: {
                candidates: [],
                nowEpochMs: 2,
                capabilityTtlMs: 10_000
            },
            directorStatus: freshDirectorStatus()
        });
        // The room names no director the room's presence holds.
        mockRallar.rooms.state.mockReturnValue({
            rooms: [],
            currentRoomId: 'arena-1',
            currentRoomRef: arenaRoomRef,
            currentRoom: arenaMembershipSnapshot(),
            members: [
                {
                    principalId: session.clientId,
                    username: session.username,
                    role: 'member',
                    status: 'active',
                    isOwner: false,
                    isOnline: true,
                    sessionIds: [session.sessionId]
                }
            ]
        });

        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await waitForState(() => arena.current?.directorAttempt.status === 'succeeded');

        expect(arena.current?.directorAttempt).toMatchObject({
            source: 'auto',
            status: 'succeeded',
            resultStatus: 'appointed'
        });
    });
});

describe('arena match lifecycle delivery', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => arena.dispose());

    it('publishes the match end with a logical receipt that reads acknowledged only when both frozen recipients confirm', async () => {
        const match = createMatchFixture(Date.now());
        const delivery = await renderDirector(arena, match.active);

        await act(async () => void arena.current?.publishArenaSnapshot(match.ended, arena.current?.arenaSnapshot));

        expect(mockMatch.publishEvent).toHaveBeenCalledWith(
            { protocol: 'ar-eye-hunter.v1', kind: 'director-match-ended', accepted: match.endedAccepted },
            { ack: 'all-logical-recipients' }
        );
        expect(arena.current?.matchDelivery).toEqual({
            output: 'director-match-ended',
            state: 'queued',
            receiptMode: undefined,
            expectedRecipientPeerIds: [],
            confirmedRecipientPeerIds: [],
            reason: undefined
        });
        await act(async () => recordReceipt(delivery, ['peer-b'], false));
        expect(arena.current?.matchDelivery).toMatchObject({
            state: 'queued',
            receiptMode: 'receiver',
            expectedRecipientPeerIds: ['peer-b', 'peer-c'],
            confirmedRecipientPeerIds: ['peer-b']
        });
        await act(async () => recordReceipt(delivery, ['peer-b', 'peer-c'], true));
        expect(arena.current?.matchDelivery).toMatchObject({ state: 'acknowledged', confirmedRecipientPeerIds: ['peer-b', 'peer-c'] });
    });

    it('keeps a late joiner out of the expected set the receipt froze at admission', async () => {
        const match = createMatchFixture(Date.now());
        const delivery = await renderDirector(arena, match.active);
        await act(async () => void arena.current?.publishArenaSnapshot(match.ended, arena.current?.arenaSnapshot));
        mockRallar.rooms.state.mockReturnValue({
            rooms: [],
            currentRoomId: 'arena-1',
            members: ['peer-b', 'peer-c', 'late-joiner'].map((sessionId) => ({
                principalId: sessionId,
                username: sessionId,
                role: 'member',
                status: 'active',
                isOwner: false,
                isOnline: true,
                sessionIds: [sessionId]
            }))
        });

        await act(async () => recordReceipt(delivery, ['peer-b', 'peer-c'], true));

        expect(arena.current?.matchDelivery).toMatchObject({
            state: 'acknowledged',
            expectedRecipientPeerIds: ['peer-b', 'peer-c'],
            confirmedRecipientPeerIds: ['peer-b', 'peer-c']
        });
    });

    it('attaches no receipt listener for a match end whose publication resolves after unmount', async () => {
        const match = createMatchFixture(Date.now());
        const delivery = await renderDirector(arena, match.active);
        const originalOnEvent = delivery.handle.onEvent.bind(delivery.handle);
        const listeners = new Set<Parameters<RallarMessageHandle['onEvent']>[0]>();
        vi.spyOn(delivery.handle, 'onEvent').mockImplementation((listener) => {
            listeners.add(listener);
            const unsubscribeDelivery = originalOnEvent(listener);
            return () => {
                listeners.delete(listener);
                unsubscribeDelivery();
            };
        });
        const publication = Promise.withResolvers<Awaited<ReturnType<typeof mockMatch.publishEvent>>>();
        mockMatch.publishEvent.mockReturnValueOnce(publication.promise);
        await act(async () => void arena.current?.publishArenaSnapshot(match.ended, arena.current?.arenaSnapshot));

        await arena.unmount();
        await act(async () => {
            publication.resolve({ status: 'sent', transport: 'director-relay', relay: { status: 'sent', receipt: delivery.handle } });
            await publication.promise;
        });

        expect(listeners.size).toBe(0);
    });

    it('publishes the match end once per completed match', async () => {
        const match = createMatchFixture(Date.now());
        await renderDirector(arena, match.active);
        await act(async () => void arena.current?.publishArenaSnapshot(match.ended, arena.current?.arenaSnapshot));
        await act(async () => void arena.current?.publishArenaSnapshot({ ...match.ended, revision: match.ended.revision + 1 }, arena.current?.arenaSnapshot));
        expect(mockMatch.publishEvent).toHaveBeenCalledTimes(1);
    });

    it('never publishes the match end from a client that is not the director', async () => {
        const match = createMatchFixture(Date.now());
        // A publication would carry a receipt, so a stray one would also show as a match delivery.
        mockMatch.publishEvent.mockResolvedValue({
            status: 'sent',
            transport: 'director-relay',
            relay: {
                status: 'sent',
                receipt: createMessageDelivery('rtc', { kind: 'admitted', durable: true, queuedAttempts: 1 }, 'all-logical-recipients').handle
            }
        });
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        await act(async () => void arena.current?.publishArenaSnapshot(match.active, arena.current?.arenaSnapshot));
        await act(async () => void arena.current?.publishArenaSnapshot(match.ended, arena.current?.arenaSnapshot));
        expect(mockMatch.publishEvent).not.toHaveBeenCalled();
        expect(arena.current?.matchDelivery).toBeUndefined();
    });

    it('rejects corrupt recovered preparation before it reaches the results controls', async () => {
        const now = Date.now();
        const initial = createMatchFixture(now - 62_000).ended;
        await renderDirector(arena, initial);
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const corrupted = {
            ...initial,
            revision: initial.revision + 1,
            match: {
                ...initial.match!,
                rematch: {
                    durationMs: 60_000 as const,
                    preparation: {
                        completedGameId: initial.match!.matchId,
                        settingsKey: 'duration:60000:0',
                        players: [{ sessionId: session.sessionId, ready: true as const, participationKey: '' }]
                    }
                }
            }
        };
        await act(async () => config?.onSnapshot?.(directorEnvelope(corrupted as ArenaSnapshot, now)));
        expect(arena.current?.arenaSnapshot?.match?.rematch).toBeUndefined();
    });

    it.each(['director-expired', 'presence-expired'] as const)('refuses a rematch click when %s changes after rendering', async (boundary) => {
        const now = Date.now();
        await renderDirector(arena, createMatchFixture(now - 62_000).ended);
        if (boundary === 'director-expired') {
            mockMatch.status.mockReturnValue({ ...mockMatch.status(), directorIsFresh: false });
        }
        else {
            const state = mockRallar.rooms.state();
            mockRallar.rooms.state.mockReturnValue({
                ...state,
                currentRoom: { ...state.currentRoom, activeSessions: [] }
            });
        }
        await act(async () => {
            await expect(arena.current?.setRematchReady(true)).rejects.toThrow(/director|presence/i);
        });
    });

    it('says that the presence is not current, and sends no rematch command, by an expired room', async () => {
        await renderDirector(arena, createMatchFixture(Date.now() - 62_000).ended);
        const entered = mockRallar.rooms.state();
        const received: GameRealtimeMessage[] = [];
        mockMatch.sendIntent.mockImplementation(async (intent) => {
            received.push(intent);
            return { status: 'sent' };
        });
        mockRallar.rooms.state.mockReturnValue(toExpiredRoomState(entered));
        await act(async () => {
            await expect(arena.current?.setRematchReady(true)).rejects.toThrow(
                'Your room presence is not current. Refresh the arena, then try Play again.'
            );
        });
        expect(received).toEqual([]);

        mockRallar.rooms.state.mockReturnValue(entered);
        await act(async () => arena.current?.setRematchReady(true));
        expect(received).toMatchObject([{ kind: 'match-rematch-intent', command: { kind: 'ready', ready: true } }]);
    });

    it('asks for a reconnection, not a refresh, when a rematch click finds no server time to prove presence by', async () => {
        await renderDirector(arena, createMatchFixture(Date.now() - 62_000).ended);
        mockRallar.deadlineAfter.mockReturnValue(undefined);
        await act(async () => {
            await expect(arena.current?.setRematchReady(true)).rejects.toThrow('Reconnect to the arena, then try Play again.');
        });
    });

    it('neither accepts nor refuses a rematch command while the director holds no server time', async () => {
        const now = Date.now();
        const ended = createMatchFixture(now - 62_000).ended;
        await renderDirector(arena, ended);
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const shown = arena.current?.arenaSnapshot;
        mockRallar.deadlineAfter.mockReturnValue(undefined);
        await act(async () => {
            await config?.onIntent?.(directorEnvelope({
                protocol: 'ar-eye-hunter.v1',
                kind: 'match-rematch-intent',
                command: {
                    kind: 'ready',
                    ready: true,
                    sessionId: session.sessionId,
                    completedGameId: ended.match!.matchId,
                    settingsKey: 'duration:60000:0',
                    participationKey: 'any'
                }
            }, now));
        });
        expect(arena.current?.arenaSnapshot).toBe(shown);
        expect(mockMatch.publishEvent.mock.calls.find(([event]) => event.kind === 'director-rematch-refused')).toBeUndefined();
    });

    it('reports a nonthrowing rematch delivery failure instead of presenting it as sent', async () => {
        const now = Date.now();
        await renderDirector(arena, createMatchFixture(now - 62_000).ended);
        mockMatch.sendIntent.mockResolvedValueOnce({ status: 'no-director', reason: 'Director expired' });
        await act(async () => {
            await expect(arena.current?.setRematchReady(true)).rejects.toThrow('Director expired');
        });
    });

    it('publishes the match start with a logical receipt', async () => {
        const nowEpochMs = Date.now();
        const delivery = await renderDirector(arena, toArenaSnapshot(createInitialArenaState(44, nowEpochMs), 'arena-1', nowEpochMs));
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        mockMatch.sendIntent.mockImplementationOnce(async (payload) => {
            await config?.onIntent?.(directorEnvelope(payload, nowEpochMs));
            return { status: 'sent', transport: 'local' };
        });

        await act(async () => arena.current?.startArenaMatch(60_000));

        expect(mockMatch.publishEvent).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'director-match-started' }),
            { ack: 'all-logical-recipients' }
        );
        expect(arena.current?.matchDelivery).toMatchObject({ output: 'director-match-started', state: 'queued' });
        expect(delivery.handle.lifecycle().ackMode).toBe('all-logical-recipients');
    });

    it('fences the published match start on the director\'s roster: its relay output carries the cached snapshot and roster', async () => {
        const nowEpochMs = Date.now();
        await renderDirector(arena, toArenaSnapshot(createInitialArenaState(44, nowEpochMs), 'arena-1', nowEpochMs));
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        mockMatch.sendIntent.mockImplementationOnce(async (payload) => {
            await config?.onIntent?.(directorEnvelope(payload, nowEpochMs));
            return { status: 'sent', transport: 'local' };
        });
        await act(async () => arena.current?.startArenaMatch(60_000));
        const [started, options] = mockMatch.publishEvent.mock.calls.find(([event]) => event.kind === 'director-match-started') ?? [];
        resetRallarFacadeTestRuntime();
        setRallarFacadeRoomSnapshots([toArenaRoomSnapshot({ snapshotVersion: 9, rosterVersion: 4 })]);
        const facade = createRallarTestFacade();
        const relay = new BrowserDirectorRelayTransport({
            messages: facade.messages,
            readSession: () => directorRallar.apiMiddleware.session,
            isWebSocketDown: () => false
        });

        await relay.sendRoomEnvelope({
            channel: new BrowserDirectorOutputChannels({ messages: facade.messages })
                .open<typeof started>({ topicId: GAME_DIRECTOR_TOPIC_ID, typeId: `${GAME_DIRECTOR_TOPIC_ID}.event.v1` }),
            current: { ...freshDirectorStatus(), roomRef: arenaRoomRef },
            topicId: GAME_DIRECTOR_TOPIC_ID,
            typeId: `${GAME_DIRECTOR_TOPIC_ID}.event.v1`,
            payload: started,
            ack: options?.ack
        });

        expect(options).toEqual({ ack: 'all-logical-recipients' });
        expect(vi.mocked(directorRallar.apiMiddleware.middleware.rtcRxStreamer).enqueueOutboxIfAbsent.mock.calls[0][0].targets).toMatchObject({
            mode: 'multicast',
            groupRef: arenaRoomRef,
            minSnapshotVersion: 9,
            rosterVersion: 4
        });
    });

    it.each(['snapshot-first', 'event-first'] as const)('ends the match exactly once when the snapshot and the event both arrive (%s)', async (order) => {
        const match = createMatchFixture(Date.now());
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const receiveSnapshot = () => config?.onSnapshot?.(directorEnvelope(match.ended, match.endedAccepted.acceptedAtEpochMs));
        const receiveEvent = () =>
            config?.onEvent?.(
                directorEnvelope(
                    { protocol: 'ar-eye-hunter.v1', kind: 'director-match-ended', accepted: match.endedAccepted },
                    match.endedAccepted.acceptedAtEpochMs
                )
            );
        await act(async () => config?.onSnapshot?.(directorEnvelope(match.active, match.active.sentAtEpochMs)));

        const statuses = [arena.current?.arenaSnapshot?.match?.status];
        await act(async () => order === 'snapshot-first' ? receiveSnapshot() : receiveEvent());
        const ended = arena.current?.arenaSnapshot;
        statuses.push(ended?.match?.status);
        await act(async () => order === 'snapshot-first' ? receiveEvent() : receiveSnapshot());
        statuses.push(arena.current?.arenaSnapshot?.match?.status);

        expect(statuses).toEqual(['active', 'complete', 'complete']);
        expect(arena.current?.arenaSnapshot?.match).toEqual(match.endedAccepted.match);
        if (order === 'snapshot-first') {
            expect(arena.current?.arenaSnapshot).toBe(ended);
        }
    });
});

describe('arena director pose frames', () => {
    const arena = new ArenaRuntimeTestHarness();
    beforeEach(() => arena.reset());
    afterEach(() => arena.dispose());

    it('publishes one live pose frame per accepted pose intent, and no pose event', async () => {
        const nowEpochMs = Date.now();
        await renderDirector(arena, toArenaSnapshot(createInitialArenaState(44, nowEpochMs), 'arena-1', nowEpochMs));
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const peerPose = createPlayerPoseFixture('peer-b', 3, nowEpochMs);
        const ownPose = createPlayerPoseFixture(session.sessionId, 8, nowEpochMs);

        await act(async () => config?.onInput?.(toPoseIntentEnvelope(peerPose, nowEpochMs)));
        await act(async () => config?.onInput?.(toPoseIntentEnvelope(ownPose, nowEpochMs)));

        expect(mockMatch.publishLive.mock.calls).toEqual([
            [{ protocol: 'ar-eye-hunter.v1', kind: 'director-pose-frame', poses: [expect.objectContaining(peerPose)] }],
            [{
                protocol: 'ar-eye-hunter.v1',
                kind: 'director-pose-frame',
                poses: [expect.objectContaining(peerPose), expect.objectContaining(ownPose)]
            }]
        ]);
        expect(mockMatch.publishEvent).not.toHaveBeenCalled();
        expect(arena.current?.arenaSnapshot?.players.find((player) => player.sessionId === 'peer-b')?.seq).toBe(3);
    });

    it('keeps the newer pose in the frame when an older pose intent arrives late', async () => {
        const nowEpochMs = Date.now();
        await renderDirector(arena, toArenaSnapshot(createInitialArenaState(44, nowEpochMs), 'arena-1', nowEpochMs));
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];

        await act(async () => config?.onInput?.(toPoseIntentEnvelope(createPlayerPoseFixture('peer-b', 6, nowEpochMs), nowEpochMs)));
        await act(async () => config?.onInput?.(toPoseIntentEnvelope(createPlayerPoseFixture('peer-b', 5, nowEpochMs), nowEpochMs)));

        expect(mockMatch.publishLive.mock.calls.at(-1)?.[0].poses).toEqual([expect.objectContaining({ sessionId: 'peer-b', seq: 6 })]);
    });

    it('puts a restarted pose seq in the next frame once the higher recorded pose is older than the frame window', async () => {
        const realNow = Date.now.bind(Date);
        let skewMs = 0;
        vi.spyOn(Date, 'now').mockImplementation(() => realNow() + skewMs);
        const nowEpochMs = Date.now();
        await renderDirector(arena, toArenaSnapshot(createInitialArenaState(44, nowEpochMs), 'arena-1', nowEpochMs));
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];

        await act(async () => config?.onInput?.(toPoseIntentEnvelope(createPlayerPoseFixture('peer-b', 6_000, nowEpochMs), nowEpochMs)));
        skewMs = 1_001;
        await act(async () => config?.onInput?.(toPoseIntentEnvelope(createPlayerPoseFixture('peer-b', 1, Date.now()), Date.now())));
        vi.restoreAllMocks();

        expect(mockMatch.publishLive.mock.calls.at(-1)?.[0].poses).toEqual([expect.objectContaining({ sessionId: 'peer-b', seq: 1 })]);
    });

    it('publishes an accepted shot as a director event, not on the live channel', async () => {
        const nowEpochMs = Date.now();
        await renderDirector(arena, toArenaSnapshot(createInitialArenaState(44, nowEpochMs), 'arena-1', nowEpochMs));
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const shot: ShotIntent = {
            sessionId: 'peer-b',
            username: 'peer-b',
            color: '#00ffaa',
            origin: [0, 2, 0],
            direction: [0, 0, 1],
            seq: 1,
            sentAtEpochMs: nowEpochMs,
            weaponKind: 'pulse-rifle'
        };
        const accepted = createAcceptedShot(shot);
        const intent: GameRealtimeMessage = { protocol: 'ar-eye-hunter.v1', kind: 'director-shot-accepted', accepted };

        await act(async () => config?.onIntent?.({ ...directorEnvelope(intent, nowEpochMs), senderId: 'peer-b' }));

        await waitForState(() => mockMatch.publishEvent.mock.calls.length > 0);
        expect(mockMatch.publishEvent.mock.calls).toEqual([[{ protocol: 'ar-eye-hunter.v1', kind: 'director-combat-tick', shots: [accepted], hits: [] }]]);
        expect(mockMatch.publishLive).not.toHaveBeenCalled();
        expect(arena.current?.remoteShots.map((remote) => remote.accepted)).toEqual([accepted]);
    });

    it('moves a remote player when its director\'s live frame arrives', async () => {
        const nowEpochMs = Date.now();
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const peerPose = createPlayerPoseFixture('peer-b', 5, nowEpochMs);
        const frame: ArenaDirectorPoseFrame = { protocol: 'ar-eye-hunter.v1', kind: 'director-pose-frame', poses: [peerPose] };

        await act(async () => config?.onLive?.(directorEnvelope(frame, nowEpochMs)));

        expect(arena.current?.remotePlayers.get('peer-b')?.pose).toEqual(expect.objectContaining(peerPose));
    });

    it('ignores a director pose frame that arrives as an event', async () => {
        const nowEpochMs = Date.now();
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const frame: ArenaDirectorPoseFrame = {
            protocol: 'ar-eye-hunter.v1',
            kind: 'director-pose-frame',
            poses: [createPlayerPoseFixture('peer-b', 5, nowEpochMs)]
        };

        await act(async () => config?.onEvent?.(directorEnvelope(frame, nowEpochMs)));

        expect(arena.current?.remotePlayers.has('peer-b')).toBe(false);
    });

    it('ignores a director output other than a pose frame that arrives on the live channel', async () => {
        const nowEpochMs = Date.now();
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const shotEvent: GameRealtimeMessage = {
            protocol: 'ar-eye-hunter.v1',
            kind: 'director-combat-tick',
            shots: [createAcceptedShot({
                sessionId: 'peer-b',
                username: 'peer-b',
                color: '#00ffaa',
                origin: [0, 2, 0],
                direction: [0, 0, 1],
                seq: 1,
                sentAtEpochMs: nowEpochMs,
                weaponKind: 'pulse-rifle'
            })],
            hits: []
        };
        // The live listener's payload type names the pose frame; the wire can carry any director output.
        const receiveLive = config?.onLive as RallarGameEnvelopeListener<GameRealtimeMessage> | undefined;

        await act(async () => receiveLive?.(directorEnvelope(shotEvent, nowEpochMs)));

        expect(arena.current?.remoteShots).toEqual([]);
    });

    it('keeps lastSeenMonotonicMs when the motion lane repeats a held seq', async () => {
        const nowEpochMs = Date.now();
        await arena.render();
        await waitForState(() => arena.current?.connectionState === 'connected');
        const config = vi.mocked(createArenaRallarGameMatch).mock.calls.at(-1)?.[0];
        const presence: GameRealtimeMessage = { protocol: 'ar-eye-hunter.v1', kind: 'player-pose', pose: createPlayerPoseFixture('peer-b', 5, nowEpochMs) };
        const receive = () => config?.onPresence?.({ ...directorEnvelope(presence, nowEpochMs), senderId: 'peer-b' });

        await act(async () => receive());
        const firstSeenMonotonicMs = arena.current?.remotePlayers.get('peer-b')?.lastSeenMonotonicMs;
        await new Promise((resolve) => setTimeout(resolve, 5));
        await act(async () => receive());

        expect(firstSeenMonotonicMs).toBeDefined();
        expect(arena.current?.remotePlayers.get('peer-b')?.lastSeenMonotonicMs).toBe(firstSeenMonotonicMs);
    });
});

function createAcceptedShot(shot: ShotIntent): ShotAccepted {
    return { shot, hit: false, impact: [0, 2, 4], scoreDelta: 0, combo: 0, multiplier: 1, overdrive: 0, revision: 1, acceptedAtEpochMs: shot.sentAtEpochMs };
}

interface MatchFixture {
    readonly active: ArenaSnapshot;
    readonly ended: ArenaSnapshot;
    readonly endedAccepted: MatchEndedAccepted;
}

function createMatchFixture(nowEpochMs: number): MatchFixture {
    const started = startArenaMatch(
        createInitialArenaState(44, nowEpochMs),
        { matchId: 'match-1', directorSessionId: session.sessionId, durationMs: 60_000, sentAtEpochMs: nowEpochMs },
        nowEpochMs
    );
    if (!started.accepted) {
        throw new Error('The match fixture did not start.');
    }
    const endedAtEpochMs = nowEpochMs + 60_001;
    const ended = finishArenaMatchIfDue(started.state, endedAtEpochMs);
    if (ended.match?.status !== 'complete') {
        throw new Error('The match fixture did not end.');
    }
    return {
        active: toArenaSnapshot(started.state, 'arena-1', nowEpochMs),
        ended: toArenaSnapshot(ended, 'arena-1', endedAtEpochMs),
        endedAccepted: { match: ended.match, revision: ended.revision, acceptedAtEpochMs: endedAtEpochMs }
    };
}

async function renderDirector(arena: ArenaRuntimeTestHarness, initial: ArenaSnapshot): Promise<MessageDeliveryFixture> {
    const delivery = createMessageDelivery('rtc', { kind: 'admitted', durable: true, queuedAttempts: 1 }, 'all-logical-recipients');
    mockRallar.director.status.mockReturnValue(freshDirectorStatus());
    mockMatch.status.mockReturnValue(localDirectorMatchStatus());
    mockMatch.publishEvent.mockResolvedValue({
        status: 'sent',
        transport: 'director-relay',
        relay: { status: 'sent', receipt: delivery.handle }
    });
    await arena.render();
    await waitForState(() => arena.current?.connectionState === 'connected');
    // The new director asks its players for the room's arena before its scene publishes one.
    await act(async () => void arena.current?.publishArenaSnapshot(initial, arena.current?.arenaSnapshot));
    await answerDirectorOfferWithoutArena();
    await waitForState(() => arena.current?.publishArenaSnapshot(initial, arena.current?.arenaSnapshot) === true);
    // The page takes a case's publish only after it rendered this arena, which one `act` does not promise on a busy machine.
    await waitForState(() => arena.current?.arenaSnapshot === initial);
    mockMatch.publishEvent.mockClear();
    return delivery;
}

/** The arena room as the director's cache holds it: the director's own session and one player, at the given versions. */
function toArenaRoomSnapshot(versions: Readonly<{ snapshotVersion: number; rosterVersion: number; }>): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...arenaRoomRef, sessionIds: [directorRallar.apiMiddleware.session.sessionId, 'peer-b'] });
    return { ...snapshot, group: { ...snapshot.group, ...versions } };
}

function recordReceipt(delivery: MessageDeliveryFixture, confirmed: readonly string[], complete: boolean): void {
    const expected = ['peer-b', 'peer-c'];
    delivery.registry.record({
        kind: 'acknowledgement',
        carrier: 'rtc',
        msgId: delivery.handle.msgId,
        atMs: Date.now(),
        mode: 'receiver',
        confirmedHopPeerIds: confirmed,
        unconfirmedHopPeerIds: expected.filter((peerId) => !confirmed.includes(peerId)),
        expectedRecipientPeerIds: expected,
        confirmedRecipientPeerIds: confirmed,
        unconfirmedRecipientPeerIds: expected.filter((peerId) => !confirmed.includes(peerId)),
        refusedRecipientPeerIds: [],
        outsideAudienceRecipientPeerIds: [],
        complete,
        traceId: 'trace-arena-director-delivery'
    });
}

function directorEnvelope<T>(payload: T, sentAtEpochMs: number) {
    return createRallarGameEnvelope({
        protocol: 'ar-eye-hunter.v1',
        kind: 'intent',
        roomRef: { applicationId: 'ar-eye-hunter', workspaceId: 'players', groupId: 'arena-1' },
        senderId: session.sessionId,
        senderGenerationId: 'generation-' + (session.sessionId),
        seq: 1,
        directorEpoch: 1,
        sentAtEpochMs,
        payload
    });
}

function toPoseIntentEnvelope(pose: PlayerPose, sentAtEpochMs: number): RallarGameEnvelope<GameRealtimeMessage> {
    const intent: GameRealtimeMessage = { protocol: 'ar-eye-hunter.v1', kind: 'player-pose-intent', pose };
    return { ...directorEnvelope(intent, sentAtEpochMs), senderId: pose.sessionId };
}

function localDirectorMatchStatus(): RallarGameMatchStatus {
    return {
        phase: 'active',
        protocol: 'ar-eye-hunter.v1',
        topicId: 'room.ar-eye-hunter.director',
        roomId: 'arena-1',
        localPeerId: session.sessionId,
        directorPeerId: session.sessionId,
        directorEpoch: 1,
        directorIsFresh: true,
        directorAuthority: 'active',
        egress: { reliable: 'ready', realtime: 'empty' },
        recovery: { status: 'idle' },
        started: true,
        stopped: false,
        updatedAtEpochMs: 2
    };
}
