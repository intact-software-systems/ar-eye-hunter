import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    isRoomGuestAccess,
    type RoomGuestAccess,
    type RoomGuestRedemption
} from '@shared/api/room-guests/invitation.ts';

import { toStateGroupHttpPath } from '../../api/state-http-path.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { GuestRoomRequests } from '../entry/guest-room-requests.ts';
import { redeemRoomGuestInvitation } from '../entry/redeem-guest-invitation.ts';
import { readGuestEventAccess, removeEventGuestAccess, saveEventGuestAccess } from './guest-event-access.ts';

export class GuestEventTransfer {
    private readonly guest: GuestRoomRequests;
    private readonly lobby: GroupRef;
    private readonly path: string;
    private readonly joinRequestKey: string;

    constructor(lobby: GroupRef) {
        this.guest = new GuestRoomRequests(lobby, 'room');
        this.lobby = lobby;
        this.path = toStateGroupHttpPath(lobby, lobby.groupId) + '/event/guest';
        this.joinRequestKey = this.guest.key + '.invite';
    }

    async transferred(signal?: AbortSignal): Promise<boolean> {
        const view = await this.guest.post(this.path + '/status', {}, signal);
        if (!isApiJsonObject(view) || typeof view.transferred !== 'boolean') {
            throw new TypeError('Invalid guest transfer status.');
        }
        return view.transferred;
    }

    issue(signal?: AbortSignal): Promise<string> {
        return this.change('issue-transfer', '', signal);
    }

    async cancel(signal?: AbortSignal): Promise<void> {
        await this.change('cancel-transfer', '', signal);
    }

    async redeem(code: string, signal?: AbortSignal): Promise<void> {
        await this.change('redeem-transfer', code, signal);
    }

    savedAccess(): Promise<RoomGuestAccess | null> {
        return readGuestEventAccess(this.guest.key);
    }

    /** The server never readmits a guest who left, so after this the browser joins as a new one. */
    async forget(): Promise<void> {
        await removeEventGuestAccess(this.guest.key);
        await browserCredentialStore.remove(this.joinRequestKey);
        await browserCredentialStore.remove(this.guest.key);
    }

    async join(
        invitationSecret: string,
        signal?: AbortSignal,
        expectedParticipation?: RoomGuestRedemption['expectedParticipation']
    ): Promise<RoomGuestAccess> {
        const saved = await this.savedAccess();
        if (saved) {
            return saved;
        }
        const guestSecret = await this.guest.proof();
        const requestId = await browserCredentialStore.readOrCreate(this.joinRequestKey, crypto.randomUUID());
        const access = await redeemRoomGuestInvitation(this.lobby, {
            invitationSecret,
            guestSecret,
            expectedParticipation
        }, {
            requestId,
            signal
        });
        await saveEventGuestAccess(this.guest.key, access);
        return access;
    }

    private async change(
        action: 'issue-transfer' | 'cancel-transfer' | 'redeem-transfer',
        code: string,
        signal?: AbortSignal
    ): Promise<string> {
        const { key, attempt, requestId, transferCode } = await this.guest.decide('.event-decision', action, code);
        const result = await this.guest.request(this.path, key, attempt, requestId, {
            action,
            ...(transferCode && { transferCode })
        }, signal);
        if (!isApiJsonObject(result) || !Number.isSafeInteger(result.revision)) {
            throw new TypeError('Invalid guest event acknowledgement.');
        }
        if (action === 'redeem-transfer') {
            if (!isRoomGuestAccess(result.access)) {
                throw new TypeError('Invalid transferred event admission.');
            }
            await saveEventGuestAccess(this.guest.key, result.access);
        }
        await browserCredentialStore.removeIfEqual(key, attempt);
        return transferCode;
    }
}
