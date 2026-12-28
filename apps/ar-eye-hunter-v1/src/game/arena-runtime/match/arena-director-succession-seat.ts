import type { Dispatch, RefObject, SetStateAction } from 'react';

import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import { rallar, type RallarDirectorStatus } from '@shared-web/browser/rallar.ts';
import type { RallarGameHostAppointResult } from '@shared-web/game/director/rallar-game-director-appointment-contracts.ts';
import {
    PLAYER_HOSTED_ROOM_DIRECTOR_POLICY,
    RoomDirectorSuccessionRuntime
} from '@shared-web/game/director/room-director-succession-runtime.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { Either } from '@shared/resilience/Either.ts';

import type { ArenaSnapshot } from '@ar-eye-hunter/arena-contracts.ts';

import type { DirectorAttemptSource } from '../arena-connection-contracts.ts';

export type ArenaAppointResult = Pick<RallarGameHostAppointResult, 'status' | 'reason' | 'directorStatus'>;

export interface ArenaDirectorSuccessionSeatInput {
    readonly arenaSnapshotRef: Readonly<RefObject<ArenaSnapshot | undefined>>;
    readonly holdsOwnArenaRef: Readonly<RefObject<boolean>>;
    readonly roomIdRef: RefObject<string | undefined>;
    readonly setDirectorStatus: Dispatch<SetStateAction<RallarDirectorStatus>>;
}

export interface ArenaSuccessionAttempt {
    readonly source: DirectorAttemptSource;
    readonly room: GroupSnapshot;
    readonly roomRef: GroupRef;
    readonly session: AuthSession;
    readonly signal: AbortSignal;
}

interface HeldSuccession {
    readonly roomRef: GroupRef;
    readonly sessionId: string;
    readonly runtime: RoomDirectorSuccessionRuntime;
}

/**
 * The page's seat in its arena's director succession (D1116 Q10), one per room and session so its single flight and
 * revision fence span attempts, under a player-hosted room's windows, which an arena takes when its director first
 * hands it over.
 */
export class ArenaDirectorSuccessionSeat {
    private readonly input: ArenaDirectorSuccessionSeatInput;
    private held: HeldSuccession | undefined;

    constructor(input: ArenaDirectorSuccessionSeatInput) {
        this.input = input;
    }

    /** An owner's or admin's own appointment appoints its session; any other attempt claims by the succession rule. */
    async attempt(input: ArenaSuccessionAttempt): Promise<ArenaAppointResult> {
        const { source, room, roomRef, session, signal } = input;
        const succession = this.read(roomRef, session);
        const outcome = source === 'manual' && isArenaRoomOwnerOrAdmin(room, session)
            ? await succession.appoint({ principalId: session.clientId, sessionId: session.sessionId }, signal)
            : await succession.refresh(signal);
        return toSuccessionAppointResult(outcome, session.sessionId, rallar.director.status(roomRef));
    }

    read(roomRef: GroupRef, session: AuthSession): RoomDirectorSuccessionRuntime {
        const held = this.held;
        if (held && isSameGroupRef(held.roomRef, roomRef) && held.sessionId === session.sessionId) {
            return held.runtime;
        }
        const runtime = this.create(roomRef, session);
        this.held = { roomRef, sessionId: session.sessionId, runtime };
        return runtime;
    }

    /**
     * A page that holds none of the room's arena reads every succession deadline one reconnect window later, so a
     * player that holds the room's state claims a lost seat first (D1116 Q9); it still claims once that window has
     * passed, so a room whose players all lack the state gets a director.
     */
    private create(roomRef: GroupRef, session: AuthSession): RoomDirectorSuccessionRuntime {
        const { arenaSnapshotRef, holdsOwnArenaRef, roomIdRef, setDirectorStatus } = this.input;
        return new RoomDirectorSuccessionRuntime({
            rooms: rallar.rooms,
            session: {
                roomRef,
                snapshot: () => {
                    const room = rallar.rooms.state().currentRoom;
                    return room && isSameGroupRef(room.group, roomRef) ? room : undefined;
                }
            },
            seat: { principalId: session.clientId, sessionId: session.sessionId },
            policy: PLAYER_HOSTED_ROOM_DIRECTOR_POLICY,
            compareDeadline: (deadlineEpochMs) =>
                rallar.compareDeadline(
                    arenaSnapshotRef.current !== undefined && !holdsOwnArenaRef.current
                        ? deadlineEpochMs
                        : deadlineEpochMs + PLAYER_HOSTED_ROOM_DIRECTOR_POLICY.reconnectWindowMs
                ),
            appointed: () => {
                if (roomIdRef.current === roomRef.groupId) {
                    setDirectorStatus(rallar.director.status(roomRef));
                }
            }
        });
    }
}

function isArenaRoomOwnerOrAdmin(room: GroupSnapshot, session: AuthSession): boolean {
    const role = room.members.find((member) => member.principalId === session.clientId)?.role;
    return role === 'owner' || role === 'admin';
}

/** The room after the succession command names this session or another director, or the room refused it. */
function toSuccessionAppointResult(
    outcome: Either<RoomDirectorSuccessionRuntime.Refusal, RoomDirectorOperations.View>,
    sessionId: string,
    directorStatus: RallarDirectorStatus
): ArenaAppointResult {
    if (outcome.left !== undefined) {
        return { status: 'failed', directorStatus, reason: outcome.left.reason };
    }
    return outcome.right?.appointment?.sessionId === sessionId
        ? { status: 'appointed', directorStatus }
        : { status: 'not-elected', directorStatus, reason: 'The room\'s director succession keeps its appointment.' };
}
