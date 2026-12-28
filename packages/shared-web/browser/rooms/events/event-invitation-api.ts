import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupScope } from '@shared/api/api-type-utils.ts';
import { requireRecord, requireString } from '@shared/api/exact-object-decoding.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { assertApiMutationRequestId, toApiMutationRequestPath } from '@shared/api/mutation/api-mutation-request.ts';
import type { PartyRef } from '@shared/api/parties/party.ts';
import {
    decodeEventClaim,
    decodeEventInvitationId,
    decodeEventInvitationResult,
    decodeEventInvitationView,
    type EventInvitationRequest,
    type EventInvitationResult,
    type EventInvitationView
} from '@shared/api/room-events/event-invitation.ts';
import {
    hashRoomInvitationSecret,
    isGuestInvitationVerifier,
    isRoomGuestDisplayName
} from '@shared/api/room-guests/invitation.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { readApiBaseUrl } from '../../api-client-config.ts';
import type { AuthenticatedResource } from '../../api/authenticated-resource.ts';
import { isDefinitiveApiMutationFailure } from '../../api/is-definitive-api-mutation-failure.ts';
import { sendApiHttpRequest } from '../../api/send-api-http-request.ts';
import { toStateScopeHttpPath } from '../../api/state-http-path.ts';
import { browserCredentialStore } from '../../auth/browser-credential-store.ts';
import { guestRoomProofKey, GuestRoomRequests } from '../entry/guest-room-requests.ts';
import type { EventInvitations } from './event-invitations.ts';
import { saveEventGuestAccess } from './guest-event-access.ts';
import { GuestEventTransfer } from './guest-event-transfer.ts';

const outcomes = {
    open: 'pairing',
    offer: 'offered',
    confirm: 'pending',
    invite: 'pending',
    accept: 'accepted',
    decline: 'declined',
    revoke: 'revoked',
    claim: 'admitted'
} as const;

async function guestSession(room: GroupRef): Promise<AuthSession> {
    const access = await new GuestEventTransfer(room).savedAccess();
    if (!access) {
        throw new Error('Return to your room before using this invitation.');
    }
    return { ...access, guestRoom: room, username: access.clientId };
}

function refusal(result: EventInvitationResult, action: EventInvitations.Action['action'], invitationId?: string) {
    if (invitationId !== undefined && result.invitationId !== invitationId) {
        throw new TypeError('Invitation result differs from the request.');
    }
    if (result.status === 'full') {
        return 'No places remain. Try again if a place opens.';
    }
    if (result.status === 'unavailable') {
        return 'This invitation is no longer available.';
    }
    if (result.status !== outcomes[action]) {
        throw new TypeError('Unexpected invitation decision.');
    }
    return null;
}

interface Submission {
    readonly session: AuthSession;
    readonly signal: AbortSignal;
    readonly requestId: string;
}

