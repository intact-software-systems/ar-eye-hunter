import { toApiFailureMessage } from '@shared-web/browser/api/to-api-failure-message.ts';
import type { RoomDirectorOperations } from '@shared-web/browser/director/room-director-operations.ts';
import type { RallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import { resolveRoomDirectorSuccessionCommand } from '@shared/api/room-directors/resolve-room-director-succession-command.ts';
import type { RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import { Either } from '@shared/resilience/Either.ts';
import type { RemoteClockDeadlineComparison } from '@shared/resilience/remote-clock.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import { toError } from '@shared/resilience/to-error.ts';

export namespace RoomDirectorSuccessionRuntime {
    export interface Seat {
        readonly principalId: string;
        readonly sessionId: string;
    }

    export interface Session {
        readonly roomRef: GroupRef;
        snapshot(): GroupSnapshot | undefined;
    }

    export interface Dependencies {
        readonly rooms: Pick<RoomDirectorOperations, 'readDirector' | 'watchDirector' | 'changeDirector'>;
        readonly session: Session;
        readonly seat: Seat;
        /** The app's windows, configured before the room's first succession appointment. */
        readonly policy: RoomDirectorSuccession.Policy;
        readonly compareDeadline: (deadlineEpochMs: number) => RemoteClockDeadlineComparison;
        /** Each newer appointment, once. */
        readonly appointed: (director: RallarGroupDirectorAppointment) => void;
    }

    /** A command the room did not take, with the room as it was read back after it. */
    export interface Refusal {
        readonly reason: string;
        readonly view: RoomDirectorOperations.View;
    }
}

/**
 * The windows of a room whose players host it: a lost director's seat waits five seconds for it to reconnect, then any
 * player in the room claims it. The room names no deputy.
 */
export const PLAYER_HOSTED_ROOM_DIRECTOR_POLICY: RoomDirectorSuccession.Policy = {
    reconnectWindowMs: 5_000,
    deputyWindowMs: 2_000,
    deputyPrincipalId: null
};

/** Follows the room's director appointment and sends the succession command this seat may send. */
export class RoomDirectorSuccessionRuntime {
    private readonly dependencies: RoomDirectorSuccessionRuntime.Dependencies;
    private readonly reading = new SingleFlight<
        'director',
        Either<RoomDirectorSuccessionRuntime.Refusal, RoomDirectorOperations.View>
    >();
    private view: RoomDirectorOperations.View | undefined = undefined;

    constructor(dependencies: RoomDirectorSuccessionRuntime.Dependencies) {
        this.dependencies = dependencies;
    }

    watch(signal: AbortSignal): () => void {
        const { rooms, session } = this.dependencies;
        return rooms.watchDirector(session.roomRef, (observation) => {
            if (observation.status === 'current' && observation.value !== null) {
                this.observe(observation.value);
            }
        }, { signal });
    }

    /**
     * Reads the appointment and claims what this seat may claim; a call while one runs joins it. Answers the room after
     * it, or the refusal of a claim the room did not take.
     */
    refresh(signal: AbortSignal): Promise<Either<RoomDirectorSuccessionRuntime.Refusal, RoomDirectorOperations.View>> {
        return this.reading.run('director', () => this.readAndClaim(signal));
    }

    /**
     * An owner's, an admin's or the present director's appointment of `target`, epoch-checked against the appointment it
     * read; a room appointed without a succession policy is configured first, which only an owner or admin may. Answers the room after it, or the refusal.
     * `signal` stops it until the appointment is asked for; from then on `answerSignal` stops the wait for the answer, and
     * the room may take the appointment all the same.
     */
    async appoint(
        target: RoomDirectorSuccessionRuntime.Seat,
        signal: AbortSignal,
        answerSignal: AbortSignal = signal
    ): Promise<Either<RoomDirectorSuccessionRuntime.Refusal, RoomDirectorOperations.View>> {
        const { rooms, session, policy } = this.dependencies;
        let view = await rooms.readDirector(session.roomRef, { signal });
        this.observe(view);
        if (view.succession === null) {
            const configured = await this.sendCommand({
                operation: 'configure',
                expectedDirectorEpoch: view.appointment?.epoch ?? 0,
                expectedRevision: 0,
                ...policy
            }, signal);
            if (configured.right === undefined) {
                return configured;
            }
            view = configured.right;
        }
        signal.throwIfAborted();
        return await this.sendCommand({
            operation: 'appoint',
            expectedDirectorEpoch: view.appointment?.epoch ?? 0,
            targetPrincipalId: target.principalId,
            targetSessionId: target.sessionId
        }, answerSignal);
    }

    private observe(view: RoomDirectorOperations.View): void {
        if (this.view !== undefined && view.revision < this.view.revision) {
            return;
        }
        const previous = this.view?.appointment;
        this.view = view;
        if (view.appointment !== null && view.appointment.epoch !== previous?.epoch) {
            this.dependencies.appointed(view.appointment);
        }
    }

    /** A configure is followed by the appointment it prepares; any other command ends the claim. */
    private async readAndClaim(
        signal: AbortSignal
    ): Promise<Either<RoomDirectorSuccessionRuntime.Refusal, RoomDirectorOperations.View>> {
        const { rooms, session } = this.dependencies;
        const view = await rooms.readDirector(session.roomRef, { signal });
        this.observe(view);
        let outcome = Either.ofRight<RoomDirectorSuccessionRuntime.Refusal, RoomDirectorOperations.View>(view);
        let command = this.resolveCommand(view);
        while (command !== undefined && outcome.right !== undefined) {
            outcome = await this.sendCommand(command, signal);
            command = command.operation === 'configure' && outcome.right !== undefined
                ? this.resolveCommand(outcome.right)
                : undefined;
        }
        return outcome;
    }

    /**
     * The room after the command; a refused command is read back. Only a lost configure race or a claim someone else
     * won counts as settled, so any other refusal is answered as one. A read-back that fails, an abort among them,
     * propagates: it is no answer from the room.
     */
    private async sendCommand(
        command: RoomDirectorSuccession.Command,
        signal: AbortSignal
    ): Promise<Either<RoomDirectorSuccessionRuntime.Refusal, RoomDirectorOperations.View>> {
        const { rooms, session } = this.dependencies;
        try {
            const changed = await rooms.changeDirector(session.roomRef, command, crypto.randomUUID(), { signal });
            this.observe(changed);
            return Either.ofRight(changed);
        }
        catch (error) {
            const view = await rooms.readDirector(session.roomRef, { signal });
            this.observe(view);
            const raced = command.operation === 'configure' && view.succession !== null;
            if (!raced && (view.appointment?.epoch ?? 0) <= command.expectedDirectorEpoch) {
                return Either.ofLeft({ reason: toApiFailureMessage(toError(error)), view });
            }
            return Either.ofRight(view);
        }
    }

    private resolveCommand(view: RoomDirectorOperations.View): RoomDirectorSuccession.Command | undefined {
        const { seat, session, policy, compareDeadline } = this.dependencies;
        const role = session.snapshot()?.members.find((member) => member.principalId === seat.principalId)?.role;
        if (role === undefined) {
            return undefined;
        }
        return resolveRoomDirectorSuccessionCommand({
            appointment: view.appointment,
            succession: view.succession,
            seat: { ...seat, role },
            initialPolicy: policy,
            compareDeadline
        });
    }
}
