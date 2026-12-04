import type { GroupSessionChange } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GuestTransferCommand } from '@shared/api/room-guests/guest-transfer-command.ts';
import { GuestRoomRequests } from '../entry/guest-room-requests.ts';
import { watchGuestBooking } from './watch-guest-booking.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { EventPushSubscription } from '@shared/api/room-events/room-event-alerts.ts';
import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeGroupSessionPreview } from '@shared/api/group-sessions/decode-group-session-preview.ts';
import { isRoomGuestAccess, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { ApiHttpError } from '../../api/http-error.ts';
import { toStateGroupHttpPath } from '../../api/state-http-path.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';

/** The link selects the room; the encrypted, browser-local proof identifies the visitor. */
export class GuestSessionBooking {
    private readonly guest: GuestRoomRequests;
    private readonly path: string;

    private readonly room: GroupRef;

    constructor(room: GroupRef) {
        this.room = room;
        this.path = toStateGroupHttpPath(room, room.groupId) + '/session/guest';
        this.guest = new GuestRoomRequests(room, 'booking');
    }

    watch(invalidate: () => void): () => void {
        return watchGuestBooking(this.guest.baseUrl + this.path + '/watch', () => this.guest.proof(), invalidate);
    }

    async preview(signal?: AbortSignal) {
        try {
            const view = decodeGroupSessionPreview(await this.guest.post(this.path + '/preview', {}, signal));
            if (!isSameGroupRef(view.roomRef, this.room) || !view.schedule.guestBooking) throw new TypeError('Invalid guest booking preview.');
            return view;
        } catch (error) {
            if (error instanceof ApiHttpError && (error.status === 403 || error.status === 404)) return null;
            throw error;
        }
    }

    async change(action: 'reserve' | 'withdraw' | 'wait' | 'reconfirm' | 'start-session', revision: number, signal?: AbortSignal): Promise<void> {
        await this.decide(action, revision, signal);
    }

    async acceptOffer(revision: number, offerRevision: number, signal?: AbortSignal): Promise<void> {
        await this.decide('accept-offer', revision, signal, { offerRevision });
    }

    async confirmStandby(revision: number, previousStandbyRoom?: GroupRef, signal?: AbortSignal): Promise<void> {
        await this.decide('confirm-standby', revision, signal, previousStandbyRoom ? { previousStandbyRoom } : {});
    }

    async acceptStandby(revision: number, offerRevision: number, previousSeatRoom?: GroupRef, signal?: AbortSignal): Promise<void> {
        await this.decide('accept-standby', revision, signal, { offerRevision, ...(previousSeatRoom && { previousSeatRoom }) });
    }

    async setAlerts(revision: number, subscription: EventPushSubscription | null, signal?: AbortSignal): Promise<void> {
        await this.decide(subscription ? 'enable-seat-alerts' : 'disable-seat-alerts', revision, signal, subscription ? { subscription } : {});
    }

    issueTransfer(revision: number, signal?: AbortSignal): Promise<string> {
        return this.decide('issue-transfer', revision, signal);
    }

    async cancelTransfer(revision: number, signal?: AbortSignal): Promise<void> {
        await this.decide('cancel-transfer', revision, signal);
    }

    async redeemTransfer(code: string, revision: number, signal?: AbortSignal): Promise<void> {
        await this.decide('redeem-transfer', revision, signal, {}, code);
    }

    /** The encrypted pending decision survives a lost response. A different choice supersedes the previous retry. */
    private async decide(action: GroupSessionChange['action'] | GuestTransferCommand['action'], revision: number, signal?: AbortSignal,
        decision: Pick<GroupSessionChange, 'offerRevision' | 'subscription' | 'previousSeatRoom' | 'previousStandbyRoom'> = {}, code = ''): Promise<string> {
        const reviewed = Object.keys(decision).length ? JSON.stringify(decision) : '';
        const { key, attempt, requestId, transferCode } = await this.guest.decide('.decision.' + revision, action, code, reviewed);
        const fields = { action, expectedScheduleRevision: revision, ...decision, ...(transferCode && { transferCode }) };
        const result = await this.guest.request(this.path, key, attempt, requestId, fields, signal);
        if (!isApiJsonObject(result) || result.accepted !== true) throw new TypeError('Invalid guest reservation acknowledgement.');
        await browserCredentialStore.removeIfEqual(key, attempt);
        return transferCode;
    }

    async claim(revision: number, signal?: AbortSignal): Promise<RoomGuestAccess> {
        const key = this.guest.key + '.claim.' + revision;
        const requestId = await browserCredentialStore.readOrCreate(key, crypto.randomUUID());
        const result = await this.guest.request(this.path, key, requestId, requestId, { action: 'claim', expectedScheduleRevision: revision }, signal);
        if (!isRoomGuestAccess(result)) throw new TypeError('Invalid guest lobby admission.');
        return result;
    }
}
