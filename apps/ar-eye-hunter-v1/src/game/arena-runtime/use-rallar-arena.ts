import { useState } from 'react';

import { toArenaSnapshot } from '@ar-eye-hunter/simulation.ts';
import { readAuthSessionStorageKind } from '@shared/api/auth.ts';
import { createDefaultElapsedTimers } from '@shared/resilience/timers.ts';
import type { ArenaPageClock } from '../arena-page-clock.ts';
import { useArenaTournament } from '../tournament/use-arena-tournament.ts';

import { useArenaDiagnosticActions } from './actions/use-arena-diagnostic-actions.ts';
import { useArenaSessionActions } from './actions/use-arena-session-actions.ts';
import { useArenaAiDirectorLifecycle } from './ai/use-arena-ai-director-lifecycle.ts';
import type { ArenaConnection, MatchDelivery } from './arena-connection-contracts.ts';
import { useArenaCombatActions } from './game-actions/use-arena-combat-actions.ts';
import { useArenaWorldActions } from './game-actions/use-arena-world-actions.ts';
import { ArenaDirectorOfferAnswers } from './match/arena-director-offer-answers.ts';
import { ArenaDirectorStateRecovery } from './match/arena-director-state-recovery.ts';
import { useArenaDirectorAppointment } from './match/use-arena-director-appointment.ts';
import { useArenaMatchDelivery, type ArenaMatchDelivery } from './match/use-arena-match-delivery.ts';
import { useArenaMatchRuntime } from './match/use-arena-match-runtime.ts';
import { useArenaDirectorMessageAcceptance } from './messages/use-arena-director-message-acceptance.ts';
import { useArenaPeerMessageAcceptance } from './messages/use-arena-peer-message-acceptance.ts';
import { useArenaAvatarProfile } from './state/use-arena-avatar-profile.ts';
import { useArenaPresenceActions } from './state/use-arena-presence-actions.ts';
import { useArenaPresenceLifecycle } from './state/use-arena-presence-lifecycle.ts';
import { useArenaRuntimeState } from './state/use-arena-runtime-state.ts';
import { useArenaStateAcceptance } from './state/use-arena-state-acceptance.ts';
import type { ArenaSessionSubscriptionsInput } from './transport/start-arena-session-subscriptions.ts';
import { useArenaConnectionSessionLifecycle } from './transport/use-arena-connection-session-lifecycle.ts';
import { useArenaNetworkTransportSupport } from './transport/use-arena-network-transport-support.ts';
import { useArenaRtcLifecycle } from './transport/use-arena-rtc-lifecycle.ts';

interface ArenaConnectionViewInput {
    readonly tournament: ReturnType<typeof useArenaTournament>;
    readonly state: ReturnType<typeof useArenaRuntimeState>;
    readonly matchDelivery: MatchDelivery | undefined;
    readonly presence: ReturnType<typeof useArenaPresence>;
    readonly connectionActions: ReturnType<typeof useArenaConnectionActions>;
    readonly gameActions: ReturnType<typeof useArenaGameActions>;
    readonly handOverDirector: ArenaConnection['handOverDirector'];
    readonly reconnect: ArenaConnection['reconnect'];
}

export type {
    ArenaConnection,
    ArenaDiagnosticsRefreshOptions,
    ArenaHttpDiagnostics,
    ArenaTransportDiagnostics,
    DirectorAttemptState,
    HttpProbeDiagnostics
} from './arena-connection-contracts.ts';

