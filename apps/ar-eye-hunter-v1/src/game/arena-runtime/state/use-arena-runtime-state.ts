import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type Dispatch,
    type RefObject,
    type SetStateAction
} from 'react';

import { toSessionEndNotice } from '@shared-web/browser/auth/to-session-end-message.ts';
import { readWebSocketTicketBackoffState } from '@shared-web/browser/auth/websocket-ticket-http-api.ts';
import {
    rallar,
    type RallarDirectorStatus,
    type RallarRoomSummary
} from '@shared-web/browser/rallar.ts';
import { isGuestSeatEnd } from '@shared-web/browser/session/is-guest-seat-end.ts';
import type { RallarGameDiagnostics } from '@shared-web/game/mod.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupDirectoryEntry, GroupDirectoryOrder } from '@shared/api/group-directory/group-directory-types.ts';

import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { LatestValueTimer } from '@shared/resilience/timing/latest-value-timer.ts';

import { isArenaSpectator } from '../arena-participation.ts';
import { useArenaMatchStartState } from './use-arena-match-start-state.ts';

import type {
    ArenaEvent,
    ArenaSnapshot,
    PickupAccepted,
    PlayerHitAccepted
} from '@ar-eye-hunter/arena-contracts.ts';
import type { PlayerHitRefusalReason } from '@ar-eye-hunter/simulation.ts';
import type {
    RemotePlayer,
    RemoteShot,
    RtcLaneStatus
} from '../../arena-contracts.ts';
import type { AvatarProfile } from '../../avatarProfile.ts';
import type {
    ArenaLinkState,
    ArenaPresenceNotice,
    ArenaPresencePlayerSummary
} from '../../squad-link.ts';
import type {
    ArenaAiStatus,
    ArenaConnection,
    ArenaConnectionState,
    ArenaHttpDiagnostics,
    ArenaTransportDiagnostics,
    DirectorAttemptState,
    PlayerHitRefusals
} from '../arena-connection-contracts.ts';
import type { ArenaMatchHandle } from '../match/create-arena-match-handle.ts';

export function useArenaRuntimeState() {
    const state = useArenaStateOwners();
    const { scheduler, simulation, matchStart, presence, diagnostics } = state;
    const currentRoom = state.rooms.rooms.find((room) => room.roomId === state.rooms.roomId);
    const spectating = isArenaSpectator(currentRoom?.snapshot, state.auth.session?.clientId);
    const clearRoomScopedArenaState = useCallback(() => {
        scheduler.resetReliableArenaSnapshotScheduler();
        simulation.clearSimulation();
        matchStart.clearMatchStart();
        presence.clearPresence();
        diagnostics.clearRoomDiagnostics();
    }, [
        scheduler.resetReliableArenaSnapshotScheduler,
        simulation.clearSimulation,
        matchStart.clearMatchStart,
        presence.clearPresence,
        diagnostics.clearRoomDiagnostics
    ]);
    const resetForSignedOutAuth = useArenaAuthenticationLifecycle(state, clearRoomScopedArenaState);
    return {
        ...state.auth,
        ...state.rooms,
        ...state.directory,
        ...state.director,
        ...state.diagnostics,
        ...state.simulation,
        ...state.matchStart,
        ...state.presence,
        ...state.scheduler,
        ...state.network,
        ...state.ai,
        spectating,
        clearRoomScopedArenaState,
        resetForSignedOutAuth
    };
}

function useArenaStateOwners() {
    const directory = useArenaDirectoryState();
    const auth = useArenaAuthState(directory.resetOpenRooms);
    const rooms = useArenaRoomState();
    const director = useArenaDirectorState();
    const diagnostics = useArenaDiagnosticsState();
    const simulation = useArenaSimulationState();
    const matchStart = useArenaMatchStartState();
    const presence = useArenaPresenceState();
    const scheduler = useArenaSnapshotSchedulerState();
    const network = useArenaNetworkState(
        auth.sessionRef,
        rooms.roomIdRef,
        scheduler.resetReliableArenaSnapshotScheduler
    );
    const ai = useArenaAiState();
    return { auth, rooms, directory, director, diagnostics, simulation, matchStart, presence, scheduler, network, ai };
}

