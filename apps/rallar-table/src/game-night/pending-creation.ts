import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '@shared/api/api-json-value.ts';
import { isApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { isGuestInvitationVerifier, isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';
import { decodeGuestEventMatch, type GuestEventMatch } from '@shared/api/room-guests/temporary-room.ts';

import type { NightGame } from '../../public-description.ts';
import { scope } from '../table-participants.ts';
import { gameNightNavigation, readPartyId } from './game-night-navigation.ts';
import { readNightTitle } from './round.ts';
import {
    gameNightCapacity,
    readLayout,
    type tableLayouts
} from './table-layout.ts';

export interface PendingGameNight {
    readonly kind: 'pending';
    readonly sourceParty?: string;
    readonly requestId: string;
    readonly choices: GameNightChoices;
    discard(): Promise<void>;
}

export interface PendingParty {
    readonly kind: 'pending';
    readonly requestId: string;
    readonly displayName: string;
}

export interface GameNightChoices {
    readonly match?: GuestEventMatch;
    readonly game: NightGame;
    readonly secondGame?: NightGame | 'hearts';
    readonly displayName: string;
    readonly layout: keyof typeof tableLayouts;
    readonly timed: boolean;
}

export interface InvalidCreation {
    readonly kind: 'invalid';
    discard(): Promise<void>;
}

export interface UnavailableCreation {
    readonly kind: 'unavailable';
    readonly message: string;
}

interface SavedCreation<Entry> {
    readonly kind: 'saved';
    readonly saved: string;
    readonly entry: Entry;
}

interface CreationRequest extends ApiJsonObject {
    readonly requestId: string;
    readonly displayName: string;
}

interface CreationReservation<Entry> {
    readonly key: string;
    readonly candidate: string;
    readonly retryRequestId: string | undefined;
    decode(request: CreationRequest, discard: () => Promise<void>): Entry | undefined;
}

export function readCreationAttempt(key: string, candidate: string, retryRequestId: string | undefined) {
    return readSavedCreation({ key, candidate: hostCandidate(candidate), retryRequestId, decode: toPendingGameNight });
}

export function readPartyCreationAttempt(key: string, candidate: string, retryRequestId: string | undefined) {
    return readSavedCreation({ key, candidate, retryRequestId, decode: toPendingParty });
}

async function readSavedCreation<Entry>(
    { key, candidate, retryRequestId, decode }: CreationReservation<Entry>
): Promise<SavedCreation<Entry> | InvalidCreation | UnavailableCreation> {
    // Only Create can reserve a new request. Retry must leave a different tab's attempt untouched.
    const saved = retryRequestId === undefined
        ? await browserCredentialStore.readOrCreate(key, candidate)
        : await browserCredentialStore.read(key);
    const request = saved === null ? undefined : toCreationRequest(saved);
    if (saved === null || (retryRequestId !== undefined && request?.requestId !== retryRequestId)) {
        return { kind: 'unavailable', message: 'This request is no longer pending. Check your other tab.' };
    }
    const discard = () => browserCredentialStore.removeIfEqual(key, saved);
    const entry = request && decode(request, discard);
    if (!entry) {
        return { kind: 'invalid', discard };
    }
    return { kind: 'saved', saved, entry };
}

// Store the local shortcut atomically with the original creation request, even if another tab retries it.
function hostCandidate(candidate: string) {
    const sourceParty = gameNightNavigation.sourceParty;
    if (!sourceParty) {
        return candidate;
    }
    const request: ApiJsonValue = JSON.parse(candidate);
    if (!isApiJsonObject(request)) {
        throw new TypeError('Expected Game Night creation settings.');
    }
    return request.match ? candidate : JSON.stringify({ ...request, sourceParty });
}

function toCreationRequest(raw: string): CreationRequest | undefined {
    let saved: ApiJsonValue;
    try {
        saved = JSON.parse(raw);
    }
    catch {
        return;
    }
    if (
        !isApiJsonObject(saved) || !isApiMutationRequestId(saved.requestId) ||
        !isGuestInvitationVerifier(saved.guestSecret) || !isGuestInvitationVerifier(saved.invitationSecret) ||
        saved.lifetimeMs !== undefined || !isRoomGuestDisplayName(saved.displayName)
    ) {
        return;
    }
    return { ...saved, requestId: saved.requestId, displayName: saved.displayName };
}

function toPendingParty(saved: CreationRequest): PendingParty | undefined {
    if (saved.match !== undefined || saved.capacity !== undefined || saved.courtCapacities !== undefined) {
        return;
    }
    return { kind: 'pending', requestId: saved.requestId, displayName: saved.displayName };
}

function toPendingGameNight(saved: CreationRequest, discard: () => Promise<void>): PendingGameNight | undefined {
    const title = readNightTitle(saved.displayName);
    const layout = readLayout(saved.courtCapacities);
    if (saved.capacity !== gameNightCapacity || !layout || !title || !isRoomGuestDisplayName(title.host)) {
        return;
    }
    if (title.secondGame) {
        if (
            layout !== (title.secondGame === 'hearts' ? 'hearts' : 'double') || saved.match !== undefined ||
            !Array.isArray(saved.courtActivities) ||
            saved.courtActivities.length !== 2 || saved.courtActivities[0] !== title.game ||
            saved.courtActivities[1] !== title.secondGame
        ) {
            return;
        }
    }
    else if (layout === 'hearts' || saved.courtActivities !== undefined) {
        return;
    }
    let match: GuestEventMatch | undefined;
    if (saved.match !== undefined) {
        try {
            match = decodeGuestEventMatch(saved.match, scope);
        }
        catch {
            return;
        }
    }
    return {
        kind: 'pending',
        discard,
        sourceParty: match?.source.groupId ?? readPartyId(saved.sourceParty),
        requestId: saved.requestId,
        choices: {
            match,
            game: title.game,
            secondGame: title.secondGame,
            displayName: title.host,
            layout,
            timed: title.timed
        }
    };
}