export function useRallarArena(clock: ArenaPageClock): ArenaConnection {
    const state = useArenaRuntimeState();
    const tournament = useArenaTournament(state.roomId, state.session);
    const presence = useArenaPresence(state, clock);
    useArenaAvatarProfile({
        arenaSnapshotRef: state.arenaSnapshotRef,
        isCurrentNetworkGeneration: state.isCurrentNetworkGeneration,
        localAvatarProfileRef: state.localAvatarProfileRef,
        networkGenerationRef: state.networkGenerationRef,
        spectating: state.spectating,
        roomId: tournament.mode === 'casual' ? state.roomId : undefined,
        session: state.session
    });
    const recovery = useArenaDirectorRecovery();
    const transport = useArenaTransport(state, clock, recovery.stateRecovery);
    const { matchDelivery, publishMatchLifecycleOutput } = useArenaMatchDelivery({
        currentNetworkSignal: state.currentNetworkSignal,
        isCurrentNetworkGeneration: state.isCurrentNetworkGeneration,
        networkGenerationRef: state.networkGenerationRef
    });
    const messages = useArenaMessageAcceptance(state, clock, publishMatchLifecycleOutput);
    const { attemptDirectorAppointment, isDirectorAway, handOverDirector } = useArenaMatchLifecycles({
        state,
        clock,
        messages,
        transport,
        recovery,
        casual: tournament.mode === 'casual'
    });
    const { connect, reconnect } = useArenaConnectionLifecycle(state, clock, {
        attemptDirectorAppointment,
        isDirectorAway,
        runBestEffortNetworkTask: transport.runBestEffortNetworkTask
    });
    useArenaAiDirectorLifecycle({
        nowMs: clock.nowMatchEpochMs,
        arenaMatchRef: state.arenaMatchRef,
        arenaSnapshotRef: state.arenaSnapshotRef,
        connectionState: state.connectionState,
        directorStatus: state.directorStatus,
        isCurrentNetworkGeneration: state.isCurrentNetworkGeneration,
        networkGenerationRef: state.networkGenerationRef,
        roomId: tournament.mode === 'casual' ? state.roomId : undefined,
        runBestEffortNetworkTask: transport.runBestEffortNetworkTask,
        setActiveEvent: state.setActiveEvent,
        setAiError: state.setAiError,
        setAiStatus: state.setAiStatus,
        setRemoteEvents: state.setRemoteEvents
    });
    const connectionActions = useArenaConnectionActions(state, clock, {
        connect,
        reconnect,
        attemptDirectorAppointment
    });
    const gameActions = useArenaGameActions({
        state,
        clock,
        transport,
        publishMatchLifecycleOutput,
        stateRecovery: recovery.stateRecovery
    });

    return toArenaConnectionView({
        state,
        matchDelivery,
        presence,
        connectionActions,
        gameActions,
        tournament,
        handOverDirector,
        reconnect
    });
}

function useArenaPresence(state: ReturnType<typeof useArenaRuntimeState>, clock: ArenaPageClock) {
    return useArenaPresenceLifecycle({
        nowDeviceEpochMs: clock.nowDeviceEpochMs,
        spectating: state.spectating,
        connectionState: state.connectionState,
        directorStatus: state.directorStatus,
        isNetworkEnabled: state.isNetworkEnabled,
        presenceDirectorLabelRef: state.presenceDirectorLabelRef,
        presenceInitializedRef: state.presenceInitializedRef,
        presenceLinkRef: state.presenceLinkRef,
        presenceNotices: state.presenceNotices,
        presencePlayersRef: state.presencePlayersRef,
        remotePlayers: state.remotePlayers,
        roomId: state.roomId,
        rtcLanes: state.rtcLanes,
        session: state.session,
        setPresenceNotices: state.setPresenceNotices,
        transportDiagnostics: state.transportDiagnostics
    });
}

function useArenaDirectorRecovery() {
    const [timers] = useState(createDefaultElapsedTimers);
    const [offerAnswers] = useState(() => new ArenaDirectorOfferAnswers());
    const [stateRecovery] = useState(() => new ArenaDirectorStateRecovery({ timers, answers: offerAnswers }));
    return { timers, offerAnswers, stateRecovery };
}

