import { watchGuestBooking } from './watch-guest-booking.ts';
import { createGuestTransferCode, isGuestTransferCode } from '@shared/api/room-guests/guest-transfer-code.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { decodeGroupSessionPreview } from '@shared/api/group-sessions/decode-group-session-preview.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { isRoomGuestAccess, type RoomGuestAccess } from '@shared/api/room-guests/invitation.ts';
import { readApiBaseUrl } from '../../api-client-config.ts';
import { ApiHttpError } from '../../api/http-error.ts';
import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import { toStateGroupHttpPath } from '../../api/state-http-path.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { createRoomGuestSecret } from '../entry/redeem-guest-invitation.ts';

/** The link selects the room; the encrypted, browser-local proof identifies the visitor. */
export class GuestSessionBooking {
    private readonly baseUrl = readApiBaseUrl();
    private readonly path: string;
    private readonly key: string;

    private readonly room: GroupRef;

    constructor(room: GroupRef) {
        this.room = room;
        this.path = toStateGroupHttpPath(room, room.groupId) + '/session/guest';
        this.key = 'rallar.session.guest.' + JSON.stringify([this.baseUrl, room.applicationId, room.workspaceId, room.groupId]);
    }

    watch(invalidate: () => void): () => void {
        return watchGuestBooking(this.baseUrl + this.path + '/watch', () => this.proof(), invalidate);
    }

    private proof(): Promise<string> {
        return browserCredentialStore.readOrCreate(this.key, createRoomGuestSecret());
    }

    async preview(signal?: AbortSignal) {
        try {
            const view = decodeGroupSessionPreview(await this.post(this.path + '/preview', {}, signal));
            if (!isSameGroupRef(view.roomRef, this.room) || !view.schedule.guestBooking) throw new TypeError('Invalid guest booking preview.');
            return view;
        } catch (error) {
            if (error instanceof ApiHttpError && (error.status === 403 || error.status === 404)) return null;
            throw error;
        }
    }

    async change(action: 'reserve' | 'withdraw', revision: number, signal?: AbortSignal): Promise<void> {
        await this.decide(action, revision, signal);
    }

    issueTransfer(revision: number, signal?: AbortSignal): Promise<string> {
        return this.decide('issue-transfer', revision, signal);
    }

    async cancelTransfer(revision: number, signal?: AbortSignal): Promise<void> {
        await this.decide('cancel-transfer', revision, signal);
    }

    async redeemTransfer(code: string, revision: number, signal?: AbortSignal): Promise<void> {
        const normalized = code.trim().toUpperCase();
        if (!isGuestTransferCode(normalized)) throw new TypeError('Enter a 12-character transfer code.');
        await this.decide('redeem-transfer', revision, signal, normalized);
    }

    /** The encrypted pending decision survives a lost response. A different choice supersedes the previous retry. */
    private async decide(action: 'reserve' | 'withdraw' | 'issue-transfer' | 'cancel-transfer' | 'redeem-transfer',
        revision: number, signal?: AbortSignal, code = ''): Promise<string> {
        const key = this.key + '.decision.' + revision;
        const choice = action + '.' + code + '.';
        const candidate = choice + crypto.randomUUID() + '.' + (action === 'issue-transfer' ? createGuestTransferCode() : '');
        let attempt = await browserCredentialStore.readOrCreate(key, candidate);
        while (!attempt.startsWith(choice)) {
            await browserCredentialStore.removeIfEqual(key, attempt);
            attempt = await browserCredentialStore.readOrCreate(key, candidate);
        }
        const [requestId, issued] = attempt.slice(choice.length).split('.');
        const transferCode = issued || code;
        const fields = { action, expectedScheduleRevision: revision, ...(transferCode ? { transferCode } : {}) };
        assertGuestBookingAccepted(await this.request(key, attempt, requestId, fields, signal));
        await browserCredentialStore.removeIfEqual(key, attempt);
        return issued;
    }

    async claim(revision: number, signal?: AbortSignal): Promise<RoomGuestAccess> {
        const key = this.key + '.claim.' + revision;
        const requestId = await browserCredentialStore.readOrCreate(key, crypto.randomUUID());
        const result = await this.request(key, requestId, requestId, { action: 'claim', expectedScheduleRevision: revision }, signal);
        if (!isRoomGuestAccess(result)) throw new TypeError('Invalid guest lobby admission.');
        return result;
    }

    private async request(key: string, attempt: string, requestId: string, fields: Record<string, string | number>, signal?: AbortSignal) {
        try {
            return await this.post(toApiMutationRequestPath(this.path, requestId), fields, signal);
        } catch (error) {
            if (error instanceof ApiHttpError && [400, 403, 404, 409, 410].includes(error.status)) {
                await browserCredentialStore.removeIfEqual(key, attempt);
            }
            throw error;
        }
    }

    private async post(path: string, fields: Record<string, string | number>, signal?: AbortSignal): Promise<ApiJsonValue> {
        const guestSecret = await this.proof();
        return await sendApiHttpRequest({ baseUrl: this.baseUrl, path, method: 'POST', body: { ...fields, guestSecret }, options: { signal, authSession: null } });
    }
}

function assertGuestBookingAccepted(result: ApiJsonValue): void {
    if (typeof result !== 'object' || result === null || !('accepted' in result) || result.accepted !== true) {
        throw new TypeError('Invalid guest reservation acknowledgement.');
    }
}
