import { isApiAnswer, isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import { toError } from '@shared/resilience/to-error.ts';

import type { RelicHuntersRuntime } from '../relic-hunters-runtime.ts';
import type { RelicExpeditionParticipation } from './relic-expedition-participation.ts';

export namespace UntoldRelicLeave {
    export interface Dependencies {
        readonly roomEntry: Pick<RallarRoomEntry, 'getState'>;
        withParticipationLock<T>(roomId: string, sessionId: string, run: () => Promise<T>): Promise<T>;
        leaveRoom(roomId: string): Promise<void>;
    }

    export interface Input {
        readonly deps: Dependencies;
        readonly participation: Pick<RelicExpeditionParticipation, 'withdraw'>;
        /** Whether the attempt still holds the page's connection. */
        readonly isCurrent: (attempt: RelicHuntersRuntime.Attempt) => boolean;
    }

    export interface Leave {
        readonly roomId: string;
        readonly clientId: string;
    }

    export interface Told {
        readonly told: boolean;
        /** Why the server refused; its player is then back in the room. */
        readonly refusal: string | undefined;
    }
}

/** A leave that stands on this page while the server has not taken it yet (D1205). */
export class UntoldRelicLeave {
    private readonly deps: UntoldRelicLeave.Dependencies;
    private readonly participation: UntoldRelicLeave.Input['participation'];
    private readonly isCurrent: UntoldRelicLeave.Input['isCurrent'];
    private leave: UntoldRelicLeave.Leave | undefined;

    public constructor({ deps, participation, isCurrent }: UntoldRelicLeave.Input) {
        this.deps = deps;
        this.participation = participation;
        this.isCurrent = isCurrent;
    }

    public roomId(): string | undefined {
        return this.leave?.roomId;
    }

    public keep(leave: UntoldRelicLeave.Leave): void {
        this.leave = leave;
    }

    public forget(): void {
        this.leave = undefined;
    }

    /** The next connection tells a leave again that no server answered, or could not serve just now: it then rejects. */
    public async tell(attempt: RelicHuntersRuntime.Attempt): Promise<UntoldRelicLeave.Told> {
        const leave = this.leave;
        if (!leave) {
            return { told: false, refusal: undefined };
        }
        const isWanted = leave.clientId === attempt.session.clientId && !this.choosesRoom(leave.roomId);
        const refusal = isWanted ? await this.leaveAfterReturn(attempt, leave.roomId) : undefined;
        if (this.isCurrent(attempt)) {
            this.leave = undefined;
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
            if (!this.isCurrent(attempt) || isTemporaryApiFailure(failure)) {
                throw failure;
            }
            return isApiAnswer(failure, [404]) ? undefined : failure.message;
        }
    }

    private async withdrawAndLeave(attempt: RelicHuntersRuntime.Attempt, roomId: string): Promise<void> {
        const { session } = attempt;
        // Its player can choose the room again while the requests run.
        const isWanted = () => this.isCurrent(attempt) && !this.choosesRoom(roomId);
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
}
