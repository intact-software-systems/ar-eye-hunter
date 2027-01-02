import type { AuthenticatedResource } from '@shared-web/browser/api/authenticated-resource.ts';
import { hasApiErrorStatus } from '@shared-web/browser/api/http-error.ts';
import { toRequestFailureMessage, toSessionEndNotice } from '@shared-web/browser/auth/to-session-end-message.ts';
import { needsInvitationCode, toSignInFailure } from '@shared-web/browser/auth/to-sign-in-failure.ts';
import { RallarFriends } from '@shared-web/browser/friends/rallar-friends.ts';
import { RallarMatchmaking } from '@shared-web/browser/matchmaking/rallar-matchmaking.ts';
import type { RallarFacade, RallarRoomState, RallarStartResult } from '@shared-web/browser/rallar.ts';
import type { RoomConnection } from '@shared-web/browser/rooms/connection/room-connection.ts';
import { RallarRoomEntry } from '@shared-web/browser/rooms/entry/rallar-room-entry.ts';
import type { RallarAuthState } from '@shared-web/browser/session/rallar-auth-facade.ts';
import type { AuthSession, RegisterRequest } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { FriendsView } from '@shared/api/friends/friends-view.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { MatchmakingSnapshot } from '@shared/api/matchmaking/matchmaking-snapshot.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { SubscriptionScope } from '@shared/resilience/subscription-scope.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { connectOrReturn } from './connection/connect-or-return.ts';
import { trackAccountTownRecovery, type AccountTownRecovery } from './connection/track-account-town-recovery.ts';
import { issueTownInvitation } from './issue-town-invitation.ts';
import { finishTownSearch, leaveCurrentTown } from './leave-current-town.ts';

import { GRUMPY_TOWN_SCOPE, townGroupPresence } from './town-server.ts';

const START_OPTIONS = { connect: true, refreshRooms: true, refreshPeople: true } as const;

export namespace OnlineSession {
    export type MatchmakingAction = 'find' | 'confirm' | 'cancel' | 'retry';
    export interface State {
        readonly username: string | undefined;
        readonly ownsTown: boolean;
        readonly invitation: URL | null;
        readonly connected: boolean;
        readonly connection: RoomConnection.State;
        readonly busy: boolean;
        readonly error: string;
        /** The server refused a new account without an invitation code, or with one it does not take. */
        readonly asksInvitationCode: boolean;
        readonly rooms: RallarRoomState;
        readonly entry: RallarRoomEntry.State;
        readonly matchmaking: AuthenticatedResource.State<MatchmakingSnapshot>;
        readonly friends: AuthenticatedResource.State<FriendsView>;
    }
}

export class OnlineSession {
    readonly entry: RallarRoomEntry;
    readonly friends: RallarFriends;
    readonly matchmaking: RallarMatchmaking;
    private readonly browser: RallarFacade;
    private readonly apiBaseUrl: string;
    private readonly subscriptions = new SubscriptionScope();
    private readonly lifetime = new AbortController();
    private readonly changes = new SynchronousNotifications<void>((error) =>
        console.error('Lobby listener failed', error)
    );
    private rooms: RallarRoomState = { rooms: [], shownRoom: undefined, members: [] };
    private invitation: { groupId: string; owner: string; link: URL; } | undefined;
    private invitationTimeout: ReturnType<typeof setTimeout> | undefined;
    private error = '';
    private asksInvitationCode = false;
    private busy = false;
    private connected = false;
    private readonly recovery: AccountTownRecovery;
    private matchmakingAction: Promise<void> | null = null;

    constructor(browser: RallarFacade, apiBaseUrl: string) {
        this.browser = browser;
        this.apiBaseUrl = apiBaseUrl;
        this.recovery = trackAccountTownRecovery({
            browser,
            lifetime: this.lifetime.signal,
            changed: () => this.publish(),
            connect: (signal) => this.connect(signal),
            leaveRefused: (error) => {
                this.error = error.message;
                this.publish();
            }
        });
        this.entry = RallarRoomEntry.createBrowser({
            auth: browser.auth,
            session: () => browser.session(),
            rooms: this.recovery.entryRooms
        }, { scope: GRUMPY_TOWN_SCOPE });
        this.friends = RallarFriends.createBrowser(browser, this.entry, { scope: GRUMPY_TOWN_SCOPE });
        this.matchmaking = RallarMatchmaking.createBrowser(browser, this.entry, { scope: GRUMPY_TOWN_SCOPE });
    }

    onChange(listener: () => void): () => void {
        return this.changes.subscribeAndNotify(listener, undefined).unsubscribe;
    }

    getState(): OnlineSession.State {
        const rooms = this.recovery.toShownRooms(this.rooms);
        const room = rooms.currentRoom?.group;
        const principal = this.browser.session()?.clientId;
        const ownsTown = Boolean(room && principal && room.ownerPrincipalId === principal);
        return {
            ownsTown,
            invitation: ownsTown && this.invitation && this.invitation.owner === principal &&
                    this.invitation.groupId === room?.groupId
                ? this.invitation.link
                : null,
            username: this.browser.session()?.username,
            connected: this.connected,
            connection: this.recovery.getState(),
            busy: this.busy || (!this.connected && this.recovery.connection.isReturning()),
            error: this.error,
            asksInvitationCode: this.asksInvitationCode,
            rooms,
            entry: this.entry.getState(),
            matchmaking: this.matchmaking.getState(),
            friends: this.friends.getState()
        };
    }

