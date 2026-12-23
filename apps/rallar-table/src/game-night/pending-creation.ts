import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { isApiMutationRequestId } from '@shared/api/mutation/api-mutation-request.ts';
import { isGuestInvitationVerifier, isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';

import { readNightTitle, type NightGame } from './round.ts';

export const gameNightCapacity = 6;

export interface PendingGameNight {
    readonly kind: 'pending';
    readonly requestId: string;
    readonly choices: GameNightChoices;
}

export interface GameNightChoices {
    readonly game: NightGame;
    readonly displayName: string;
    readonly twoTables: boolean;
}

export interface InvalidCreation {
    readonly kind: 'invalid';
    discard(): Promise<void>;
}

interface UnavailableCreation {
    readonly kind: 'unavailable';
    readonly message: string;
}

type CreationAttempt = SavedCreation | InvalidCreation | UnavailableCreation;

interface SavedCreation {
    readonly kind: 'saved';
    readonly saved: string;
    readonly entry: PendingGameNight;
}

export async function readCreationAttempt(
    key: string,
    candidate: string,
    retryRequestId: string | undefined
): Promise<CreationAttempt> {
    // Only Create can reserve a new request. Retry must leave a different tab's attempt untouched.
    const saved = retryRequestId === undefined
        ? await browserCredentialStore.readOrCreate(key, candidate)
        : await browserCredentialStore.read(key);
    const entry = saved === null ? undefined : toPendingGameNight(saved);
    if (saved === null || (retryRequestId !== undefined && entry?.requestId !== retryRequestId)) {
        return { kind: 'unavailable', message: 'This Game Night request is no longer pending. Check your other tab.' };
    }
    if (!entry) {
        return { kind: 'invalid', discard: () => browserCredentialStore.removeIfEqual(key, saved) };
    }
    return { kind: 'saved', saved, entry };
}

function toPendingGameNight(raw: string): PendingGameNight | undefined {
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
        saved.capacity !== gameNightCapacity || saved.lifetimeMs !== undefined ||
        !isRoomGuestDisplayName(saved.displayName) ||
        !Array.isArray(saved.courtCapacities) || ![1, 2].includes(saved.courtCapacities.length) ||
        !saved.courtCapacities.every((capacity) => capacity === 2)
    ) {
        return;
    }
    const title = readNightTitle(saved.displayName);
    if (!title || !isRoomGuestDisplayName(title.host)) {
        return;
    }
    return {
        kind: 'pending',
        requestId: saved.requestId,
        choices: { game: title.game, displayName: title.host, twoTables: saved.courtCapacities.length === 2 }
    };
}