function useArenaTransport(
    state: ReturnType<typeof useArenaRuntimeState>,
    clock: ArenaPageClock,
    stateRecovery: ArenaDirectorStateRecovery
) {
    const transport = useArenaNetworkTransportSupport({
        nowMonotonicMs: clock.nowMonotonicMs,
        arenaSnapshotRef: state.arenaSnapshotRef,
        arenaMatchRef: state.arenaMatchRef,
        directorStatusRef: state.directorStatusRef,
        isCurrentNetworkGeneration: state.isCurrentNetworkGeneration,
        networkGenerationRef: state.networkGenerationRef,
        reliableSnapshotLastSentAtRef: state.reliableSnapshotLastSentAtRef,
        reliableSnapshotLastSentRevisionRef: state.reliableSnapshotLastSentRevisionRef,
        reliableSnapshotTimer: state.reliableSnapshotTimer,
        roomIdRef: state.roomIdRef,
        stateRecovery,
        setTransportDiagnostics: state.setTransportDiagnostics
    });
    useArenaRtcLifecycle({
        arenaMatchRef: state.arenaMatchRef,
        connectionState: state.connectionState,
        isCurrentNetworkGeneration: state.isCurrentNetworkGeneration,
        isNetworkEnabled: state.isNetworkEnabled,
        networkGenerationRef: state.networkGenerationRef,
        roomId: state.roomId,
        rtcLanes: state.rtcLanes,
        runBestEffortNetworkTask: transport.runBestEffortNetworkTask,
        setGameDiagnostics: state.setGameDiagnostics,
        setRtcLanes: state.setRtcLanes,
        snapshotLaneReadySyncKeyRef: state.snapshotLaneReadySyncKeyRef
    });
    return transport;
}

function useArenaMessageAcceptance(
    state: ReturnType<typeof useArenaRuntimeState>,
    clock: ArenaPageClock,
    publishMatchLifecycleOutput: ArenaMatchDelivery['publishMatchLifecycleOutput']
) {
    const stateAcceptance = useArenaStateAcceptance({
        completeMatchStart: state.completeMatchStart,
        refuseMatchStart: state.refuseMatchStart,
        nowMs: clock.nowMatchEpochMs,
        nowDeviceEpochMs: clock.nowDeviceEpochMs,
        publishMatchLifecycleOutput,
        arenaMatchRef: state.arenaMatchRef,
        arenaSnapshotRef: state.arenaSnapshotRef,
        roomIdRef: state.roomIdRef,
        setActiveEvent: state.setActiveEvent,
        setArenaSnapshot: state.setArenaSnapshot,
        setPickupAcceptances: state.setPickupAcceptances,
        setRemoteEvents: state.setRemoteEvents,
        setRemotePlayerHits: state.setRemotePlayerHits
    });
    const acceptDirectorOutput = useArenaDirectorMessageAcceptance({
        nowMs: clock.nowMatchEpochMs,
        nowMonotonicMs: clock.nowMonotonicMs,
        setError: state.setError,
        acceptEyeAttack: stateAcceptance.acceptEyeAttack,
        acceptPickup: stateAcceptance.acceptPickup,
        acceptPlayerHit: stateAcceptance.acceptPlayerHit,
        arenaSnapshotRef: state.arenaSnapshotRef,
        holdsOwnArenaRef: state.holdsOwnArenaRef,
        roomIdRef: state.roomIdRef,
        sessionRef: state.sessionRef,
        setActiveEvent: state.setActiveEvent,
        setArenaSnapshot: state.setArenaSnapshot,
        setRemoteEvents: state.setRemoteEvents,
        setRemotePlayers: state.setRemotePlayers,
        setRemoteShots: state.setRemoteShots
    });
    const peerMessages = useArenaPeerMessageAcceptance({
        nowMs: clock.nowMatchEpochMs,
        nowMonotonicMs: clock.nowMonotonicMs,
        sessionRef: state.sessionRef,
        setRemotePlayers: state.setRemotePlayers,
        setRemoteShots: state.setRemoteShots
    });

    return { ...stateAcceptance, ...peerMessages, acceptDirectorOutput };
}

