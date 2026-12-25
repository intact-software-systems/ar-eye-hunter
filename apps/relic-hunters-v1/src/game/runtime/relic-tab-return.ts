import { isTemporaryApiFailure } from '@shared-web/browser/api/read-api-view.ts';
import type {
    RejoinAfterSuspension,
    RejoinAfterSuspensionInput
} from '@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts';
import type { RallarWsLifecycleEvent } from '@shared-web/browser/rallar-realtime-facade.ts';
import type { RallarSubscriptionScope, RallarUnsubscribe } from '@shared-web/browser/rallar.ts';
import { isRoomEntryRefused } from '@shared-web/browser/rooms/entry/is-room-entry-refused.ts';
import type { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { CONNECTION_REPLACED_CLOSE } from '@shared/websocket/is-connection-replaced-close.ts';

import type { RelicHuntersRuntime } from '../relic-hunters-runtime.ts';
import { isRelicDisconnected } from './is-relic-disconnected.ts';

export const UNFINISHED_EXPEDITION = 'Use Leave expedition before entering or watching another expedition.';
const INTERRUPTED_ROOM_CHANGE = 'Changing rooms was interrupted. Choose the room again if you are not in it.';

/** The platform ended the page's connection: it returns by itself, another tab took over, or it could not return. */
export type RelicDisconnectedPhase = 'rejoining' | 'replaced' | 'rejoin-failed';

export namespace RelicTabReturn {
    export interface Dependencies {
        readonly roomEntry: RallarRoomEntry;
        readonly roomScope: StateScope;
        restoreSession(): AuthSession | undefined;
        isSocketOpen(): boolean;
        onSocketLifecycle(listener: (event: RallarWsLifecycleEvent) => void): RallarUnsubscribe;
        startRejoining(input: Omit<RejoinAfterSuspensionInput, 'ws'>): RejoinAfterSuspension;
    }

    export interface Disconnection {
        readonly phase: RelicDisconnectedPhase;
        readonly error: string | undefined;
        /** The player was leaving the room, so its expedition goes off the screen. */
        readonly leftRoom: boolean;
    }

    export interface Leave {
        readonly roomId: string;
        readonly clientId: string;
    }

    /** The page's connection, which its runtime owns. */
    export interface Page {
        connection(): RelicHuntersRuntime.Connection;
        leavingRoomId(): string | undefined;
        /** Also ends everything that still runs on the connection. */
        showDisconnected(disconnection: Disconnection): void;
        open(session: AuthSession): RelicHuntersRuntime.Attempt;
        isCurrent(attempt: RelicHuntersRuntime.Attempt): boolean;
        /** Answers nothing once the page is signed out or the attempt was overtaken. */
        startSession(attempt: RelicHuntersRuntime.Attempt): Promise<RelicHuntersRuntime.SessionStart | undefined>;
        showConnection(
            attempt: RelicHuntersRuntime.Attempt,
            started: RelicHuntersRuntime.SessionStart,
            error: string | undefined
        ): Promise<void>;
        /** Withdraws from the room's expedition and leaves the room on the server. */
        leaveRoom(attempt: RelicHuntersRuntime.Attempt, roomId: string): Promise<void>;
        /** An unfinished expedition keeps its player from the room the entry names. */
        blocksEntry(entry: RallarRoomEntry.State): boolean;
    }
}

/** Brings a page whose connection the platform ended back to the room its player is in. */
export class RelicTabReturn {
    private readonly deps: RelicTabReturn.Dependencies;
    private readonly page: RelicTabReturn.Page;
    private rejoining: RejoinAfterSuspension | undefined;
    /** What the player asked for and did not get because of the disconnection; shown once the page is back. */
    private refusal: string | undefined;
    /** The room its player left while no server could be told. */
    private untoldLeave: RelicTabReturn.Leave | undefined;

    public constructor(deps: RelicTabReturn.Dependencies, page: RelicTabReturn.Page) {
        this.deps = deps;
        this.page = page;
    }

    public start(lifecycle: RallarSubscriptionScope): void {
        const rejoining = this.deps.startRejoining({
            suspended: () => {
                const { session, connectionState } = this.page.connection();
                if (session && connectionState !== 'authenticating') {
                    this.disconnected('rejoining', undefined);
                }
            },
            rejoin: (signal) => this.rejoin(signal),
            failed: (error) => {
                if (this.isRejoining()) {
                    this.disconnected('rejoin-failed', error.message);
                }
            }
        });
        this.rejoining = rejoining;
        lifecycle.add(() => rejoining.stop());
        lifecycle.add(this.deps.onSocketLifecycle((event) => {
            if (event.kind === 'disconnected' && event.reason === CONNECTION_REPLACED_CLOSE.reason) {
                this.disconnected('replaced', undefined);
                // The other tab shows the room, and its player decides there.
                this.untoldLeave = undefined;
            }
        }));
    }

    public resume(): void {
        this.rejoining?.resume();
    }

    /** Leaves the room on this page at once, and on the server once connected; does nothing on an open connection. */
    public leaveRoomUntold(): void {
        const { roomId, session, connectionState } = this.page.connection();
        if (
            !roomId || !session ||
            (isRelicDisconnected(connectionState) ? !this.isRejoining() : this.deps.isSocketOpen())
        ) {
            return;
        }
        if (!this.isRejoining()) {
            // The platform reconnects its socket for minutes before it says so, and would return its player to the room.
            this.resume();
        }
        this.untoldLeave = { roomId, clientId: session.clientId };
        this.page.showDisconnected({ phase: 'rejoining', error: undefined, leftRoom: true });
        this.deps.roomEntry.cancel();
    }

    /** A leave that was running when the connection was lost got no answer, so the next connection tells it again. */
    public leaveUnanswered(leave: RelicTabReturn.Leave): void {
        if (this.isRejoining()) {
            this.resume();
            this.untoldLeave = leave;
        }
        else if (this.page.connection().roomId === leave.roomId) {
            this.leaveRoomUntold();
        }
    }

    private isRejoining(): boolean {
        return this.page.connection().connectionState === 'rejoining';
    }

    /**
     * Keeps the expedition on screen. Room entry stops before the platform reports the room as left, so its next start
     * enters the room this tab saved, as a page load does.
     */
    private disconnected(phase: RelicDisconnectedPhase, error: string | undefined): void {
        const { roomId, connectionState } = this.page.connection();
        const leavingRoomId = this.page.leavingRoomId();
        const leftRoom = leavingRoomId !== undefined && (!roomId || roomId === leavingRoomId);
        if (!isRelicDisconnected(connectionState)) {
            this.refusal = connectionState === 'joining-room' ? INTERRUPTED_ROOM_CHANGE : undefined;
        }
        this.page.showDisconnected({ phase, error, leftRoom });
        this.deps.roomEntry.stop();
        if (leavingRoomId !== undefined) {
            this.forgetLeftRoom(leavingRoomId);
        }
        if (!leftRoom && !this.savesRoomToEnter()) {
            this.saveRoomToEnter(roomId);
        }
    }

    /** An invitation opened during the leave outlives it. */
    private forgetLeftRoom(roomId: string): void {
        const { status, destination } = this.deps.roomEntry.getState();
        if (status !== 'pending' && destination?.roomRef.groupId === roomId) {
            this.deps.roomEntry.cancel();
        }
    }

    /** An entry that failed, and a session preview, name a room its player is not in. */
    private savesRoomToEnter(): boolean {
        const { status, failure } = this.deps.roomEntry.getState();
        return status === 'pending' || status === 'entered' || failure?.kind === 'partial';
    }

    private saveRoomToEnter(roomId: string | undefined): void {
        const session = this.deps.restoreSession();
        if (roomId && session) {
            this.deps.roomEntry.returnTo({ ...this.deps.roomScope, groupId: roomId }, session.clientId);
        }
    }

    /** Connects without a room when it is closed to its player, whom room entry tells; rejects when it did not connect. */
    private async rejoin(signal: AbortSignal): Promise<void> {
        const session = this.deps.restoreSession();
        // It is back, or its player signed out or in meanwhile.
        if (!this.isRejoining() || !session) {
            return;
        }
        // The platform follows the same user's newer session without telling.
        const attempt = this.page.open(session);
        signal.addEventListener('abort', () => {
            if (this.page.isCurrent(attempt) && this.isRejoining()) {
                this.disconnected('rejoining', undefined);
            }
        }, { once: true });
        this.deps.roomEntry.start();
        const started = await this.page.startSession(attempt);
        if (started) {
            const told = await this.tellUntoldLeave(attempt);
            // The rooms it started with still name the one left since.
            await this.returnToRoom(attempt, told ? { ...started, roomState: undefined } : started);
        }
        if (this.page.connection().session && !this.page.isCurrent(attempt)) {
            throw new Error('The connection ended before the expedition was entered.');
        }
    }

    /** Its player is back in the room, and told why, when the server refused; rejects when it gave no answer. */
    private async tellUntoldLeave(attempt: RelicHuntersRuntime.Attempt): Promise<boolean> {
        const leave = this.untoldLeave;
        if (!leave) {
            return false;
        }
        if (leave.clientId === attempt.session.clientId) {
            try {
                await this.page.leaveRoom(attempt, leave.roomId);
            }
            catch (error) {
                const failure = toError(error);
                if (isTemporaryApiFailure(failure)) {
                    throw failure;
                }
                this.refusal = failure.message;
            }
        }
        if (this.page.isCurrent(attempt)) {
            this.untoldLeave = undefined;
        }
        return true;
    }

    /** Shows the connection only once inside, or the empty state before it would take the expedition off the screen. */
    private async returnToRoom(
        attempt: RelicHuntersRuntime.Attempt,
        started: RelicHuntersRuntime.SessionStart
    ): Promise<void> {
        let entry: RallarRoomEntry.State;
        // Another room chosen meanwhile overtakes the entry, which then answers `pending`.
        do {
            this.keepOwnRoom(this.deps.roomEntry.getState());
            entry = await this.deps.roomEntry.resume();
            if (!this.page.isCurrent(attempt)) {
                return;
            }
        }
        while (entry.status === 'pending');
        if (entry.failure && !isRoomEntryRefused(entry.failure)) {
            throw new Error(entry.failure.message, { cause: entry.failure.cause });
        }
        // Room entry itself tells why the room refused its player.
        await this.page.showConnection(attempt, started, entry.failure ? undefined : this.refusal);
    }

    private keepOwnRoom(chosen: RallarRoomEntry.State): void {
        const blocked = this.page.blocksEntry(chosen);
        if (blocked) {
            this.refusal = UNFINISHED_EXPEDITION;
        }
        if (blocked || chosen.destination?.intent === 'preview-session') {
            this.saveRoomToEnter(this.page.connection().roomId);
        }
    }
}
