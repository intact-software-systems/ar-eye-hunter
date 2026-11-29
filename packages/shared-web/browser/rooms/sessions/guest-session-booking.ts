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
        const key = this.key + '.' + action + '.' + revision;
        const opposite = this.key + '.' + (action === 'reserve' ? 'withdraw' : 'reserve') + '.' + revision;
        const competing = await browserCredentialStore.read(opposite);
        const issueKey = this.key + '.issue-transfer.' + revision;
        const pendingIssue = action === 'withdraw' ? await browserCredentialStore.read(issueKey) : null;
        const requestId = await browserCredentialStore.readOrCreate(key, crypto.randomUUID());
        const result = await this.submit(key, requestId, action, revision, signal);
        assertGuestBookingAccepted(result);
        if (competing) await browserCredentialStore.removeIfEqual(opposite, competing);
        if (pendingIssue) await browserCredentialStore.removeIfEqual(issueKey, pendingIssue);
        await browserCredentialStore.removeIfEqual(key, requestId);
    }

    async issueTransfer(revision: number, signal?: AbortSignal): Promise<string> {
        const key = this.key + '.issue-transfer.' + revision;
        const cancelKey = this.key + '.cancel-transfer.' + revision;
        const pendingCancel = await browserCredentialStore.read(cancelKey);
        // A single encrypted row keeps the request identity and plaintext code paired across tabs and retries.
        const attempt = await browserCredentialStore.readOrCreate(key, crypto.randomUUID() + '.' + createGuestTransferCode());
        const [requestId, transferCode] = attempt.split('.');
        if (!requestId || !isGuestTransferCode(transferCode)) throw new TypeError('Invalid stored transfer request.');
        await this.transfer(key, attempt, requestId, { action: 'issue-transfer', transferCode, expectedScheduleRevision: revision }, signal);
        if (pendingCancel) await browserCredentialStore.removeIfEqual(cancelKey, pendingCancel);
        return transferCode;
    }

    async cancelTransfer(revision: number, signal?: AbortSignal): Promise<void> {
        const key = this.key + '.cancel-transfer.' + revision;
        const issueKey = this.key + '.issue-transfer.' + revision;
        const pendingIssue = await browserCredentialStore.read(issueKey);
        const requestId = await browserCredentialStore.readOrCreate(key, crypto.randomUUID());
        await this.transfer(key, requestId, requestId, { action: 'cancel-transfer', expectedScheduleRevision: revision }, signal);
        if (pendingIssue) await browserCredentialStore.removeIfEqual(issueKey, pendingIssue);
    }

    async redeemTransfer(code: string, revision: number, signal?: AbortSignal): Promise<void> {
        const transferCode = code.trim().toUpperCase();
        if (!isGuestTransferCode(transferCode)) throw new TypeError('Enter a 12-character transfer code.');
        const bytes = new TextEncoder().encode(transferCode);
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join('');
        const key = this.key + '.redeem-transfer.' + revision + '.' + digest;
        const requestId = await browserCredentialStore.readOrCreate(key, crypto.randomUUID());
        await this.transfer(key, requestId, requestId, { action: 'redeem-transfer', transferCode, expectedScheduleRevision: revision }, signal);
    }

    private async transfer(key: string, attempt: string, requestId: string, fields: Record<string, string | number>, signal?: AbortSignal) {
        const result = await this.request(key, attempt, requestId, fields, signal);
        assertGuestBookingAccepted(result);
        await browserCredentialStore.removeIfEqual(key, attempt);
    }

    async claim(revision: number, signal?: AbortSignal): Promise<RoomGuestAccess> {
        const key = this.key + '.claim.' + revision;
        const requestId = await browserCredentialStore.readOrCreate(key, crypto.randomUUID());
        const result = await this.submit(key, requestId, 'claim', revision, signal);
        if (!isRoomGuestAccess(result)) throw new TypeError('Invalid guest lobby admission.');
        return result;
    }

    private async submit(key: string, requestId: string, action: 'reserve' | 'withdraw' | 'claim', revision: number, signal?: AbortSignal) {
        return await this.request(key, requestId, requestId, { action, expectedScheduleRevision: revision }, signal);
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
        return await sendApiHttpRequest({ baseUrl: this.baseUrl, path, method: 'POST', body: { ...fields, guestSecret }, options: { authSession: null, signal } });
    }
}

function assertGuestBookingAccepted(result: ApiJsonValue): void {
    if (!result || typeof result !== 'object' || !('accepted' in result) || result.accepted !== true) {
        throw new TypeError('Invalid guest reservation acknowledgement.');
    }
}