function useArenaConnectionLifecycle(
    state: ReturnType<typeof useArenaRuntimeState>,
    clock: ArenaPageClock,
    actions: Pick<
        ArenaSessionSubscriptionsInput,
        'attemptDirectorAppointment' | 'isDirectorAway' | 'runBestEffortNetworkTask'
    >
) {
    return useArenaConnectionSessionLifecycle({
        ...actions,
        arenaMatchRef: state.arenaMatchRef,
        directorAttemptRef: state.directorAttemptRef,
        arenaSnapshotRef: state.arenaSnapshotRef,
        setArenaSnapshot: state.setArenaSnapshot,
        nowMonotonicMs: clock.nowMonotonicMs,
        nowDeviceEpochMs: clock.nowDeviceEpochMs,
        clearRoomScopedArenaState: state.clearRoomScopedArenaState,
        bumpNetworkGeneration: state.bumpNetworkGeneration,
        connectionState: state.connectionState,
        currentNetworkSignal: state.currentNetworkSignal,
        isCurrentNetworkGeneration: state.isCurrentNetworkGeneration,
        roomIdRef: state.roomIdRef,
        setConnectionState: state.setConnectionState,
        setDirectorStatus: state.setDirectorStatus,
        setError: state.setError,
        setPresenceNotices: state.setPresenceNotices,
        setRemotePlayers: state.setRemotePlayers,
        setRoomId: state.setRoomId,
        setRooms: state.setRooms,
        setSession: state.setSession
    });
}

interface ArenaMatchLifecyclesInput {
    readonly state: ReturnType<typeof useArenaRuntimeState>;
    readonly clock: ArenaPageClock;
    readonly messages: ReturnType<typeof useArenaMessageAcceptance>;
    readonly transport: ReturnType<typeof useArenaTransport>;
    readonly recovery: ReturnType<typeof useArenaDirectorRecovery>;
    readonly casual: boolean;
}

function useArenaMatchLifecycles(
    { state, clock, messages, transport, recovery, casual }: ArenaMatchLifecyclesInput
) {
    const { timers, offerAnswers, stateRecovery } = recovery;
    const director = useArenaDirectorAppointment({
        timers,
        nowDeviceEpochMs: clock.nowDeviceEpochMs,
        offerAnswers,
        stateRecovery,
        arenaSnapshotRef: state.arenaSnapshotRef,
        holdsOwnArenaRef: state.holdsOwnArenaRef,
        currentNetworkSignal: state.currentNetworkSignal,
        arenaMatchRef: state.arenaMatchRef,
        isCurrentNetworkGeneration: state.isCurrentNetworkGeneration,
        networkGenerationRef: state.networkGenerationRef,
        roomIdRef: state.roomIdRef,
        setDirectorAttempt: state.setDirectorAttempt,
        setDirectorStatus: state.setDirectorStatus,
        setGameDiagnostics: state.setGameDiagnostics
    });
    useArenaMatchRuntime(
        {
            nowMs: clock.nowMatchEpochMs,
            nowMonotonicMs: clock.nowMonotonicMs,
            timers,
            acceptDirectorOutput: messages.acceptDirectorOutput,
            acceptPeerShot: messages.acceptPeerShot,
            acceptMatchStartIntent: messages.acceptMatchStartIntent,
            acceptRematchIntent: messages.acceptRematchIntent,
            acceptMotionMessage: messages.acceptMotionMessage,
            acceptPickup: messages.acceptPickup,
            acceptPlayerHit: messages.acceptPlayerHit,
            activeMatchRoomIdRef: state.activeMatchRoomIdRef,
            arenaMatchRef: state.arenaMatchRef,
            arenaSnapshotRef: state.arenaSnapshotRef,
            holdsOwnArenaRef: state.holdsOwnArenaRef,
            offerAnswers,
            stateRecovery,
            bumpNetworkGeneration: state.bumpNetworkGeneration,
            connectionState: state.connectionState,
            countPlayerHitRefusal: state.countPlayerHitRefusal,
            isCurrentNetworkGeneration: state.isCurrentNetworkGeneration,
            networkGenerationRef: state.networkGenerationRef,
            roomId: casual ? state.roomId : undefined,
            spectating: state.spectating,
            roomIdRef: state.roomIdRef,
            runBestEffortNetworkTask: transport.runBestEffortNetworkTask,
            setActiveEvent: state.setActiveEvent,
            setArenaSnapshot: state.setArenaSnapshot,
            setDirectorStatus: state.setDirectorStatus,
            setError: state.setError,
            setGameDiagnostics: state.setGameDiagnostics,
            setRemoteEvents: state.setRemoteEvents
        },
        director.attemptDirectorAppointment
    );
    return director;
}