function useArenaAuthenticationLifecycle(
    state: ReturnType<typeof useArenaStateOwners>,
    clearRoomScopedArenaState: () => void
) {
    const { auth, rooms, directory, network, director, diagnostics, ai, simulation } = state;
    const resetForSignedOutAuth = useCallback(() => {
        // The match sends the director's open tick as it stops, which the next generation would refuse.
        network.arenaMatchRef.current?.stop();
        network.bumpNetworkGeneration();
        network.arenaMatchRef.current = undefined;
        network.activeMatchRoomIdRef.current = undefined;
        auth.setSession(undefined);
        rooms.roomIdRef.current = undefined;
        rooms.setRoomId(undefined);
        rooms.setRooms([]);
        directory.resetOpenRooms();
        clearRoomScopedArenaState();
        director.resetDirector();
        diagnostics.resetDiagnostics();
        ai.resetAi();
        auth.setError(undefined);
        auth.setConnectionState('signed-out');
    }, [
        network.bumpNetworkGeneration,
        auth.setSession,
        directory.resetOpenRooms,
        clearRoomScopedArenaState,
        director.resetDirector,
        diagnostics.resetDiagnostics,
        ai.resetAi
    ]);
    useEffect(() =>
        rallar.auth.onChange((state) => {
            const previous = auth.sessionRef.current;
            if (state.authenticated) {
                if (!previous) {
                    clearRoomScopedArenaState();
                    auth.setError(undefined);
                }
                auth.setSession(state.session);
                return;
            }
            const arena = simulation.arenaSnapshotRef.current;
            resetForSignedOutAuth();
            // A guest whose seat has ended still reads the results, until the guest closes them or a player signs in.
            if (arena?.match?.status === 'complete' && isGuestSeatEnd(previous, state)) {
                simulation.setArenaSnapshot(arena);
            }
            // Beside the sign-in form; the page has a dialog of its own for a guest.
            if (!previous?.guestRoom) {
                auth.setError(toSessionEndNotice(previous, state) ?? undefined);
            }
        }, { emitCurrent: true }), [
        auth.setSession,
        resetForSignedOutAuth,
        clearRoomScopedArenaState,
        simulation.setArenaSnapshot
    ]);
    return resetForSignedOutAuth;
}

function useArenaDirectoryState() {
    const [openRooms, setOpenRooms] = useState<readonly GroupDirectoryEntry[]>([]);
    const [openRoomsStatus, setOpenRoomsStatus] = useState<ArenaConnection['openRoomsStatus']>('idle');
    const [openRoomsError, setOpenRoomsError] = useState<string | undefined>();
    const [directoryOrder, setDirectoryOrder] = useState<GroupDirectoryOrder>('online-members');
    const resetOpenRooms = useCallback(() => {
        setOpenRooms([]);
        setOpenRoomsStatus('idle');
        setOpenRoomsError(undefined);
    }, []);
    return {
        openRooms,
        openRoomsStatus,
        openRoomsError,
        directoryOrder,
        setDirectoryOrder,
        setOpenRooms,
        setOpenRoomsStatus,
        setOpenRoomsError,
        resetOpenRooms
    };
}

function useArenaAuthState(resetOpenRooms: () => void) {
    const [session, setAuthSession] = useState<AuthSession | undefined>(() => rallar.auth.restore());
    const sessionRef = useRef(session);
    const [connectionState, setConnectionState] = useState<ArenaConnectionState>(() =>
        session ? 'connecting' : 'signed-out'
    );
    const [error, setError] = useState<string | undefined>();
    const setSession: Dispatch<SetStateAction<AuthSession | undefined>> = useCallback((next) => {
        const nextSession = typeof next === 'function' ? next(sessionRef.current) : next;
        if (
            nextSession?.sessionId !== sessionRef.current?.sessionId ||
            nextSession?.clientId !== sessionRef.current?.clientId
        ) {
            resetOpenRooms();
        }
        sessionRef.current = nextSession;
        setAuthSession(nextSession);
    }, [resetOpenRooms]);
    return { session, sessionRef, setSession, connectionState, setConnectionState, error, setError };
}

function useArenaRoomState() {
    const [roomId, setRoomId] = useState<string | undefined>();
    const [leaving, setLeaving] = useState(false);
    const [rooms, setRooms] = useState<readonly RallarRoomSummary[]>([]);
    const roomIdRef = useRef<string | undefined>(undefined);
    useEffect(() => void (roomIdRef.current = roomId), [roomId]);
    return { roomId, setRoomId, leaving, setLeaving, rooms, setRooms, roomIdRef };
}

function useArenaDirectorState() {
    const [directorStatus, setDirectorStatus] = useState<RallarDirectorStatus>(() => rallar.director.status());
    const [directorAttempt, setDirectorAttempt] = useState<DirectorAttemptState>(() => ({ status: 'idle' }));
    const directorStatusRef = useRef(directorStatus);
    const directorAttemptRef = useRef(directorAttempt);
    const resetDirector = useCallback(() => {
        directorStatusRef.current = rallar.director.status();
        directorAttemptRef.current = { status: 'idle' };
        setDirectorStatus(directorStatusRef.current);
        setDirectorAttempt(directorAttemptRef.current);
    }, []);
    useEffect(() => void (directorStatusRef.current = directorStatus), [directorStatus]);
    useEffect(() => void (directorAttemptRef.current = directorAttempt), [directorAttempt]);
    return {
        directorStatus,
        setDirectorStatus,
        directorAttempt,
        setDirectorAttempt,
        directorStatusRef,
        directorAttemptRef,
        resetDirector
    };
}