    async start(): Promise<void> {
        this.entry.start();
        this.subscriptions.add(this.browser.rooms.onChange((state) => {
            this.rooms = state;
            this.publish();
        }, { emitCurrent: false }));
        let previous: AuthSession | undefined;
        this.subscriptions.add(this.browser.auth.onChange((state) => {
            if (state.session === undefined) {
                this.tellSessionEnd(previous, state);
            }
            previous = state.session;
            this.publish();
        }));
        this.subscriptions.add(this.entry.onChange(() => this.publish()));
        this.subscriptions.add(this.friends.onChange(() => this.publish()));
        this.subscriptions.add(this.matchmaking.onChange(() => this.publish()));
        await this.run(async () => {
            const setup = this.browser.setup({
                apiBaseUrl: this.apiBaseUrl,
                ...GRUMPY_TOWN_SCOPE,
                groupPresence: townGroupPresence,
                start: { ...START_OPTIONS, signal: this.lifetime.signal }
            });
            await this.openAccount(await connectOrReturn(this.browser, this.recovery.connection, setup));
        });
    }

    /** The town whose match the page shows; none once its player left it. */
    selectedTown(): GroupRef | undefined {
        return this.recovery.selectedTown();
    }

    reconnect(): void {
        this.recovery.connection.reconnect();
    }

    async authenticate(account: RegisterRequest, register: boolean): Promise<void> {
        // A refused password says nothing about a session the browser still stores.
        await this.runAs(undefined, async () => {
            const options = { signal: this.lifetime.signal };
            const signedIn = register
                ? this.browser.auth.registerAndLogin({ ...account, displayName: account.username }, options)
                : this.browser.auth.login({ username: account.username, password: account.password }, options);
            await signedIn.catch((error) => {
                const failure = toSignInFailure(toError(error));
                this.asksInvitationCode ||= needsInvitationCode(failure);
                throw failure;
            });
            if (this.lifetime.signal.aborted) {
                return;
            }
            const start = this.browser.start({ ...START_OPTIONS, signal: this.lifetime.signal });
            await this.openAccount(await connectOrReturn(this.browser, this.recovery.connection, start));
        });
    }

    /** The way back's connect; the first one of a page also reads the rooms and opens the account. */
    private async connect(signal: AbortSignal): Promise<void> {
        if (this.connected) {
            await this.browser.start({ connect: true, refreshRooms: false, refreshPeople: false, signal });
            return;
        }
        if (this.busy) {
            throw new Error('An earlier connect has not ended yet.');
        }
        const started = await this.browser.start({ ...START_OPTIONS, signal });
        signal.throwIfAborted();
        void this.run(() => this.openAccount(started));
    }

    async createTown(): Promise<void> {
        await this.run(async () => {
            this.recovery.forgetTown();
            this.entry.cancel();
            await this.recovery.tellLeave(this.lifetime.signal);
            await leaveCurrentTown(this.browser, this.lifetime.signal);
            await this.browser.rooms.createAndSwitch({
                ...GRUMPY_TOWN_SCOPE,
                displayName: 'Grumpy Town',
                joinMode: 'open',
                directoryListing: 'unlisted',
                maxMembers: 4,
                maxSessionsPerMember: 1,
                signal: this.lifetime.signal
            });
        });
    }

    async inviteGuests(): Promise<void> {
        await this.run(async () => {
            const room = this.rooms.currentRoomRef;
            const owner = this.browser.session()?.clientId;
            if (!room || !owner || !this.getState().ownsTown) {
                return;
            }
            clearTimeout(this.invitationTimeout);
            this.invitation = undefined;
            const issuedAt = performance.now();
            const { link } = await issueTownInvitation(this.browser, room, this.lifetime.signal);
            if (this.lifetime.signal.aborted) {
                return;
            }
            this.invitation = { groupId: room.groupId, owner, link };
            this.invitationTimeout = setTimeout(() => {
                this.invitation = undefined;
                this.publish();
            }, Math.max(0, 15 * 60_000 - (performance.now() - issuedAt)));
        });
    }

    async removeGuest(principalId: string): Promise<void> {
        await this.run(async () => {
            const { rooms, ownsTown } = this.getState();
            const room = rooms.currentRoomRef;
            const guest = rooms.currentRoom?.members.find((member) => member.principalId === principalId);
            if (!ownsTown || !room || guest?.status !== 'active' || !guest.guestLease) {
                return;
            }
            await this.browser.rooms.removeMember(room, principalId, { signal: this.lifetime.signal });
            clearTimeout(this.invitationTimeout);
            this.invitation = undefined;
        });
    }

