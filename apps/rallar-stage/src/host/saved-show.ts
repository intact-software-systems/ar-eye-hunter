import { readApiBaseUrl } from '@shared-web/browser/api-client-config.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';

import { decodeShowState, type ShowState } from '../show/show-state.ts';
import type { StageInvitation } from './stage-invitation.ts';

/** The host's copy of its running show. It holds the invitation, so it goes to the store for credentials. */
export interface SavedShow {
    readonly roomId: string;
    readonly show: ShowState;
    readonly invitation: StageInvitation;
}

export async function readSavedShow(hostPrincipalId: string): Promise<SavedShow | undefined> {
    const text = await browserCredentialStore.read(toSavedShowKey(hostPrincipalId));
    return text === null ? undefined : decodeSavedShow(JSON.parse(text));
}

export function writeSavedShow(hostPrincipalId: string, saved: SavedShow): Promise<void> {
    return browserCredentialStore.write(toSavedShowKey(hostPrincipalId), JSON.stringify(saved));
}

/** Another tab can have saved a newer show meanwhile, and that copy stays. */
export async function removeSavedShow(hostPrincipalId: string, roomId: string): Promise<void> {
    const key = toSavedShowKey(hostPrincipalId);
    const text = await browserCredentialStore.read(key);
    if (text !== null && decodeSavedShow(JSON.parse(text))?.roomId === roomId) {
        await browserCredentialStore.removeIfEqual(key, text);
    }
}

export function decodeSavedShow(saved: ApiJsonValue): SavedShow | undefined {
    if (!isApiJsonObject(saved) || !hasExactKeys(saved, ['roomId', 'show', 'invitation'])) {
        return undefined;
    }
    const show = decodeShowState(saved.show);
    const invitation = decodeStageInvitation(saved.invitation);
    return typeof saved.roomId === 'string' && saved.roomId.length > 0 && show && invitation
        ? { roomId: saved.roomId, show, invitation }
        : undefined;
}

function decodeStageInvitation(invitation: ApiJsonValue): StageInvitation | undefined {
    if (!isApiJsonObject(invitation) || !hasExactKeys(invitation, ['secret', 'verifier', 'issuedAtEpochMs'])) {
        return undefined;
    }
    const { secret, verifier, issuedAtEpochMs } = invitation;
    return isGuestInvitationVerifier(secret) && isGuestInvitationVerifier(verifier) &&
            typeof issuedAtEpochMs === 'number' && Number.isSafeInteger(issuedAtEpochMs)
        ? { secret, verifier, issuedAtEpochMs }
        : undefined;
}

function toSavedShowKey(hostPrincipalId: string): string {
    return 'rallar-stage.show.' + JSON.stringify([readApiBaseUrl(), hostPrincipalId]);
}
