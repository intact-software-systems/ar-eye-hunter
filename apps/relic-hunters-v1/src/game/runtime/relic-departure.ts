import { hasUnfinishedRelicParticipation, type RelicPublicSnapshot } from '@relic-hunters/mod.ts';
import { isApiAnswer, isApiUnreachable, isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { SingleFlight } from '@shared/resilience/single-flight.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { RelicHuntersRuntime } from '../relic-hunters-runtime.ts';
import { LEAVE_IN_FLIGHT } from '../relic-runtime-diagnostics.ts';
import { isRelicDisconnected } from './is-relic-disconnected.ts';
import type { RelicExpeditionParticipation } from './relic-expedition-participation.ts';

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
        showLeft(): void;
        showCommand(commandInFlight: string | undefined): void;
        showFailure(error: Error): void;
        showWithdrawn(): void;
        acceptWithdrawal(snapshot: RelicPublicSnapshot, roomId: string): void;
        adoptRoom(): void;
        applyEntry(): void;
    }

    export interface Input {
        readonly deps: Dependencies;
        readonly participation: Pick<RelicExpeditionParticipation, 'withdraw'>;
        readonly page: Page;
    }

    /** A leave of a room that the server has not taken yet. */
    export interface UntoldLeave {
        readonly roomId: string;
        readonly clientId: string;
    }

    export interface Told {
        readonly told: boolean;
        /** Why the server refused; its player is then back in the room. */
        readonly refusal: string | undefined;
    }
}

/** Takes the player out of the expedition or the room, also while no server can be told (D1205). */
export class RelicDeparture {
    private readonly deps: RelicDeparture.Dependencies;
    private readonly participation: RelicDeparture.Input['participation'];
    private readonly page: RelicDeparture.Page;
    private readonly departures = new SingleFlight<string, void>();
    private leaving: string | undefined;
    private untoldLeave: RelicDeparture.UntoldLeave | undefined;

    public constructor({ deps, participation, page }: RelicDeparture.Input) {
        this.deps = deps;
        this.participation = participation;
        this.page = page;
    }

    /** The room that a leave still running on this connection takes its player out of. */
    public leavingRoomId(): string | undefined {
        return this.leaving;
    }

    public untoldRoomId(): string | undefined {
        return this.untoldLeave?.roomId;
    }

    public connectionEnded(): void {
        this.leaving = undefined;
    }

    public forgetUntoldLeave(): void {
        this.untoldLeave = undefined;
    }

    public async leaveRoom(): Promise<void> {
        this.leaveRoomUntold();
        await this.depart(true);
    }

    public leaveExpedition(): Promise<void> {
        return this.depart(false);
    }

    /** The next connection tells a leave again that no server answered, or could not serve just now: it then rejects. */
    public async tellUntoldLeave(attempt: RelicHuntersRuntime.Attempt): Promise<RelicDeparture.Told> {
        const leave = this.untoldLeave;
        if (!leave) {
            return { told: false, refusal: undefined };
        }
        const isWanted = leave.clientId === attempt.session.clientId && !this.choosesRoom(leave.roomId);
        const refusal = isWanted ? await this.leaveAfterReturn(attempt, leave.roomId) : undefined;
        if (this.page.isCurrent(attempt)) {
            this.untoldLeave = undefined;
        }
        return { told: true, refusal };
    }

    /** Its player chose the room again; one who opens a session of it only looks. */
    private choosesRoom(roomId: string): boolean {
        const { status, destination } = this.deps.roomEntry.getState();
        return ['pending', 'joining', 'failed'].includes(status) && destination?.intent === 'join' &&
            destination.roomRef.groupId === roomId;
    }

    /** Answers why the server refused; a room that no longer exists is left. */
    private async leaveAfterReturn(
        attempt: RelicHuntersRuntime.Attempt,
        roomId: string
    ): Promise<string | undefined> {
        try {
            await this.withdrawAndLeave(attempt, roomId);
            return undefined;
        }
        catch (error) {
            const failure = toError(error);
            if (!this.page.isCurrent(attempt) || isTemporaryApiFailure(failure)) {
                throw failure;
            }
            return isApiAnswer(failure, [404]) ? undefined : failure.message;
        }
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
        this.untoldLeave = { roomId, clientId: session.clientId };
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
        if (this.page.connection().diagnostics.commandInFlight) {
            this.page.showFailure(new Error('Wait for the current expedition command before leaving.'));
            return;
        }
        this.leaving = leaveRoom ? attempt.roomId : undefined;
        this.page.showCommand(LEAVE_IN_FLIGHT);
        try {
            const finished = await this.departWithLock(attempt, leaveRoom);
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
            this.untoldLeave = { roomId, clientId: session.clientId };
        }
    }

    private async withdrawAndLeave(attempt: RelicHuntersRuntime.Attempt, roomId: string): Promise<void> {
        const { session } = attempt;
        // Its player can choose the room again while the requests run.
        const isWanted = () => this.page.isCurrent(attempt) && !this.choosesRoom(roomId);
        await this.deps.withParticipationLock(roomId, session.sessionId, async () => {
            try {
                await this.participation.withdraw({ roomId, session }, isWanted);
            }
            catch (error) {
                // The server took an earlier request and shows the expedition only to members.
                if (!isApiAnswer(toError(error), [403])) {
                    throw error;
                }
            }
            if (isWanted()) {
                await this.deps.leaveRoom(roomId);
            }
        });
    }

    /** Membership may be removed only after the game authority confirms withdrawal, not after WS admission. */
    private async withdraw(attempt: AttemptInRoom): Promise<void> {
        if (this.page.connection().participation !== 'player') {
            return;
        }
        if (!this.page.connection().snapshot) {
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
        this.page.showWithdrawn();
    }
}

interface AttemptInRoom extends RelicHuntersRuntime.Attempt {
    readonly roomId: string;
}