function useArenaDiagnosticsState() {
    const [gameDiagnostics, setGameDiagnostics] = useState<RallarGameDiagnostics | undefined>();
    const [transportDiagnostics, setTransportDiagnostics] = useState<ArenaTransportDiagnostics>({ realtimeHealth: [] });
    const [httpDiagnostics, setHttpDiagnostics] = useState<ArenaHttpDiagnostics>({
        apiConfig: { status: 'idle' },
        ice: { status: 'idle' }
    });
    const [rtcLanes, setRtcLanes] = useState<readonly RtcLaneStatus[]>([]);
    const [playerHitRefusals, setPlayerHitRefusals] = useState<PlayerHitRefusals>({});
    const transportDiagnosticsRef = useRef(transportDiagnostics);
    const diagnosticsRefreshRef = useRef<Promise<void> | undefined>(undefined);
    const clearRoomDiagnostics = useCallback(() => {
        setGameDiagnostics(undefined);
        setRtcLanes([]);
        setPlayerHitRefusals({});
    }, []);
    const countPlayerHitRefusal = useCallback(
        (reason: PlayerHitRefusalReason) =>
            setPlayerHitRefusals((previous) => ({ ...previous, [reason]: (previous[reason] ?? 0) + 1 })),
        []
    );
    const resetDiagnostics = useCallback(() => {
        transportDiagnosticsRef.current = { realtimeHealth: [], wsTicketBackoff: readWebSocketTicketBackoffState() };
        setTransportDiagnostics(transportDiagnosticsRef.current);
        setHttpDiagnostics({ apiConfig: { status: 'idle' }, ice: { status: 'idle' } });
    }, []);
    useEffect(() => void (transportDiagnosticsRef.current = transportDiagnostics), [transportDiagnostics]);
    return {
        gameDiagnostics,
        setGameDiagnostics,
        transportDiagnostics,
        setTransportDiagnostics,
        httpDiagnostics,
        setHttpDiagnostics,
        rtcLanes,
        setRtcLanes,
        playerHitRefusals,
        countPlayerHitRefusal,
        transportDiagnosticsRef,
        diagnosticsRefreshRef,
        clearRoomDiagnostics,
        resetDiagnostics
    };
}

function useArenaSimulationState() {
    const [arenaSnapshot, setRenderedArenaSnapshot] = useState<ArenaSnapshot | undefined>();
    const [remoteEvents, setRemoteEvents] = useState<readonly ArenaEvent[]>([]);
    const [activeEvent, setActiveEvent] = useState<ArenaEvent | undefined>();
    const [remotePlayers, setRemotePlayers] = useState<ReadonlyMap<string, RemotePlayer>>(new Map());
    const [remoteShots, setRemoteShots] = useState<readonly RemoteShot[]>([]);
    const [remotePlayerHits, setRemotePlayerHits] = useState<readonly PlayerHitAccepted[]>([]);
    const [pickupAcceptances, setPickupAcceptances] = useState<readonly PickupAccepted[]>([]);
    const arenaSnapshotRef = useRef(arenaSnapshot);
    /**
     * Whether the page opened the live snapshot itself to show a match (D1430). It is not the room's arena then, until a
     * director's snapshot replaces it or the page directs the room with it.
     */
    const holdsOwnArenaRef = useRef(false);
    /**
     * The live snapshot's only writer. A message can be accepted before React has rendered the one before it, so each
     * change is built on the ref, and the rendered snapshot follows it and is never copied back.
     */
    const setArenaSnapshot = useCallback((snapshot: ArenaSnapshot | undefined) => {
        arenaSnapshotRef.current = snapshot;
        setRenderedArenaSnapshot(snapshot);
    }, []);
    const clearSimulation = useCallback(() => {
        setArenaSnapshot(undefined);
        holdsOwnArenaRef.current = false;
        setRemoteEvents([]);
        setActiveEvent(undefined);
        setRemotePlayers(new Map());
        setRemoteShots([]);
        setRemotePlayerHits([]);
        setPickupAcceptances([]);
    }, [setArenaSnapshot]);
    return {
        arenaSnapshot,
        setArenaSnapshot,
        remoteEvents,
        setRemoteEvents,
        activeEvent,
        setActiveEvent,
        remotePlayers,
        setRemotePlayers,
        remoteShots,
        setRemoteShots,
        remotePlayerHits,
        setRemotePlayerHits,
        pickupAcceptances,
        setPickupAcceptances,
        arenaSnapshotRef: arenaSnapshotRef as Readonly<typeof arenaSnapshotRef>,
        holdsOwnArenaRef,
        clearSimulation
    };
}

