import { isApiJsonObject } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import {
    isRoomGuestAccess,
    type RoomGuestAccess,
    type RoomGuestRedemption
} from '@shared/api/room-guests/invitation.ts';

import { toStateGroupHttpPath } from '../../api/state-http-path.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { findStateGroup } from '../../state-read/state-snapshot-http-api.ts';
import { GuestRoomRequests } from '../entry/guest-room-requests.ts';
import { redeemRoomGuestInvitation } from '../entry/redeem-guest-invitation.ts';
import { readGuestEventAccess, saveEventGuestAccess } from './guest-event-access.ts';

export class GuestEventTransfer {
    private readonly guest: GuestRoomRequests;
    private readonly lobby: GroupRef;
    private readonly path: string;

    constructor(lobby: GroupRef) {
        this.guest = new GuestRoomRequests(lobby, 'room');
        this.lobby = lobby;
        this.path = toStateGroupHttpPath(lobby, lobby.groupId) + '/event/guest';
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

    async join(
        invitationSecret: string,
        signal?: AbortSignal,
        expectedParticipation?: RoomGuestRedemption['expectedParticipation']
    ): Promise<RoomGuestAccess> {
        const saved = await this.savedAccess();
        const access = saved ?? await this.redeemInvitation(invitationSecret, signal, expectedParticipation);
        if (expectedParticipation) {
            // Both a saved seat and a replayed admission can retain a different role.
            const { members } = await findStateGroup(this.lobby.groupId, this.lobby, {
                authSession: { ...access, guestRoom: this.lobby, username: access.clientId },
                signal
            });
            const member = members.find((candidate) => candidate.principalId === access.clientId);
            if (
                member?.status !== 'active' || (member.role === 'spectator') !== (expectedParticipation === 'spectator')
            ) {
                throw new Error('The requested role is unavailable.');
            }
        }
        return access;
    }

    private async redeemInvitation(
        invitationSecret: string,
        signal: AbortSignal | undefined,
        expectedParticipation: RoomGuestRedemption['expectedParticipation']
    ): Promise<RoomGuestAccess> {
        const guestSecret = await this.guest.proof();
        const requestId = await browserCredentialStore.readOrCreate(this.guest.key + '.invite', crypto.randomUUID());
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
