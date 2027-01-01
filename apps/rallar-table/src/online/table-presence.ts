import type { RallarDirectorStatus, RallarRoomSession } from '@shared-web/browser/rallar.ts';
import type { RallarGameServerClock } from '@shared-web/game/match/rallar-game-participation.ts';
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
    export interface Connection {
        readonly serverClock: RallarGameServerClock;
        session(): AuthSession | undefined;
        connected(): boolean;
        director(): RallarDirectorStatus;
        appoint(signal: AbortSignal): Promise<RallarDirectorStatus>;
        nowMonotonicMs(): number;
    }

    export interface Dependencies extends Connection {
        readonly room: Pick<RallarRoomSession, 'roomRef' | 'snapshot'>;
        readonly protocol: string;
    }

    export interface AuthenticatedSender {
        readonly sender: TableParticipant;
        readonly participants: readonly TableParticipant[];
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

    async hostEpoch(
        { series, resuming }: { readonly series?: string; readonly resuming?: boolean; },
        signal: AbortSignal
    ) {
        const previous = this.dependencies.director();
        if (resuming ? !previous.appointment : previous.appointment && !series) {
            return 'The previous host state is gone. Leave and create a new game.';
        }
        // The first heartbeat can arrive after reload. currentDirector still gates play on freshness.
        const status = previous.appointment ? previous : await this.dependencies.appoint(signal);
        if (!status.isDirector || status.appointment?.principalId !== this.owner) {
            return 'Unable to appoint the host. Leave and create a new game.';
        }
        return status.appointment.epoch;
    }

    hostSnapshot<P extends TurnState>(snapshot: TableSnapshot<P> | undefined): TableSnapshot<P> | undefined {
        if (
            snapshot && sameParticipant(this.localParticipant(), this.currentDirector()) &&
            this.dependencies.director().appointment?.epoch === snapshot.epoch
        ) {
            return snapshot;
        }
    }

    private participants(): readonly TableParticipant[] | undefined {
        const serverEpochMs = this.dependencies.serverClock.deadlineAfter(0);
        return serverEpochMs === undefined
            ? undefined
            : readTableParticipants(this.dependencies.room.snapshot(), serverEpochMs);
    }

    localParticipant(participants = this.participants()): TableParticipant | undefined {
        const session = this.dependencies.session();
        return participants?.find((participant) =>
            participant.principalId === this.principal && participant.sessionId === session?.sessionId &&
            session.clientId === this.principal
        );
    }

    currentDirector(participants = this.participants()): TableParticipant | undefined {
        const status = this.dependencies.director();
        const director = status.appointment;
        if (
            !status.isFresh || !director || director.principalId !== this.owner ||
            !status.roomRef || !isSameGroupRef(status.roomRef, this.dependencies.room.roomRef) ||
            this.dependencies.room.snapshot()?.group.ownerPrincipalId !== this.owner
        ) {
            return undefined;
        }
        return participants?.find((participant) =>
            participant.principalId === this.owner && participant.sessionId === director.sessionId
        );
    }

    connectedToDirector(participants = this.participants()): boolean {
        return !!participants && this.dependencies.connected() && !!this.localParticipant(participants) &&
            !!this.currentDirector(participants);
    }

    observe(epoch: number | undefined, graceMs: number): 'closed' | 'lost' | 'waiting' | 'changed' | 'connected' {
        const room = this.dependencies.room.snapshot();
        // A private table that closes takes the player's session with it.
        if (!this.dependencies.session() || room && room.group.status !== 'active') {
            return 'closed';
        }
        const participants = this.participants();
        // D1206: the host-loss grace period only counts continuous, calibrated observations.
        if (!participants || !this.dependencies.connected()) {
            this.directorMissingAt = undefined;
            return 'waiting';
        }
        const director = this.currentDirector(participants);
        if (!director) {
            return this.waitForDirector(epoch, graceMs, participants);
        }
        this.directorMissingAt = undefined;
        if (!this.localParticipant(participants)) {
            return 'waiting';
        }
        if (epoch !== undefined && this.dependencies.director().appointment?.epoch !== epoch) {
            return 'lost';
        }
        const changed = !!this.lastDirector && !sameParticipant(this.lastDirector, director);
        this.lastDirector = director;
        return changed ? 'changed' : 'connected';
    }

    private waitForDirector(
        epoch: number | undefined,
        graceMs: number,
        participants: readonly TableParticipant[]
    ): 'waiting' | 'lost' {
        const ownerAbsent = !participants.some((participant) => participant.principalId === this.owner);
        const previouslyHosted = epoch !== undefined || !!this.dependencies.director().appointment;
        if (!previouslyHosted && !ownerAbsent) {
            this.directorMissingAt = undefined;
            return 'waiting';
        }
        const now = this.dependencies.nowMonotonicMs();
        this.directorMissingAt ??= now;
        return now - this.directorMissingAt > graceMs ? 'lost' : 'waiting';
    }

    seatsReady(snapshot: TableSnapshot<TurnState> | undefined): boolean {
        if (!snapshot) {
            return false;
        }
        const seat = seatOf(snapshot, this.principal);
        const participants = this.participants();
        return !!participants && seat !== undefined &&
            sameParticipant(snapshot.seats[seat], this.localParticipant(participants)) &&
            snapshot.seats.every((seated) => participants.some((participant) => sameParticipant(participant, seated)));
    }

    authenticatedSender(
        envelope: Pick<
            RallarGameEnvelope<never>,
            'protocol' | 'roomRef' | 'directorEpoch' | 'senderId' | 'senderGenerationId'
        >
    ): TablePresence.AuthenticatedSender | undefined {
        const participants = this.participants();
        if (
            !participants || !this.connectedToDirector(participants) ||
            envelope.protocol !== this.dependencies.protocol ||
            !isSameGroupRef(envelope.roomRef, this.dependencies.room.roomRef) ||
            envelope.directorEpoch !== this.dependencies.director().appointment?.epoch
        ) {
            return undefined;
        }
        const sender = participants.find((participant) =>
            participant.sessionId === envelope.senderId && participant.generationId === envelope.senderGenerationId
        );
        return sender && { sender, participants };
    }
}