function useArenaPresenceState() {
    const [presenceNotices, setPresenceNotices] = useState<readonly ArenaPresenceNotice[]>([]);
    const presencePlayersRef = useRef<readonly ArenaPresencePlayerSummary[]>([]);
    const presenceLinkRef = useRef<ArenaLinkState | undefined>(undefined);
    const presenceDirectorLabelRef = useRef<string | undefined>(undefined);
    const presenceInitializedRef = useRef(false);
    const poseSendBudget = useRef(0);
    const localAvatarProfileRef = useRef<AvatarProfile | undefined>(undefined);
    const clearPresence = useCallback(() => {
        presencePlayersRef.current = [];
        presenceLinkRef.current = undefined;
        presenceDirectorLabelRef.current = undefined;
        presenceInitializedRef.current = false;
        poseSendBudget.current = 0;
        localAvatarProfileRef.current = undefined;
        setPresenceNotices([]);
    }, []);
    return {
        presenceNotices,
        setPresenceNotices,
        presencePlayersRef,
        presenceLinkRef,
        presenceDirectorLabelRef,
        presenceInitializedRef,
        poseSendBudget,
        localAvatarProfileRef,
        clearPresence
    };
}

function useArenaSnapshotSchedulerState() {
    const [reliableSnapshotTimer] = useState(() => new LatestValueTimer<ArenaSnapshot>(createDefaultTimers()));
    const reliableSnapshotLastSentAtRef = useRef<number | undefined>(undefined);
    const reliableSnapshotLastSentRevisionRef = useRef<number | undefined>(undefined);
    const snapshotLaneReadySyncKeyRef = useRef<string | undefined>(undefined);
    const resetReliableArenaSnapshotScheduler = useCallback(() => {
        reliableSnapshotTimer.cancel();
        reliableSnapshotLastSentAtRef.current = undefined;
        reliableSnapshotLastSentRevisionRef.current = undefined;
        snapshotLaneReadySyncKeyRef.current = undefined;
    }, [reliableSnapshotTimer]);
    useEffect(() => () => reliableSnapshotTimer.cancel(), [reliableSnapshotTimer]);
    return {
        reliableSnapshotTimer,
        reliableSnapshotLastSentAtRef,
        reliableSnapshotLastSentRevisionRef,
        snapshotLaneReadySyncKeyRef,
        resetReliableArenaSnapshotScheduler
    };
}

function useArenaNetworkState(
    sessionRef: RefObject<AuthSession | undefined>,
    roomIdRef: RefObject<string | undefined>,
    resetReliableArenaSnapshotScheduler: () => void
) {
    const arenaMatchRef = useRef<ArenaMatchHandle | undefined>(undefined);
    const activeMatchRoomIdRef = useRef<string | undefined>(undefined);
    const networkGenerationRef = useRef(0);
    const networkAbortRef = useRef<AbortController>(new AbortController());
    const bumpNetworkGeneration = useCallback(() => {
        resetReliableArenaSnapshotScheduler();
        networkGenerationRef.current += 1;
        networkAbortRef.current.abort();
        networkAbortRef.current = new AbortController();
        return networkGenerationRef.current;
    }, [resetReliableArenaSnapshotScheduler]);
    const isCurrentNetworkGeneration = useCallback(
        (generation: number) => networkGenerationRef.current === generation,
        []
    );
    const currentNetworkSignal = useCallback(() => networkAbortRef.current.signal, []);
    const isNetworkEnabled = useCallback(
        () => Boolean(sessionRef.current && roomIdRef.current && arenaMatchRef.current),
        [sessionRef, roomIdRef]
    );
    return {
        arenaMatchRef,
        activeMatchRoomIdRef,
        networkGenerationRef,
        bumpNetworkGeneration,
        isCurrentNetworkGeneration,
        currentNetworkSignal,
        isNetworkEnabled
    };
}

function useArenaAiState() {
    const [aiStatus, setAiStatus] = useState<ArenaAiStatus>('idle');
    const [aiError, setAiError] = useState<string | undefined>();
    const resetAi = useCallback(() => {
        setAiStatus('idle');
        setAiError(undefined);
    }, []);
    return { aiStatus, setAiStatus, aiError, setAiError, resetAi };
}
