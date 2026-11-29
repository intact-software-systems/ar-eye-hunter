import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { isRoomGuestAccess, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { toStateGroupHttpPath } from '../../api/state-http-path.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { redeemRoomGuestInvitation } from '../entry/redeem-guest-invitation.ts';
import { GuestRoomRequests } from '../entry/guest-room-requests.ts';

export class GuestEventTransfer {
    private readonly guest: GuestRoomRequests;
    private readonly lobby: GroupRef;
    private readonly path: string;

    constructor(lobby: GroupRef) {
        this.guest = new GuestRoomRequests(lobby);
        this.lobby = lobby;
        this.path = toStateGroupHttpPath(lobby, lobby.groupId) + '/event/guest';
    }

    async transferred(signal?: AbortSignal): Promise<boolean> {
        const view = await this.guest.post(this.path + '/status', {}, signal);
        if (!isApiJsonObject(view) || typeof view.transferred !== 'boolean') throw new TypeError('Invalid guest transfer status.');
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

    async savedAccess(): Promise<RoomGuestAccess | null> {
        const saved = await browserCredentialStore.read(this.guest.key + '.event-access');
        if (!saved) return null;
        const access = JSON.parse(saved);
        if (!isRoomGuestAccess(access)) throw new TypeError('Invalid saved guest event admission.');
        return access;
    }

    async join(invitationSecret: string, signal?: AbortSignal): Promise<RoomGuestAccess> {
        const saved = await this.savedAccess();
        if (saved) return saved;
        const guestSecret = await this.guest.proof();
        const requestId = await browserCredentialStore.readOrCreate(this.guest.key + '.invite', crypto.randomUUID());
        const access = await redeemRoomGuestInvitation(this.lobby, { invitationSecret, guestSecret }, { requestId, signal });
        await this.saveAccess(access);
        return access;
    }

    private async saveAccess(access: RoomGuestAccess): Promise<void> {
        await browserCredentialStore.write(this.guest.key + '.event-access', JSON.stringify(access));
    }

    private async change(action: 'issue-transfer' | 'cancel-transfer' | 'redeem-transfer', code: string, signal?: AbortSignal): Promise<string> {
        const { key, attempt, requestId, transferCode } = await this.guest.decide('.event-decision', action, code);
        const result = await this.guest.request(this.path, key, attempt, requestId, { action, ...(transferCode && { transferCode }) }, signal);
        if (!isApiJsonObject(result) || !Number.isSafeInteger(result.revision)) throw new TypeError('Invalid guest event acknowledgement.');
        if (action === 'redeem-transfer') {
            if (!isRoomGuestAccess(result.access)) throw new TypeError('Invalid transferred event admission.');
            await this.saveAccess(result.access);
        }
        await browserCredentialStore.removeIfEqual(key, attempt);
        return transferCode;
    }
}
