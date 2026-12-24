import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { isGroupActive } from '@shared/api/group-client-views.ts';

import { toAuthSessionKey } from '../../auth/to-auth-session-key.ts';
import type { GroupRef, GroupSnapshot } from '../room-group-state-translation.ts';
import { isActiveMember } from './presence-reconnect.ts';

export namespace RoomAbsences {
    export interface Input {
        readonly readSession: () => AuthSession | undefined;
        readonly findSnapshot: (room: GroupRef) => GroupSnapshot | undefined;
    }

    export interface Absence {
        readonly session: string;
        readonly room: GroupRef;
        readonly cause: 'ended' | 'withdrawn';
        /** The presence it concerns, as the page's snapshot listed it. */
        readonly presenceGenerationId: string | undefined;
    }
}

/** The rooms to which no return is to be assumed, although the page may still be a member there. */
export class RoomAbsences {
    private readonly input: RoomAbsences.Input;
    private absences: readonly RoomAbsences.Absence[] = [];

    constructor(input: RoomAbsences.Input) {
        this.input = input;
    }

    refuse(room: GroupRef): void {
        this.record(room, 'ended');
    }

    /** Leaves a recorded end as it is: asking to leave does not make the ended presence count again. */
    withdraw(room: GroupRef): void {
        const session = this.input.readSession();
        if (session && !this.find(room, session)) {
            this.record(room, 'withdrawn');
        }
    }

    /** Ends the withdrawn presence unless the answer still lists this session, or the page has entered the room again. */
    endWithdrawn(presenceGenerationId: string, answer: GroupSnapshot): void {
        const session = this.input.readSession();
        if (!session || findPresence(answer, session)) {
            return;
        }
        const withdrawn = this.find(answer.group, session);
        this.absences = this.absences.map((absence) =>
            absence === withdrawn && absence.presenceGenerationId === presenceGenerationId
                ? { ...absence, cause: 'ended' }
                : absence
        );
    }

    clear(room: GroupRef): void {
        this.absences = this.absences.filter((absence) => !isSameGroupRef(absence.room, room));
    }

    /** Drops each absence whose room now lists a later presence of this session. */
    forgetEnded(): void {
        const session = this.input.readSession();
        this.absences = this.absences.filter((absence) => {
            const snapshot = this.input.findSnapshot(absence.room);
            const presence = session && snapshot && findPresence(snapshot, session);
            return !presence || presence.generationId === absence.presenceGenerationId;
        });
    }

    /**
     * The server drops the page's presence while its socket is away; the player is still a member of the room. A room
     * whose snapshot is gone, as after 60 s without news, is one the page returns to until the server's answer ends that.
     */
    isInRoom(
        snapshot: GroupSnapshot | undefined,
        session: AuthSession | undefined,
        returningRoom: GroupRef | undefined
    ): boolean {
        if (!session) {
            return false;
        }
        if (!snapshot) {
            return returningRoom !== undefined && !this.find(returningRoom, session);
        }
        const isReturning = returningRoom !== undefined && isSameGroupRef(snapshot.group, returningRoom) &&
            !this.find(returningRoom, session) && isActiveMember(snapshot, session);
        return isGroupActive(snapshot) && (isReturning || this.isPresent(snapshot, session));
    }

    /** A snapshot from before the end still lists the presence that the server refused or has ended. */
    isPresent(snapshot: GroupSnapshot, session: AuthSession): boolean {
        const presence = findPresence(snapshot, session);
        const absence = this.find(snapshot.group, session);
        return presence !== undefined &&
            !(absence?.cause === 'ended' && absence.presenceGenerationId === presence.generationId);
    }

    private record(room: GroupRef, cause: RoomAbsences.Absence['cause']): void {
        const session = this.input.readSession();
        if (!session) {
            return;
        }
        const listed = this.input.findSnapshot(room);
        this.clear(room);
        this.absences = [...this.absences, {
            session: toAuthSessionKey(session),
            room,
            cause,
            presenceGenerationId: listed && findPresence(listed, session)?.generationId
        }];
    }

    private find(room: GroupRef, session: AuthSession): RoomAbsences.Absence | undefined {
        return this.absences.find((absence) =>
            absence.session === toAuthSessionKey(session) && isSameGroupRef(absence.room, room)
        );
    }
}

function findPresence(
    snapshot: GroupSnapshot,
    session: AuthSession
): GroupSnapshot['activeSessions'][number] | undefined {
    return snapshot.activeSessions.find((row) => row.sessionId === session.sessionId);
}
