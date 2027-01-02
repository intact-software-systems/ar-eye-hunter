import type { RallarFacade } from '@shared-web/browser/rallar.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { isGuestSeatEnd } from '@shared-web/browser/session/is-guest-seat-end.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { SCREEN_NAME } from '../audience/resolve-guest-sender.ts';
import { STAGE_SCOPE } from '../show/show-topic.ts';
import { toStageLink, type StageLink } from '../show/stage-link.ts';
import { admitGuest, type JoinRefusal } from './admit-guest.ts';
import { ShowFollower } from './show-follower.ts';

/** How far the time that the page reads can be behind the server's. */
const CLOCK_TOLERANCE_MS = 60_000;

export namespace StageVisit {
    export type State =
        | { readonly phase: 'opening'; }
        | { readonly phase: 'asks-name'; readonly refusal: JoinRefusal | undefined; readonly isJoining: boolean; }
        | { readonly phase: 'following'; readonly follower: ShowFollower; readonly view: ShowFollower.State; }
        | { readonly phase: 'over'; }
        /** This browser could not go on, for example because it keeps nothing for the page. */
        | { readonly phase: 'failed'; };

    export interface Input {
        readonly rallar: RallarFacade;
        readonly page: 'join' | 'screen';
        readonly link: StageLink;
    }
}

/** One browser's visit to a show without an account: its seat, from the invitation to the end of the show. */
export class StageVisit {
    private readonly rallar: RallarFacade;
    private readonly page: 'join' | 'screen';
    readonly link: StageLink;
    private readonly roomRef: GroupRef;
    private readonly changes = new SynchronousNotifications<void>((error) => console.error('Stage view failed', error));
    private follower: ShowFollower | undefined;
    private state: StageVisit.State = { phase: 'opening' };

    constructor({ rallar, page, link }: StageVisit.Input) {
        this.rallar = rallar;
        this.page = page;
        this.link = link;
        this.roomRef = { ...STAGE_SCOPE, groupId: link.roomId };
    }

    readonly onChange = (listener: () => void): () => void => this.changes.subscribe(listener).unsubscribe;
    readonly getState = (): StageVisit.State => this.state;

    start(): Promise<void> {
        return this.attempt(() => this.open());
    }

    join(displayName: string): Promise<void> {
        return this.attempt(() => this.takeSeat(displayName));
    }

    isFollowing(roomId: string): boolean {
        return this.state.phase === 'following' && this.link.roomId === roomId;
    }

    /** A page that has its seat needs no invitation, and its address keeps none. */
    hideInvitation(): void {
        const { page, link: { roomId } } = this;
        history.replaceState(null, '', toStageLink(location.origin, { page, roomId, invitationSecret: undefined }));
    }

    private async attempt(step: () => Promise<void>): Promise<void> {
        try {
            await step();
        }
        catch (error) {
            console.error('The visit cannot go on:', toError(error).message);
            this.change({ phase: 'failed' });
        }
    }

    private async open(): Promise<void> {
        const access = await this.readSeat();
        if (access) {
            await this.follow(access);
        }
        else if (this.page === 'screen') {
            await this.takeSeat(SCREEN_NAME);
        }
        else {
            this.askName(this.link.invitationSecret === undefined ? 'invitation-ended' : undefined);
        }
    }

    /** The seat this browser keeps, unless it has lasted its time and the link can give a new one. */
    private async readSeat(): Promise<RoomGuestAccess | null> {
        const transfer = new GuestEventTransfer(this.roomRef);
        const access = await transfer.savedAccess();
        if (access && this.link.invitationSecret !== undefined && isSeatOver(access, Date.now())) {
            await transfer.forget();
            return null;
        }
        return access;
    }

    private async takeSeat(displayName: string): Promise<void> {
        const { invitationSecret } = this.link;
        if (invitationSecret === undefined) {
            this.askName('invitation-ended');
            return;
        }
        this.change({ phase: 'asks-name', refusal: undefined, isJoining: true });
        const admission = await admitGuest({ roomRef: this.roomRef, invitationSecret, displayName });
        if (admission.right) {
            await this.follow(admission.right);
        }
        else {
            this.askName(admission.left);
        }
    }

    private askName(refusal: JoinRefusal | undefined): void {
        this.change({ phase: 'asks-name', refusal, isJoining: false });
    }

    private async follow(access: RoomGuestAccess): Promise<void> {
        await this.rallar.auth.activateGuest({ room: this.roomRef, access, username: access.clientId });
        this.hideInvitation();
        let seated: AuthSession | undefined;
        this.rallar.auth.onChange((auth) => {
            if (isGuestSeatEnd(seated, auth)) {
                void this.attempt(() => this.endSeat(access));
            }
            seated = auth.session;
        });
        const follower = new ShowFollower({
            rallar: this.rallar,
            roomRef: this.roomRef,
            principalId: access.clientId,
            changed: () => {
                const view = follower.getState();
                if (view.show?.phase === 'ended') {
                    this.endVisit();
                }
                else {
                    this.change({ phase: 'following', follower, view });
                }
            }
        });
        this.follower = follower;
        follower.start();
    }

    /** The server ends every seat when the show closes its room, and otherwise only at the time the seat names. */
    private async endSeat(access: RoomGuestAccess): Promise<void> {
        const nowMs = this.follower?.readServerNowMs() ?? Date.now();
        if (!isSeatOver(access, nowMs)) {
            this.endVisit();
            return;
        }
        this.follower?.stop();
        await new GuestEventTransfer(this.roomRef).forget();
        this.askName('invitation-ended');
    }

    /** The seat stays saved, so that a reload tells the same. */
    private endVisit(): void {
        this.follower?.stop();
        this.change({ phase: 'over' });
        void this.rallar.disconnect();
    }

    private change(state: StageVisit.State): void {
        this.state = state;
        this.changes.publishLatest(undefined);
    }
}

function isSeatOver({ expiresAtEpochMs }: RoomGuestAccess, nowMs: number): boolean {
    return nowMs >= expiresAtEpochMs - CLOCK_TOLERANCE_MS;
}