interface ArenaConnectionActionsInput {
    readonly connect: ReturnType<typeof useArenaConnectionLifecycle>['connect'];
    readonly reconnect: ArenaConnection['reconnect'];
    readonly attemptDirectorAppointment: ReturnType<typeof useArenaMatchLifecycles>['attemptDirectorAppointment'];
}

function useArenaConnectionActions(
    state: ReturnType<typeof useArenaRuntimeState>,
    clock: ArenaPageClock,
    connection: ArenaConnectionActionsInput
) {
    const sessionActions = useArenaSessionActions({
        arenaMatchRef: state.arenaMatchRef,
        attemptDirectorAppointment: connection.attemptDirectorAppointment,
        clearRoomScopedArenaState: state.clearRoomScopedArenaState,
        connect: connection.connect,
        reconnect: connection.reconnect,
        connectionState: state.connectionState,
        isNetworkEnabled: state.isNetworkEnabled,
        resetForSignedOutAuth: state.resetForSignedOutAuth,
        roomId: state.roomId,
        roomIdRef: state.roomIdRef,
        rooms: state.rooms,
        sessionRef: state.sessionRef,
        setConnectionState: state.setConnectionState,
        setError: state.setError,
        setLeaving: state.setLeaving,
        setOpenRooms: state.setOpenRooms,
        setOpenRoomsError: state.setOpenRoomsError,
        setOpenRoomsStatus: state.setOpenRoomsStatus,
        setDirectoryOrder: state.setDirectoryOrder,
        setRoomId: state.setRoomId,
        setRooms: state.setRooms,
        setSession: state.setSession
    });
    const diagnosticActions = useArenaDiagnosticActions({
        nowDeviceEpochMs: clock.nowDeviceEpochMs,
        arenaMatchRef: state.arenaMatchRef,
        currentNetworkSignal: state.currentNetworkSignal,
        diagnosticsRefreshRef: state.diagnosticsRefreshRef,
        isCurrentNetworkGeneration: state.isCurrentNetworkGeneration,
        isNetworkEnabled: state.isNetworkEnabled,
        networkGenerationRef: state.networkGenerationRef,
        sessionRef: state.sessionRef,
        setGameDiagnostics: state.setGameDiagnostics,
        setHttpDiagnostics: state.setHttpDiagnostics,
        setPresenceNotices: state.setPresenceNotices,
        setRtcLanes: state.setRtcLanes,
        setTransportDiagnostics: state.setTransportDiagnostics,
        transportDiagnosticsRef: state.transportDiagnosticsRef
    });
    return { sessionActions, diagnosticActions };
}

interface ArenaGameActionsInput {
    readonly state: ReturnType<typeof useArenaRuntimeState>;
    readonly clock: ArenaPageClock;
    readonly transport: ReturnType<typeof useArenaTransport>;
    readonly publishMatchLifecycleOutput: ArenaMatchDelivery['publishMatchLifecycleOutput'];
    readonly stateRecovery: ArenaDirectorStateRecovery;
}

