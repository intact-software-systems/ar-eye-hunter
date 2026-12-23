import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';

import { readNightTitle, type NightGame } from './round.ts';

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

interface SavedCreation {
    readonly saved: string;
    readonly entry: PendingGameNight;
}

export async function readCreationAttempt(
    key: string,
    candidate: string,
    retryRequestId: string | undefined
): Promise<SavedCreation | undefined> {
    // Only Create can reserve a new request. Retry must leave a different tab's attempt untouched.
    const saved = retryRequestId === undefined
        ? await browserCredentialStore.readOrCreate(key, candidate)
        : await browserCredentialStore.read(key);
    if (!saved) {
        return;
    }
    const entry = toPendingGameNight(JSON.parse(saved));
    if (retryRequestId !== undefined && entry.requestId !== retryRequestId) {
        return;
    }
    return { saved, entry };
}

function toPendingGameNight(saved: ApiJsonValue): PendingGameNight {
    if (
        !isApiJsonObject(saved) || typeof saved.requestId !== 'string' || !saved.requestId ||
        !isRoomGuestDisplayName(saved.displayName) ||
        !Array.isArray(saved.courtCapacities) || ![1, 2].includes(saved.courtCapacities.length) ||
        !saved.courtCapacities.every((capacity) => capacity === 2)
    ) {
        throw new TypeError('Invalid saved Game Night choices.');
    }
    const title = readNightTitle(saved.displayName);
    if (!title) {
        throw new TypeError('Invalid saved game title.');
    }
    return {
        kind: 'pending',
        requestId: saved.requestId,
        choices: { game: title.game, displayName: title.host, twoTables: saved.courtCapacities.length === 2 }
    };
}