export class EventInvitationApi
    implements AuthenticatedResource.Api<EventInvitationView | null, EventInvitations.Action> {
    private readonly baseUrl = readApiBaseUrl();
    private readonly source: GroupRef | PartyRef;
    private readonly path: string;
    /** A superseded read cannot replace the pairing of the currently published view. */
    readonly pairings = new WeakMap<EventInvitationView, string>();

    constructor(source: GroupRef | PartyRef) {
        this.source = source;
        this.path = toStateScopeHttpPath(source) + '/event-invitations';
    }

    private async sourceSession(active: AuthSession) {
        if ('groupId' in this.source) {
            return guestSession(this.source);
        }
        if (active.guestRoom) {
            throw new Error('Sign in to use your account party.');
        }
        return active;
    }

    private pairingKey(room: GroupRef, invitationId: string) {
        return guestRoomProofKey(room, this.baseUrl) + '.pairing.' + invitationId;
    }

    async read({ session, signal }: AuthenticatedResource.ReadInput) {
        const authSession = await this.sourceSession(session);
        const source = this.source;
        const view = decodeEventInvitationView(
            await sendApiHttpRequest({
                baseUrl: this.baseUrl,
                path: this.path + '/view',
                method: 'POST',
                body: { source },
                options: { signal, authSession }
            })
        );
        if (view && !isSameGroupScope(view.lobby, source)) {
            throw new TypeError('Invalid invitation scope.');
        }
        if (view?.leader && view.side === 'sender' && 'groupId' in source) {
            const key = this.pairingKey(source, view.invitationId);
            if (view.status === 'pairing') {
                const secret = await browserCredentialStore.read(key);
                if (secret && await hashRoomInvitationSecret(secret) === view.invitationId) {
                    this.pairings.set(view, secret);
                }
            }
            else {
                await browserCredentialStore.remove(key);
            }
        }
        return view;
    }

    private async submit({ session, signal, requestId }: Submission, request: EventInvitationRequest) {
        signal.throwIfAborted();
        return sendApiHttpRequest({
            baseUrl: this.baseUrl,
            path: toApiMutationRequestPath(this.path, requestId),
            method: 'POST',
            body: { source: this.source, request },
            options: { signal, authSession: session }
        });
    }

    async change(input: AuthenticatedResource.ChangeInput<EventInvitations.Action>): Promise<string | null> {
        const { request, signal, requestId } = input;
        if ('lobby' in request && !isSameGroupScope(request.lobby, this.source)) {
            return 'Choose an event in this workspace.';
        }
        if (request.action === 'invite' && 'groupId' in this.source) {
            return 'Sign in to invite a friend.';
        }
        if (request.action === 'confirm' && 'partyId' in this.source) {
            return 'Only guest parties confirm a pairing code.';
        }
        const session = await this.sourceSession(input.session);
        signal.throwIfAborted();
        const submission = { session, signal, requestId };
        if (request.action === 'claim') {
            if ('groupId' in this.source) {
                return this.claimGuestSeat(this.source, submission, request);
            }
            const response = await this.submit(submission, { ...request, guestSecret: null, displayName: null });
            return refusal(decodeEventInvitationResult(response), request.action, request.invitationId);
        }
        if (request.action === 'open' || request.action === 'offer') {
            return this.pair(submission, request);
        }
        const response = await this.submit(submission, request);
        return refusal(
            decodeEventInvitationResult(response),
            request.action,
            'invitationId' in request ? request.invitationId : undefined
        );
    }

    private async pair(
        submission: Submission,
        request: Extract<EventInvitations.Action, { action: 'open' | 'offer'; }>
    ) {
        if ('partyId' in this.source || !isGuestInvitationVerifier(request.pairingSecret)) {
            return 'Choose a valid guest pairing link.';
        }
        const invitationId = await hashRoomInvitationSecret(request.pairingSecret);
        if (request.action === 'offer') {
            const response = await this.submit(submission, request);
            return refusal(decodeEventInvitationResult(response), request.action, invitationId);
        }
        const organizer = await guestSession(request.lobby);
        const key = this.pairingKey(this.source, invitationId);
        await browserCredentialStore.write(key, request.pairingSecret);
        const response = await this.submit(submission, { ...request, organizerToken: organizer.accessToken });
        const error = refusal(decodeEventInvitationResult(response), request.action, invitationId);
        if (error) {
            await browserCredentialStore.removeIfEqual(key, request.pairingSecret);
        }
        return error;
    }

    /** A seat belongs to a source member and lobby. A re-invitation must replay the unresolved claim unchanged. */
    private async claimGuestSeat(
        source: GroupRef,
        submission: Submission,
        request: Extract<EventInvitations.Action, { action: 'claim'; }>
    ) {
        const guest = new GuestRoomRequests(request.lobby, 'room');
        const key = guest.key + '.invitation.' + JSON.stringify([source.groupId, submission.session.clientId]);
        const candidate = JSON.stringify({
            requestId: submission.requestId,
            invitationId: request.invitationId,
            displayName: request.displayName
        });
        const saved = isRoomGuestDisplayName(request.displayName)
            ? await browserCredentialStore.readOrCreate(key, candidate)
            : await browserCredentialStore.read(key);
        if (!saved) {
            return 'Enter your guest name.';
        }
        const intent = requireRecord(JSON.parse(saved), 'Guest claim');
        const { displayName, requestId } = intent;
        const invitationId = decodeEventInvitationId(intent.invitationId);
        requireString(requestId, 'Guest claim request ID');
        if (!isRoomGuestDisplayName(displayName)) {
            throw new TypeError('Invalid saved guest name.');
        }
        const claim = { ...request, invitationId, guestSecret: await guest.proof(), displayName };
        try {
            const response = await this.submit(
                { ...submission, requestId: assertApiMutationRequestId(requestId) },
                claim
            );
            const { result, access } = decodeEventClaim(response);
            const error = refusal(result, request.action, invitationId);
            submission.signal.throwIfAborted();
            if (!error) {
                if (!access) {
                    throw new TypeError('The event did not issue a guest admission.');
                }
                await saveEventGuestAccess(guest.key, access);
            }
            await browserCredentialStore.removeIfEqual(key, saved);
            return error;
        }
        catch (error) {
            if (isDefinitiveApiMutationFailure(toError(error))) {
                await browserCredentialStore.removeIfEqual(key, saved);
            }
            throw error;
        }
    }
}