    async joinTown(groupId: string): Promise<void> {
        await this.run(async () => {
            this.recovery.forgetTown();
            this.entry.enter({
                intent: 'join',
                roomRef: { ...GRUMPY_TOWN_SCOPE, groupId },
                joinCode: null,
                participation: 'player'
            });
            await this.resumeDestination();
        });
    }

    async enterMatchmaking(): Promise<void> {
        await this.run(async () => {
            this.recovery.forgetTown();
            await this.matchmaking.enter();
            await this.resumeDestination();
        });
    }

    async actMatchmaking(action: OnlineSession.MatchmakingAction): Promise<void> {
        if (this.busy || this.matchmakingAction || this.lifetime.signal.aborted) {
            return;
        }
        this.matchmakingAction = this.run(async () => {
            switch (action) {
                case 'find':
                    await this.matchmaking.find();
                    break;
                case 'confirm':
                    await this.matchmaking.confirm();
                    break;
                case 'cancel':
                    await this.matchmaking.cancel();
                    break;
                case 'retry':
                    await this.matchmaking.retry();
                    break;
            }
        });
        await this.matchmakingAction;
        this.matchmakingAction = null;
    }

    async enterInvitation(invitationId: string): Promise<void> {
        await this.run(async () => {
            this.recovery.forgetTown();
            await this.friends.openInvitation(invitationId);
            await this.resumeDestination();
        });
    }

    async leaveTown(): Promise<void> {
        await this.run(async () => {
            this.entry.cancel();
            await this.recovery.leaveTown();
            // The town the platform still names was taken back meanwhile.
            this.entry.cancel();
        });
    }

    async logout(): Promise<void> {
        await this.run(async () => {
            this.recovery.forgetTown();
            this.entry.cancel();
            try {
                await this.endAccountVisit();
            }
            catch (error) {
                // A session the server had ended already is what the player asked for.
                if (!(error instanceof Error && hasApiErrorStatus(error, 401))) {
                    throw error;
                }
            }
        });
    }

    async stop(): Promise<void> {
        if (this.lifetime.signal.aborted) {
            return;
        }
        clearTimeout(this.invitationTimeout);
        this.lifetime.abort();
        this.subscriptions.unsubscribe();
        this.entry.stop();
        try {
            await this.finishSearch();
        }
        finally {
            this.stopAccountViews();
            await this.browser.disconnect();
        }
    }

    private async run(operation: () => Promise<void>): Promise<void> {
        await this.runAs(this.browser.session(), operation);
    }

    /** A refused request has ended the session by the time it fails, so the failure is told to the one it began with. */
    private async runAs(session: AuthSession | undefined, operation: () => Promise<void>): Promise<void> {
        if (this.busy || this.lifetime.signal.aborted) {
            return;
        }
        this.busy = true;
        this.error = '';
        this.publish();
        try {
            await operation();
        }
        catch (error) {
            if (!this.lifetime.signal.aborted) {
                this.error = error instanceof Error
                    ? toRequestFailureMessage(error, session)
                    : 'Could not reach Rallar. Try again.';
            }
        }
        finally {
            this.busy = false;
            this.publish();
        }
    }

    private async openAccount(started: RallarStartResult): Promise<void> {
        if (this.lifetime.signal.aborted) {
            return;
        }
        this.connected = started.connected;
        this.rooms = started.roomState ?? this.rooms;
        if (!started.session) {
            return;
        }
        await Promise.all([this.friends.start(), this.matchmaking.start()]);
        await this.resumeDestination();
    }

    /** An earlier failure would stand before the reason the session ended. An operation that ended it tells that itself. */
    private tellSessionEnd(ended: AuthSession | undefined, state: RallarAuthState): void {
        this.error = this.busy ? '' : toSessionEndNotice(ended, state) ?? '';
        this.recovery.endSession();
    }

    private stopAccountViews(): void {
        this.friends.stop();
        this.matchmaking.stop();
    }

    private async resumeDestination(): Promise<void> {
        if (this.lifetime.signal.aborted) {
            return;
        }
        const destination = this.entry.getState().destination;
        const current = this.recovery.toShownRooms(this.browser.rooms.state()).currentRoomRef;
        if (destination && current && !isSameGroupRef(destination.roomRef, current)) {
            await leaveCurrentTown(this.browser, this.lifetime.signal);
            this.entry.enter(destination);
        }
        await this.entry.resume();
    }

    private async endAccountVisit(): Promise<void> {
        try {
            // Stopped before the first request that can end the session, they do not tell the player of an end asked for.
            await this.finishSearch().finally(() => this.stopAccountViews());
            await leaveCurrentTown(this.browser, this.lifetime.signal);
        }
        finally {
            // A refused logout ends the session here as well, and its views have stopped.
            await this.browser.auth.logout({ signal: this.lifetime.signal }).finally(() => {
                this.connected = false;
            });
        }
    }

    private async finishSearch(): Promise<void> {
        await this.matchmakingAction;
        await finishTownSearch(this.matchmaking, () => this.browser.session() !== undefined);
    }

    private publish(): void {
        if (!this.lifetime.signal.aborted) {
            this.changes.publishLatest(undefined);
        }
    }
}
