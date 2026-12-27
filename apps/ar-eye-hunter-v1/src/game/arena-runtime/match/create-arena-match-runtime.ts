import { isArenaSnapshotAhead, isArenaSnapshotBehindCompletedMatch } from '@ar-eye-hunter/arena-match.ts';
import { hasValidArenaRematch } from '@ar-eye-hunter/arena-rematch.ts';
import type {
    Dispatch,
    RefObject,
    SetStateAction
} from 'react';

import { rallar } from '@shared-web/browser/rallar.ts';
import type { RallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { Timers } from '@shared/resilience/timers.ts';

import { GAME_PROTOCOL, type ArenaEvent, type ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';
import type { PlayerHitRefusalReason } from '@ar-eye-hunter/simulation.ts';
import type { GameRealtimeMessage } from '../../arena-contracts.ts';
import { createArenaRallarGameMatch } from '../../rallar-game-match-adapter.ts';
import { isCurrentArenaSpectator, keepsArenaPlayerSession } from '../arena-participation.ts';
import type { ArenaPeerMessageAcceptance } from '../messages/use-arena-peer-message-acceptance.ts';
import { resolveArenaActiveEvent } from '../state/resolve-arena-active-event.ts';
import type { ArenaStateAcceptance } from '../state/use-arena-state-acceptance.ts';
import {
    acceptArenaMatchInput,
    acceptArenaRelayedPose,
    type ArenaMatchInputEnvelope,
    type ArenaMatchInputOwner
} from './acceptance/accept-arena-match-input.ts';
import { acceptArenaMatchIntent } from './acceptance/accept-arena-match-intent.ts';
import type { ArenaDirectorOfferAnswers } from './arena-director-offer-answers.ts';
import type { ArenaDirectorStateRecovery } from './arena-director-state-recovery.ts';
import { ArenaHeldPlaces } from './arena-held-places.ts';
import { createArenaMatchHandle, type ArenaMatchHandle } from './create-arena-match-handle.ts';

export interface ArenaMatchRuntimeInput
    extends
        Pick<
            ArenaStateAcceptance,
            'acceptRematchIntent' | 'acceptMatchStartIntent' | 'acceptPickup' | 'acceptPlayerHit'
        >,
        ArenaPeerMessageAcceptance {
    readonly nowMs: () => number;
    readonly nowMonotonicMs: () => number;
    readonly timers: Timers;
    readonly acceptDirectorOutput: (message: GameRealtimeMessage, isCurrent: () => boolean) => void;
    readonly arenaMatchRef: RefObject<ArenaMatchHandle | undefined>;
    readonly arenaSnapshotRef: Readonly<RefObject<ArenaSnapshot | undefined>>;
    readonly holdsOwnArenaRef: RefObject<boolean>;
    /** The answers to this page's open offer, while it directs the room. */
    readonly offerAnswers: ArenaDirectorOfferAnswers;
    readonly stateRecovery: Pick<ArenaDirectorStateRecovery, 'attach' | 'observe' | 'holds' | 'waitForRelease'>;
    readonly isCurrentNetworkGeneration: (generation: number) => boolean;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly runBestEffortNetworkTask: <T>(
        task: () => Promise<T> | undefined,
        generation?: number
    ) => void;
    readonly countPlayerHitRefusal: (reason: PlayerHitRefusalReason) => void;
    readonly setActiveEvent: Dispatch<SetStateAction<ArenaEvent | undefined>>;
    readonly setArenaSnapshot: (snapshot: ArenaSnapshot | undefined) => void;
    readonly setRemoteEvents: Dispatch<SetStateAction<readonly ArenaEvent[]>>;
}

export interface ArenaMatchRuntime {
    readonly match: ArenaMatchHandle;
    /** Takes a position that reached this page through other players' links. */
    readonly acceptRelayedPose: (envelope: ArenaMatchInputEnvelope) => Promise<void>;
}

export function createArenaMatchRuntime(
    input: ArenaMatchRuntimeInput,
    generation: number,
    roomId: string
): ArenaMatchRuntime {
    const isCurrent = () => input.isCurrentNetworkGeneration(generation);
    const poseOwner: ArenaMatchInputOwner = {
        input,
        generation,
        heldPlaces: new ArenaHeldPlaces(),
        acceptedPoses: new Map(),
        missedEliminationAnswer: {}
    };
    const directorArena = createDirectorArenaAcceptance(input, isCurrent);
    const rallarMatch = createArenaRallarGameMatch({
        rallar,
        nowEpochMs: input.nowMs,
        roomId,
        // A director that is recovering its players' arena answers no sync with its own.
        readSnapshot: () => input.stateRecovery.holds() ? undefined : input.arenaSnapshotRef.current,
        onPresence: (envelope) => {
            if (isCurrent()) {
                input.acceptMotionMessage(envelope.senderId, envelope.payload, isCurrent);
            }
        },
        onInput: (envelope) => acceptArenaMatchInput(poseOwner, envelope),
        onIntent: (envelope) => acceptArenaMatchIntent(poseOwner, envelope),
        onEvent: (envelope) => {
            if (isCurrent() && envelope.payload.kind === 'director-hand-over-offer') {
                answerArenaHandOverOffer(input, envelope.payload.offerId);
                return;
            }
            if (isCurrent() && envelope.payload.kind !== 'director-pose-frame') {
                directorArena.acceptEvent(envelope);
            }
        },
        onLive: (envelope) => {
            // The handler's type names the pose frame; the match passes the director's payload on unchecked.
            if (isCurrent() && envelope.payload.kind === 'director-pose-frame') {
                input.acceptDirectorOutput(envelope.payload, isCurrent);
            }
        },
        onSnapshot: directorArena.acceptSnapshot,
        onSyncRequest: async () => {
            const snapshot = input.arenaSnapshotRef.current;
            if (isCurrent() && snapshot && !input.stateRecovery.holds()) {
                await input.arenaMatchRef.current?.publishSnapshot(snapshot, { reliable: true });
            }
        }
    });
    const match = createArenaMatchHandle(rallarMatch, {
        timers: input.timers,
        publish: (message) => input.runBestEffortNetworkTask(() => rallarMatch.publishEvent(message), generation)
    });
    input.stateRecovery.attach({
        match,
        roomId,
        readSnapshot: () => input.arenaSnapshotRef.current,
        holdsOwnArena: () => input.holdsOwnArenaRef.current,
        adoptSnapshot: (snapshot) => acceptArenaSnapshot(input, isCurrent, snapshot)
    });
    match.onStatus(() => input.stateRecovery.observe(match));
    return { match, acceptRelayedPose: (envelope) => acceptArenaRelayedPose(poseOwner, envelope) };
}

interface DirectorArenaAcceptance {
    readonly acceptEvent: (envelope: RallarGameEnvelope<GameRealtimeMessage>) => void;
    readonly acceptSnapshot: (envelope: RallarGameEnvelope<ArenaSnapshot>) => void;
}

/**
 * Takes the events and snapshots of the room's directors. A snapshot and an event of one director are not kept in
 * order, so a snapshot that arrives behind a newer event is refused: it would set the arena back until the next one.
 * Only the director page that gave this page its arena is held to that, with its last snapshot or with the match start
 * that opened the arena (D1430); another one, or a reloaded one, can hold an older arena (D1367).
 */
function createDirectorArenaAcceptance(
    input: ArenaMatchRuntimeInput,
    isCurrent: () => boolean
): DirectorArenaAcceptance {
    let arenaPageKey: string | undefined;
    return {
        acceptEvent: (envelope) => {
            const held = input.arenaSnapshotRef.current;
            input.acceptDirectorOutput(envelope.payload, isCurrent);
            if (!held && input.arenaSnapshotRef.current) {
                arenaPageKey = toDirectorPageKey(envelope);
            }
        },
        acceptSnapshot: (envelope) => {
            const pageKey = toDirectorPageKey(envelope);
            const held = input.arenaSnapshotRef.current;
            if (pageKey === arenaPageKey && held && isArenaSnapshotAhead(held, envelope.payload)) {
                return;
            }
            if (acceptArenaSnapshot(input, isCurrent, envelope.payload)) {
                arenaPageKey = pageKey;
            }
        }
    };
}

function toDirectorPageKey(
    { directorEpoch, senderGenerationId }: Pick<RallarGameEnvelope<unknown>, 'directorEpoch' | 'senderGenerationId'>
): string {
    return JSON.stringify([directorEpoch, senderGenerationId]);
}

/**
 * The page takes a director's snapshot, or the arena a player answered its new director with, as the room's state; a
 * snapshot behind the completed match the page holds, which only a director without the room's state sends, is
 * refused (D1116 Q9).
 */
function acceptArenaSnapshot(input: ArenaMatchRuntimeInput, isCurrent: () => boolean, payload: ArenaSnapshot): boolean {
    const { currentRoom, currentRoomRef } = rallar.rooms.state();
    if (
        !currentRoomRef || !isCurrent() || !hasValidArenaRematch(payload.match) ||
        isArenaSnapshotBehindCompletedMatch(input.arenaSnapshotRef.current, payload)
    ) {
        return false;
    }
    const snapshot = {
        ...payload,
        players: payload.players.filter((player) => keepsArenaPlayerSession(currentRoom, player.sessionId))
    };
    input.setArenaSnapshot(snapshot);
    input.holdsOwnArenaRef.current = false;
    const nowEpochMs = input.nowMs();
    input.setActiveEvent((previous) =>
        isCurrent() ? resolveArenaActiveEvent(previous, payload.activeEvent, nowEpochMs) : previous
    );
    input.setRemoteEvents((previous) => isCurrent() ? payload.events : previous);
    return true;
}

/** A player page answers its director's offer with the arena it holds, or with none. */
function answerArenaHandOverOffer(input: ArenaMatchRuntimeInput, offerId: string): void {
    const match = input.arenaMatchRef.current;
    const sessionId = rallar.session()?.sessionId;
    if (!match || !sessionId || isCurrentArenaSpectator() || match.status().directorPeerId === sessionId) {
        return;
    }
    // The director reads the answers it receives; the send's delivery is not awaited.
    void match.sendIntent({
        protocol: GAME_PROTOCOL,
        kind: 'player-hand-over-answer',
        sessionId,
        offerId,
        snapshot: input.holdsOwnArenaRef.current ? null : input.arenaSnapshotRef.current ?? null
    }).catch(() => {});
}
