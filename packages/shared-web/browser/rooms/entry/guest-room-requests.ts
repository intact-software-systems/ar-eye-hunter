import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { createGuestTransferCode, isGuestTransferCode } from '@shared/api/room-guests/guest-transfer-code.ts';

import { readApiBaseUrl } from '../../api-client-config.ts';
import { ApiHttpError } from '../../api/http-error.ts';
import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { createRoomGuestSecret } from './redeem-guest-invitation.ts';

export function guestRoomProofKey(room: GroupRef, baseUrl = readApiBaseUrl()): string {
    return 'rallar.session.guest.' + JSON.stringify([baseUrl, room.applicationId, room.workspaceId, room.groupId]);
}

export namespace GuestRoomRequests {
    export interface Decision {
        readonly key: string;
        readonly attempt: string;
        readonly requestId: string;
        readonly transferCode: string;
    }
}

/** Event proof travels in its room bearer. Workspace booking proof stays separate, with room-specific retries. */
export class GuestRoomRequests {
    readonly baseUrl: string;
    readonly key: string;
    private readonly proofKey: string;

    /** `baseUrl` is only where the requests go. The stored keys always name the page's own API address. */
    constructor(room: GroupRef, identity: 'room' | 'booking', baseUrl = readApiBaseUrl()) {
        this.baseUrl = baseUrl;
        this.key = guestRoomProofKey(room);
        this.proofKey = identity === 'room'
            ? this.key
            : 'rallar.booking.guest.' + JSON.stringify([readApiBaseUrl(), room.applicationId, room.workspaceId]);
    }

    proof(): Promise<string> {
        return browserCredentialStore.readOrCreate(this.proofKey, createRoomGuestSecret());
    }

    async decide(slot: string, action: string, enteredCode = '', reviewed = ''): Promise<GuestRoomRequests.Decision> {
        const code = enteredCode.trim().toUpperCase();
        if (action === 'redeem-transfer' && !isGuestTransferCode(code)) {
            throw new TypeError('Enter a 12-character transfer code.');
        }

        const key = this.key + slot;
        const choice = action + '.' + code + '.' + (reviewed && reviewed + '.');
        const candidate = choice + crypto.randomUUID() + '.' +
            (action === 'issue-transfer' ? createGuestTransferCode() : '');
        while (true) {
            const attempt = await browserCredentialStore.readOrCreate(key, candidate);
            // Reviewed fields may contain dots. Only the request ID and issued code are delimiter-free.
            const [requestId, issued] = attempt.split('.').slice(-2);
            if (attempt === choice + requestId + '.' + issued) {
                return { key, attempt, requestId, transferCode: issued || code };
            }
            await browserCredentialStore.removeIfEqual(key, attempt);
        }
    }

    async request(path: string, key: string, attempt: string, requestId: string, fields: object, signal?: AbortSignal) {
        try {
            return await this.post(toApiMutationRequestPath(path, requestId), fields, signal);
        }
        catch (error) {
            if (error instanceof ApiHttpError && [400, 403, 404, 409, 410].includes(error.status)) {
                await browserCredentialStore.removeIfEqual(key, attempt);
            }
            throw error;
        }
    }

    async post(path: string, fields: object, signal?: AbortSignal): Promise<ApiJsonValue> {
        const guestSecret = await this.proof();
        return await sendApiHttpRequest({
            baseUrl: this.baseUrl,
            path,
            method: 'POST',
            body: { ...fields, guestSecret },
            options: { signal, authSession: null }
        });
    }
}
