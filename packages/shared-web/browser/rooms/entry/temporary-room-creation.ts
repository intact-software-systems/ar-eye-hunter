import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { isSameGroupRef, isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { requirePositiveInteger } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import {
    hashRoomInvitationSecret,
    isGuestInvitationVerifier,
    isRoomGuestDisplayName
} from '@shared/api/room-guests/invitation.ts';
import {
    assertGuestCourtActivities,
    decodeGuestEventMatch,
    isRoomGuestPreview,
    isTemporaryRoomAdmission,
    type CreateGuestEvent,
    type CreateTemporaryRoom,
    type GuestEventMatch,
    type RoomGuestPreview,
    type TemporaryRoomAdmission
} from '@shared/api/room-guests/temporary-room.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { readApiBaseUrl } from '../../api-client-config.ts';
import { ApiHttpError } from '../../api/http-error.ts';
import { sendApiHttpRequest, type ApiRequestOptions } from '../../api/send-api-http-request.ts';
import { toStateGroupHttpPath, toStateScopeHttpPath } from '../../api/state-http-path.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { readGuestEventSession, rememberGuestEventCreator } from '../events/guest-event-access.ts';
import { guestRoomProofKey } from './guest-room-requests.ts';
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
    export interface SavedAttempt extends Partial<EventOptions> {
        readonly requestId: string;
        readonly guestSecret: string;
        readonly invitationSecret: string;
    }
}

/** Persists the private request before sending so a reload can recover a lost creation response. */
export class TemporaryRoomCreation {
    private savedAttempt?: { key: string; value: string; };
    private readonly scopeKey: string;
    private readonly baseUrl = readApiBaseUrl();
    private readonly scope: StateScope;
    private readonly storage: Pick<typeof browserCredentialStore, 'readOrCreate' | 'removeIfEqual'>;

    constructor(
        scope: StateScope,
        storage: Pick<typeof browserCredentialStore, 'readOrCreate' | 'removeIfEqual'> = browserCredentialStore
    ) {
        this.scope = scope;
        this.storage = storage;
        this.scopeKey = JSON.stringify([this.baseUrl, scope.applicationId, scope.workspaceId]);
    }

    start(options: TemporaryRoomCreation.Options, signal?: AbortSignal): Promise<TemporaryRoomCreation.Created> {
        return this.create('temporary-rooms', { displayName: options.displayName, capacity: options.capacity }, signal);
    }

    startEvent(
        options: TemporaryRoomCreation.EventOptions,
        signal?: AbortSignal
    ): Promise<TemporaryRoomCreation.Created> {
        return this.create('guest-events', options, signal);
    }

    private async create(
        collection: 'temporary-rooms' | 'guest-events',
        options: Partial<TemporaryRoomCreation.EventOptions>,
        signal?: AbortSignal
    ) {
        const key = (collection === 'guest-events' ? 'rallar.guest-event.create.' : 'rallar.temporary-room.create.') +
            this.scopeKey;
        const candidate = {
            ...options,
            requestId: crypto.randomUUID(),
            guestSecret: createRoomGuestSecret(),
            invitationSecret: createRoomGuestSecret()
        };
        assertCreationAttempt(candidate, collection, this.scope);
        const proposed = JSON.stringify(candidate);
        const authSession = candidate.match ? await readGuestEventSession(candidate.match.source, this.baseUrl) : null;
        const raw = await this.storage.readOrCreate(key, proposed);
        const attempt: ApiJsonValue = JSON.parse(raw);
        assertCreationAttempt(attempt, collection, this.scope);
        this.savedAttempt = { key, value: raw };
        if (!sameProposal(candidate.match, attempt.match)) {
            throw new Error('A different event creation is pending. Recover or abandon it before hosting another.');
        }
        try {
            return await this.admit(collection, attempt, { authSession, signal });
        }
        catch (error) {
            if (error instanceof ApiHttpError && [400, 403, 404, 410].includes(error.status)) {
                await this.storage.removeIfEqual(key, raw);
            }
            throw error;
        }
    }

