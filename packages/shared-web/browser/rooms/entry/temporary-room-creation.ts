import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import { hashRoomInvitationSecret, isGuestInvitationVerifier, isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import {
    isRoomGuestPreview, isTemporaryRoomAdmission, type CreateTemporaryRoom, type CreateGuestEvent,
    type RoomGuestPreview, type TemporaryRoomAdmission
} from '@shared/api/room-guests/temporary-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { readApiBaseUrl } from '../../api-client-config.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { ApiHttpError } from '../../api/http-error.ts';
import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import { toStateGroupHttpPath, toStateScopeHttpPath } from '../../api/state-http-path.ts';
import { rememberGuestEventCreator } from '../events/guest-event-transfer.ts';
import { createRoomGuestSecret } from './redeem-guest-invitation.ts';

export namespace TemporaryRoomCreation {
    export interface Options {
        readonly displayName?: string;
        readonly capacity?: number;
    }
    export type EventOptions = Omit<CreateGuestEvent, 'guestSecret' | 'invitationVerifier'>;
    export interface Created extends TemporaryRoomAdmission {
        readonly invitationSecret: string;
    }
    export interface SavedAttempt extends Options, Partial<Pick<CreateGuestEvent, 'courtCapacities' | 'lifetimeMs'>> {
        readonly requestId: string;
        readonly guestSecret: string;
        readonly invitationSecret: string;
    }
}

/** Persists the private request before sending so a reload can recover a lost creation response. */
export class TemporaryRoomCreation {
    private savedAttempt?: { key: string; value: string };
    private readonly scopeKey: string;
    private readonly baseUrl = readApiBaseUrl();
    private readonly scope: StateScope;
    private readonly storage: Pick<typeof browserCredentialStore, 'readOrCreate' | 'removeIfEqual'>;

    constructor(scope: StateScope, storage: Pick<typeof browserCredentialStore, 'readOrCreate' | 'removeIfEqual'> = browserCredentialStore) {
        this.scope = scope;
        this.storage = storage;
        this.scopeKey = JSON.stringify([this.baseUrl, scope.applicationId, scope.workspaceId]);
    }

    start(options: TemporaryRoomCreation.Options, signal?: AbortSignal): Promise<TemporaryRoomCreation.Created> {
        return this.create('temporary-rooms', { displayName: options.displayName, capacity: options.capacity }, signal);
    }

    startEvent(options: TemporaryRoomCreation.EventOptions, signal?: AbortSignal): Promise<TemporaryRoomCreation.Created> {
        return this.create('guest-events', options, signal);
    }

    private async create(collection: 'temporary-rooms' | 'guest-events', options: TemporaryRoomCreation.Options, signal?: AbortSignal) {
        const key = (collection === 'guest-events' ? 'rallar.guest-event.create.' : 'rallar.temporary-room.create.') + this.scopeKey;
        const candidate = { ...options, requestId: crypto.randomUUID(), guestSecret: createRoomGuestSecret(), invitationSecret: createRoomGuestSecret() };
        if (!isSavedAttempt(candidate, collection)) throw new TypeError('Invalid temporary room creation options.');
        const raw = await this.storage.readOrCreate(key, JSON.stringify(candidate));
        const attempt: ApiJsonValue = JSON.parse(raw);
        if (!isSavedAttempt(attempt, collection)) throw new TypeError('Invalid saved temporary room request.');
        this.savedAttempt = { key, value: raw };
        try {
            return await this.admit(collection, attempt, signal);
        } catch (error) {
            if (error instanceof ApiHttpError && [400, 403, 404, 410].includes(error.status)) await this.storage.removeIfEqual(key, raw);
            throw error;
        }
    }

    private async admit(collection: 'temporary-rooms' | 'guest-events', attempt: TemporaryRoomCreation.SavedAttempt, signal?: AbortSignal): Promise<TemporaryRoomCreation.Created> {
        const { displayName, capacity, guestSecret, requestId, invitationSecret } = attempt;
        const path = toApiMutationRequestPath(toStateScopeHttpPath(this.scope) + '/' + collection, requestId);
        const admission = await sendApiHttpRequest<CreateTemporaryRoom | CreateGuestEvent, ApiJsonValue>({
            baseUrl: this.baseUrl, path, method: 'POST',
            body: { displayName, capacity, guestSecret, invitationVerifier: await hashRoomInvitationSecret(invitationSecret),
                ...(collection === 'guest-events' && { courtCapacities: attempt.courtCapacities, lifetimeMs: attempt.lifetimeMs }) },
            options: { authSession: null, signal }
        });
        if (!isTemporaryRoomAdmission(admission) || admission.room.applicationId !== this.scope.applicationId ||
            admission.room.workspaceId !== this.scope.workspaceId) {
            throw new TypeError('Invalid temporary room admission.');
        }
        if (collection === 'guest-events') {
            await rememberGuestEventCreator(admission.room, guestSecret, admission.access);
        }
        return { room: admission.room, access: admission.access, invitationSecret };
    }

    /** Call once the application has saved the returned seat and share link, or the player abandons the request. */
    async clear(): Promise<void> {
        const saved = this.savedAttempt;
        if (saved === undefined) return;
        await this.storage.removeIfEqual(saved.key, saved.value);
        if (this.savedAttempt === saved) this.savedAttempt = undefined;
    }
}

function isSavedAttempt(value: unknown, collection: 'temporary-rooms' | 'guest-events'): value is TemporaryRoomCreation.SavedAttempt {
    if (!isApiJsonObject(value)) return false;
    if (collection === 'guest-events' && (!Array.isArray(value.courtCapacities) || !value.courtCapacities.length ||
        !value.courtCapacities.every(capacity => typeof capacity === 'number' && Number.isSafeInteger(capacity) && capacity > 0) ||
        (value.lifetimeMs !== undefined && (typeof value.lifetimeMs !== 'number' || !Number.isSafeInteger(value.lifetimeMs) || value.lifetimeMs <= 0)))) return false;
    return typeof value.requestId === 'string' && value.requestId.length > 0 &&
        isGuestInvitationVerifier(value.guestSecret) && isGuestInvitationVerifier(value.invitationSecret) &&
        (value.displayName === undefined || isRoomGuestDisplayName(value.displayName)) &&
        (value.capacity === undefined || (typeof value.capacity === 'number' && Number.isSafeInteger(value.capacity) && value.capacity > 0));
}

/** Reads availability using the link secret without claiming a seat or authenticating a previous account. */
export async function previewRoomGuestInvitation(room: GroupRef, invitationSecret: string, signal?: AbortSignal): Promise<RoomGuestPreview> {
    const preview = await sendApiHttpRequest<{ invitationSecret: string }, ApiJsonValue>({
        baseUrl: readApiBaseUrl(), path: toStateGroupHttpPath(room, room.groupId) + '/guests/preview', method: 'POST',
        body: { invitationSecret }, options: { authSession: null, signal }
    });
    if (!isRoomGuestPreview(preview)) throw new TypeError('Invalid room invitation preview.');
    return preview;
}
