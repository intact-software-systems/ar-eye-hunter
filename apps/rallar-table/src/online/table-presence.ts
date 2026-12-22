import type { RallarDirectorStatus, RallarRoomSession } from '@shared-web/browser/rallar.ts';
import type { RallarGameEnvelope } from '@shared-web/game/mod.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

import type { TurnState } from '../table-match.ts';
import { readTableParticipants, type TableParticipant } from '../table-participants.ts';
import {
    sameParticipant,
    seatOf,
    type TableSnapshot
} from './table-protocol.ts';

export namespace TablePresence {
    export interface Dependencies {
        readonly room: Pick<RallarRoomSession, 'roomRef' | 'snapshot'>;
        readonly protocol: string;
        session(): AuthSession | undefined;
        connected(): boolean;
        director(): RallarDirectorStatus;
        appoint(signal: AbortSignal): Promise<RallarDirectorStatus>;
        now(): number;
    }
}

/** The room snapshot establishes principals, active sessions and director identity. */
export class TablePresence {
    readonly principal: string;
    readonly owner: string;
    private readonly dependencies: TablePresence.Dependencies;
    private directorMissingAt: number | undefined;
    private lastDirector: TableParticipant | undefined;

    constructor(dependencies: TablePresence.Dependencies) {
        this.dependencies = dependencies;
        this.principal = dependencies.session()?.clientId ?? '';
        this.owner = dependencies.room.snapshot()?.group.ownerPrincipalId ?? '';
    }

    get isCreator(): boolean {
        return this.owner !== '' && this.principal === this.owner;
    }

    async hostEpoch(series: string | undefined, signal: AbortSignal) {
        const previous = this.dependencies.director();
        if (previous.appointment && !series) {
            return 'The previous host state is gone. Leave and create a new game.';
        }
        const status = previous.appointment ? previous : await this.dependencies.appoint(signal);
        if (!status.isDirector || status.appointment?.principalId !== this.owner) {
            return 'Unable to appoint the host. Leave and create a new game.';
        }
        return status.appointment.epoch;
    }

    participants(): TableParticipant[] {
        return readTableParticipants(this.dependencies.room.snapshot(), this.dependencies.now());
    }

    localParticipant(): TableParticipant | undefined {
        const session = this.dependencies.session();
        return this.participants().find((participant) =>
            participant.principalId === this.principal && participant.sessionId === session?.sessionId &&
            session.clientId === this.principal
        );
    }

    currentDirector(): TableParticipant | undefined {
        const status = this.dependencies.director();
        const director = status.appointment;
        if (
            !status.isFresh || !director || director.principalId !== this.owner ||
            !status.roomRef || !isSameGroupRef(status.roomRef, this.dependencies.room.roomRef) ||
            this.dependencies.room.snapshot()?.group.ownerPrincipalId !== this.owner
        ) {
            return undefined;
        }
        return this.participants().find((participant) =>
            participant.principalId === this.owner && participant.sessionId === director.sessionId
        );
    }

    connectedToDirector(): boolean {
        return this.dependencies.connected() && !!this.localParticipant() && !!this.currentDirector();
    }

    observe(epoch: number | undefined, graceMs: number): 'closed' | 'lost' | 'waiting' | 'changed' | 'connected' {
        const room = this.dependencies.room.snapshot();
        if (room && room.group.status !== 'active') {
            return 'closed';
        }
        const director = this.currentDirector();
        if (!this.connectedToDirector() || !director) {
            return this.waitForDirector(epoch, graceMs);
        }
        if (epoch !== undefined && this.dependencies.director().appointment?.epoch !== epoch) {
            return 'lost';
        }
        const changed = !!this.lastDirector && !sameParticipant(this.lastDirector, director);
        this.lastDirector = director;
        this.directorMissingAt = undefined;
        return changed ? 'changed' : 'connected';
    }

    private waitForDirector(epoch: number | undefined, graceMs: number): 'waiting' | 'lost' {
        const ownerAbsent = !this.participants().some((participant) => participant.principalId === this.owner);
        const previouslyHosted = epoch !== undefined || !!this.dependencies.director().appointment;
        if (this.dependencies.connected() && !this.currentDirector() && (previouslyHosted || ownerAbsent)) {
            this.directorMissingAt ??= this.dependencies.now();
            if (this.dependencies.now() - this.directorMissingAt > graceMs) {
                return 'lost';
            }
        }
        return 'waiting';
    }

    seatsReady(snapshot: TableSnapshot<TurnState> | undefined): boolean {
        if (!snapshot) {
            return false;
        }
        const seat = seatOf(snapshot, this.principal);
        const participants = this.participants();
        return seat !== undefined && sameParticipant(snapshot.seats[seat], this.localParticipant()) &&
            snapshot.seats.every((seated) => participants.some((participant) => sameParticipant(participant, seated)));
    }

    authenticatedSender(
        envelope: Pick<
            RallarGameEnvelope<never>,
            'protocol' | 'roomRef' | 'directorEpoch' | 'senderId' | 'senderGenerationId'
        >
    ): TableParticipant | undefined {
        if (
            !this.connectedToDirector() || envelope.protocol !== this.dependencies.protocol ||
            !isSameGroupRef(envelope.roomRef, this.dependencies.room.roomRef) ||
            envelope.directorEpoch !== this.dependencies.director().appointment?.epoch
        ) {
            return undefined;
        }
        return this.participants().find((participant) =>
            participant.sessionId === envelope.senderId && participant.generationId === envelope.senderGenerationId
        );
    }
}
