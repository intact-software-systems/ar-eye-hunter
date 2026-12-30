import { hasUnfinishedRelicParticipation, type RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import { isApiUnreachable, isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { RelicHuntersRuntime } from '../relic-hunters-runtime.ts';
import { LEAVE_IN_FLIGHT } from '../relic-runtime-diagnostics.ts';
import { isRelicDisconnected } from './is-relic-disconnected.ts';
import type { RelicExpeditionParticipation } from './relic-expedition-participation.ts';
import type { UntoldRelicLeave } from './untold-relic-leave.ts';

export namespace RelicDeparture {
    export interface Dependencies {
        readonly roomEntry: RallarRoomEntry;
        withParticipationLock<T>(roomId: string, sessionId: string, run: () => Promise<T>): Promise<T>;
        leaveRoom(roomId: string): Promise<void>;
        isSocketOpen(): boolean;
    }

    /** The page's connection, which its runtime owns. */
    export interface Page {
        connection(): RelicHuntersRuntime.Connection;
        connectedAttempt(): RelicHuntersRuntime.Attempt | undefined;
        isCurrent(attempt: RelicHuntersRuntime.Attempt): boolean;
        /** Whether it is current and still in the room it was in. */
        isInRoom(attempt: RelicHuntersRuntime.Attempt): boolean;
        /** Ends the connection and starts the way back. */
        startReturn(): void;
        /** Settles once the latest command has ended. */
        commandEnded(): Promise<void>;
        showLeft(): void;
        showCommand(commandInFlight: string | undefined): void;
        showFailure(error: Error): void;
        showReady(): void;
        acceptWithdrawal(snapshot: RelicPublicSnapshot, roomId: string): void;
        adoptRoom(): void;
        applyEntry(): void;
    }

    export interface Input {
        readonly deps: Dependencies;
        readonly participation: Pick<RelicExpeditionParticipation, 'withdraw'>;
        readonly untoldLeave: UntoldRelicLeave;
        readonly page: Page;
    }
}

/** Takes the player out of the expedition or the room, also while no server can be told (D1205). */
export class RelicDeparture {
    private readonly deps: RelicDeparture.Dependencies;
    private readonly participation: RelicDeparture.Input['participation'];
    private readonly page: RelicDeparture.Page;
    private readonly departures = new SingleFlight<string, void>();
    private leaving: string | undefined;
    private connectionEnd = Promise.withResolvers<void>();
    private readonly untoldLeave: UntoldRelicLeave;

    public constructor({ deps, participation, untoldLeave, page }: RelicDeparture.Input) {
        this.untoldLeave = untoldLeave;
        this.deps = deps;
        this.participation = participation;
        this.page = page;
    }

    /** The room that a leave still running on this connection takes its player out of. */
    public leavingRoomId(): string | undefined {
        return this.leaving;
    }

    public connectionEnded(): void {
        this.leaving = undefined;
        this.connectionEnd.resolve();
        this.connectionEnd = Promise.withResolvers();
    }

    public async leaveRoom(): Promise<void> {
        this.leaveRoomUntold();
        await this.depart(true);
    }

    /** Takes nobody out of a tournament match, which only the bracket's withdrawal ends. */
    public leaveExpedition(): Promise<void> {
        return this.depart(false);
    }

    /** Leaves the room on this page at once, and on the server once connected; does nothing on an open connection. */
    private leaveRoomUntold(): void {
        const { roomId, session, connectionState } = this.page.connection();
        const isRejoining = connectionState === 'rejoining';
        if (
            !roomId || !session ||
            (isRelicDisconnected(connectionState) ? !isRejoining : this.deps.isSocketOpen())
        ) {
            return;
        }
        if (!isRejoining) {
            // The platform reconnects its socket for minutes before it says so, and would return its player to the room.
            this.page.startReturn();
        }
        this.untoldLeave.keep({ roomId, clientId: session.clientId });
        this.page.showLeft();
        this.deps.roomEntry.cancel();
    }

    private depart(leaveRoom: boolean): Promise<void> {
        const attempt = this.page.connectedAttempt();
        if (!attempt?.roomId) {
            return Promise.resolve();
        }
        const inRoom = { ...attempt, roomId: attempt.roomId };
        return this.departures.run(
            `${attempt.generation}:${attempt.roomGeneration}`,
            () => this.finishDeparture(inRoom, leaveRoom)
        );
    }

    private async finishDeparture(attempt: AttemptInRoom, leaveRoom: boolean): Promise<void> {
        const isCommandInFlight = this.page.connection().diagnostics.commandInFlight !== undefined;
        this.leaving = leaveRoom ? attempt.roomId : undefined;
        this.page.showCommand(LEAVE_IN_FLIGHT);
        try {
            if (isCommandInFlight) {
                // What the player sent before leaving still counts. A connection that ended takes no answer any more.
                await Promise.race([this.page.commandEnded(), this.connectionEnd.promise]);
            }
            const finished = this.page.isInRoom(attempt) && await this.departWithLock(attempt, leaveRoom);
            if (leaveRoom && !finished) {
                this.keepInterruptedLeave(attempt, undefined);
            }
        }
        catch (error) {
            const failure = toError(error);
            if (leaveRoom) {
                this.keepInterruptedLeave(attempt, failure);
            }
            if (this.page.isInRoom(attempt)) {
                this.page.showFailure(failure);
            }
        }
        finally {
            if (
                this.page.isInRoom(attempt) &&
                this.page.connection().diagnostics.commandInFlight === LEAVE_IN_FLIGHT
            ) {
                this.page.showCommand(undefined);
            }
            if (this.page.isCurrent(attempt)) {
                this.leaving = this.leaving === attempt.roomId ? undefined : this.leaving;
                this.page.applyEntry();
            }
        }
    }

    /** Answers whether it went to its end; an attempt that was overtaken sends nothing more. */
    private async departWithLock(attempt: AttemptInRoom, leaveRoom: boolean): Promise<boolean> {
        return await this.deps.withParticipationLock(attempt.roomId, attempt.session.sessionId, async () => {
            if (!this.page.isInRoom(attempt)) {
                return false;
            }
            await this.withdraw(attempt);
            if (!this.page.isInRoom(attempt)) {
                return false;
            }
            if (leaveRoom) {
                await this.deps.leaveRoom(attempt.roomId);
                if (this.page.isCurrent(attempt)) {
                    this.page.adoptRoom();
                }
            }
            return true;
        });
    }

    /** Keeps a leave that the connection's end overtook, or that no server answered, for the next connection. */
    private keepInterruptedLeave({ roomId, session }: AttemptInRoom, failure: Error | undefined): void {
        const { connectionState, roomId: currentRoomId } = this.page.connection();
        // A socket can count as open for a while after the network was lost.
        const isLost = failure !== undefined && isTemporaryApiFailure(failure) &&
            (!this.deps.isSocketOpen() || isApiUnreachable(failure));
        if (connectionState === 'rejoining' || (isLost && currentRoomId === roomId)) {
            this.page.startReturn();
            this.untoldLeave.keep({ roomId, clientId: session.clientId });
        }
    }

    /**
     * Membership may be removed only after the game authority confirms withdrawal, not after WS admission. Leaving a
     * tournament match withdraws nobody (TN5).
     */
    private async withdraw(attempt: AttemptInRoom): Promise<void> {
        const shown = this.page.connection();
        if (shown.participation !== 'player') {
            return;
        }
        if (shown.snapshot?.tournament) {
            this.page.showReady();
            return;
        }
        if (!shown.snapshot) {
            throw new Error('Expedition state is not ready. Refresh before leaving.');
        }
        const withdrawn = await this.participation.withdraw(attempt, () => this.page.isInRoom(attempt));
        if (!this.page.isInRoom(attempt)) {
            return;
        }
        if (!withdrawn) {
            throw new Error('Expedition state is not ready. Refresh before leaving.');
        }
        this.page.acceptWithdrawal(withdrawn, attempt.roomId);
        const { snapshot, playerId } = this.page.connection();
        if (
            snapshot?.createdAtEpochMs !== withdrawn.createdAtEpochMs ||
            hasUnfinishedRelicParticipation(snapshot, playerId)
        ) {
            throw new Error('Expedition changed while leaving. Stay in the room and try again.');
        }
        this.page.showReady();
    }
}

interface AttemptInRoom extends RelicHuntersRuntime.Attempt {
    readonly roomId: string;
}