    private async admit(
        collection: 'temporary-rooms' | 'guest-events',
        attempt: TemporaryRoomCreation.SavedAttempt,
        options: ApiRequestOptions
    ): Promise<TemporaryRoomCreation.Created> {
        const { displayName, capacity, guestSecret, requestId, invitationSecret } = attempt;
        const path = toApiMutationRequestPath(toStateScopeHttpPath(this.scope) + '/' + collection, requestId);
        const admission = await sendApiHttpRequest<CreateTemporaryRoom | CreateGuestEvent, ApiJsonValue>({
            baseUrl: this.baseUrl,
            path,
            method: 'POST',
            body: {
                displayName,
                capacity,
                guestSecret,
                invitationVerifier: await hashRoomInvitationSecret(invitationSecret),
                ...(collection === 'guest-events' &&
                    {
                        courtActivities: attempt.courtActivities,
                        courtCapacities: attempt.courtCapacities,
                        lifetimeMs: attempt.lifetimeMs,
                        match: attempt.match
                    })
            },
            options
        });
        if (!isTemporaryRoomAdmission(admission) || !isSameGroupScope(admission.room, this.scope)) {
            throw new TypeError('Invalid temporary room admission.');
        }
        if (collection === 'guest-events') {
            await rememberGuestEventCreator(
                guestRoomProofKey(admission.room, this.baseUrl),
                guestSecret,
                admission.access
            );
        }
        return { room: admission.room, access: admission.access, invitationSecret };
    }

    /** Call once the application has saved the returned seat and share link, or the player abandons the request. */
    async clear(): Promise<void> {
        const saved = this.savedAttempt;
        if (saved === undefined) {
            return;
        }
        await this.storage.removeIfEqual(saved.key, saved.value);
        if (this.savedAttempt === saved) {
            this.savedAttempt = undefined;
        }
    }
}

function sameProposal(left?: GuestEventMatch, right?: GuestEventMatch): boolean {
    if (!left || !right) {
        return left === right;
    }
    return isSameGroupRef(left.source, right.source) && left.searchId === right.searchId &&
        left.expiresAtEpochMs === right.expiresAtEpochMs;
}

function assertCreationAttempt(
    value: unknown,
    collection: 'temporary-rooms' | 'guest-events',
    scope: StateScope
): asserts value is TemporaryRoomCreation.SavedAttempt {
    if (
        !isApiJsonObject(value) || typeof value.requestId !== 'string' || !value.requestId ||
        !isGuestInvitationVerifier(value.guestSecret) || !isGuestInvitationVerifier(value.invitationSecret) ||
        (value.displayName !== undefined && !isRoomGuestDisplayName(value.displayName))
    ) {
        throw new TypeError('Invalid temporary room creation request.');
    }
    if (value.capacity !== undefined) {
        requirePositiveInteger(value.capacity, 'Room capacity');
    }
    if (collection === 'temporary-rooms') {
        if (value.match !== undefined || value.courtActivities !== undefined) {
            throw new TypeError('Only an event can host a match.');
        }
        return;
    }
    if (!Array.isArray(value.courtCapacities) || !value.courtCapacities.length) {
        throw new TypeError('An event needs at least one court.');
    }
    if (value.courtActivities !== undefined) {
        assertGuestCourtActivities(value.courtActivities, value.courtCapacities.length, value.match);
    }
    for (const seats of value.courtCapacities) {
        requirePositiveInteger(seats, 'Court capacity');
    }
    if (value.lifetimeMs !== undefined) {
        requirePositiveInteger(value.lifetimeMs, 'Event lifetime');
    }
    if (value.match !== undefined) {
        decodeGuestEventMatch(value.match, scope);
    }
}

/** Reads availability using the link secret without claiming a seat or authenticating a previous account. */
export async function previewRoomGuestInvitation(
    room: GroupRef,
    invitationSecret: string,
    signal?: AbortSignal
): Promise<RoomGuestPreview> {
    const preview = await sendApiHttpRequest<{ invitationSecret: string; }, ApiJsonValue>({
        baseUrl: readApiBaseUrl(),
        path: toStateGroupHttpPath(room, room.groupId) + '/guests/preview',
        method: 'POST',
        body: { invitationSecret },
        options: { authSession: null, signal }
    });
    if (!isRoomGuestPreview(preview)) {
        throw new TypeError('Invalid room invitation preview.');
    }
    return preview;
}