function useArenaGameActions(input: ArenaGameActionsInput) {
    const { state, clock, transport } = input;
    const presenceActions = useArenaPresenceActions({
        nowMonotonicMs: clock.nowMonotonicMs,
        arenaMatchRef: state.arenaMatchRef,
        isNetworkEnabled: state.isNetworkEnabled,
        localAvatarProfileRef: state.localAvatarProfileRef,
        networkGenerationRef: state.networkGenerationRef,
        poseSendBudget: state.poseSendBudget,
        roomIdRef: state.roomIdRef,
        runBestEffortNetworkTask: transport.runBestEffortNetworkTask,
        sessionRef: state.sessionRef
    });
    const combatActions = useArenaCombatActions({
        nowMs: clock.nowMatchEpochMs,
        arenaMatchRef: state.arenaMatchRef,
        directorStatusRef: state.directorStatusRef,
        isNetworkEnabled: state.isNetworkEnabled,
        networkGenerationRef: state.networkGenerationRef,
        roomIdRef: state.roomIdRef,
        runBestEffortNetworkTask: transport.runBestEffortNetworkTask,
        sessionRef: state.sessionRef
    });
    const worldActions = useArenaWorldActions({
        nowMs: clock.nowMatchEpochMs,
        nowDeviceEpochMs: clock.nowDeviceEpochMs,
        beginMatchStart: state.beginMatchStart,
        refuseMatchStart: state.refuseMatchStart,
        publishMatchLifecycleOutput: input.publishMatchLifecycleOutput,
        stateRecovery: input.stateRecovery,
        isCurrentNetworkGeneration: state.isCurrentNetworkGeneration,
        arenaMatchRef: state.arenaMatchRef,
        arenaSnapshotRef: state.arenaSnapshotRef,
        holdsOwnArenaRef: state.holdsOwnArenaRef,
        directorStatusRef: state.directorStatusRef,
        isNetworkEnabled: state.isNetworkEnabled,
        networkGenerationRef: state.networkGenerationRef,
        roomIdRef: state.roomIdRef,
        runBestEffortNetworkTask: transport.runBestEffortNetworkTask,
        scheduleReliableArenaSnapshot: transport.scheduleReliableArenaSnapshot,
        sessionRef: state.sessionRef,
        setActiveEvent: state.setActiveEvent,
        setArenaSnapshot: state.setArenaSnapshot
    });
    return { presenceActions, combatActions, worldActions };
}

function toArenaConnectionView(input: ArenaConnectionViewInput): ArenaConnection {
    const { state, matchDelivery, presence, connectionActions, gameActions, tournament, handOverDirector, reconnect } =
        input;
    const arenaSnapshot = tournament.mode === 'casual'
        ? state.arenaSnapshot
        : tournament.snapshot?.state
        ? toArenaSnapshot(tournament.snapshot.state.arena, state.roomId, tournament.snapshot.observedAtEpochMs)
        : undefined;
    return {
        tournament,
        session: state.session,
        connectionState: state.connectionState,
        error: tournament.error ?? state.error,
        roomId: state.roomId,
        leaving: state.leaving,
        rooms: state.rooms,
        openRooms: state.openRooms,
        openRoomsError: state.openRoomsError,
        openRoomsStatus: state.openRoomsStatus,
        directoryOrder: state.directoryOrder,
        directorStatus: state.directorStatus,
        rtcLanes: state.rtcLanes,
        directorAttempt: state.directorAttempt,
        matchDelivery,
        gameDiagnostics: state.gameDiagnostics,
        transportDiagnostics: state.transportDiagnostics,
        httpDiagnostics: state.httpDiagnostics,
        playerHitRefusals: state.playerHitRefusals,
        linkState: presence.linkState,
        presenceNotices: state.presenceNotices,
        authStorageKind: readAuthSessionStorageKind(),
        authGeneration: state.networkGenerationRef.current,
        networkEnabled: state.isNetworkEnabled(),
        spectating: state.spectating,
        logoutQuiesced: state.connectionState === 'signed-out' &&
            !state.sessionRef.current &&
            !state.roomIdRef.current &&
            !state.arenaMatchRef.current,
        aiStatus: state.aiStatus,
        aiError: state.aiError,
        activeEvent: state.activeEvent,
        arenaSnapshot,
        matchStart: state.matchStart,
        getArenaSnapshot: () => tournament.mode === 'casual' ? state.arenaSnapshotRef.current : arenaSnapshot,
        remoteEvents: state.remoteEvents,
        remotePlayers: state.remotePlayers,
        remoteShots: state.remoteShots,
        remotePlayerHits: state.remotePlayerHits,
        pickupAcceptances: state.pickupAcceptances,
        ...connectionActions.sessionActions,
        closeResults: state.clearRoomScopedArenaState,
        ...connectionActions.diagnosticActions,
        handOverDirector,
        reconnect,
        dismissPresenceNotice: presence.dismissPresenceNotice,
        dismissMatchStartRefusal: state.clearMatchStart,
        ...gameActions.presenceActions,
        ...gameActions.combatActions,
        ...gameActions.worldActions
    };
}
