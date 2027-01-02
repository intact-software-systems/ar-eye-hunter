import { readApiBaseUrl } from '@shared-web/browser/api-client-config.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';

import { decodeGuestMessage } from '../audience/guest-message.ts';
import { decodeShowState } from '../show/show-state.ts';
import type { HostedShow, ReceivedQuestion, ReceivedVote } from './hosted-show.ts';
import type { StageInvitation } from './stage-invitation.ts';

/** The host's copy of its running show. It holds the invitation, so it goes to the store for credentials. */
export interface SavedShow extends HostedShow {
    readonly roomId: string;
    readonly invitation: StageInvitation;
}

const SAVED_SHOW_KEYS = [
    'roomId',
    'invitation',
    'show',
    'rightChoice',
    'votes',
    'questions',
    'isBetweenQuestions'
] as const satisfies readonly (
    keyof SavedShow
)[];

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
    if (!isApiJsonObject(saved) || !hasExactKeys(saved, SAVED_SHOW_KEYS)) {
        return undefined;
    }
    const { roomId, rightChoice, isBetweenQuestions } = saved;
    const show = decodeShowState(saved.show);
    const invitation = decodeStageInvitation(saved.invitation);
    const votes = decodeEach(saved.votes, decodeReceivedVote);
    const questions = decodeEach(saved.questions, decodeReceivedQuestion);
    return typeof roomId === 'string' && roomId.length > 0 && show && invitation && votes && questions &&
            (rightChoice === null || typeof rightChoice === 'number') && typeof isBetweenQuestions === 'boolean'
        ? { roomId, invitation, show, rightChoice, votes, questions, isBetweenQuestions }
        : undefined;
}

/** All of them or none: a copy with one broken entry is no copy of a show. */
function decodeEach<T>(
    entries: ApiJsonValue,
    decode: (entry: ApiJsonValue) => T | undefined
): readonly T[] | undefined {
    const decoded = Array.isArray(entries) ? entries.map(decode) : [undefined];
    return decoded.every((entry) => entry !== undefined) ? decoded : undefined;
}

function decodeReceivedVote(received: ApiJsonValue): ReceivedVote | undefined {
    if (!isApiJsonObject(received) || !hasExactKeys(received, ['principalId', 'vote'])) {
        return undefined;
    }
    const vote = decodeGuestMessage(received.vote);
    return typeof received.principalId === 'string' && vote?.kind === 'vote'
        ? { principalId: received.principalId, vote }
        : undefined;
}

function decodeReceivedQuestion(received: ApiJsonValue): ReceivedQuestion | undefined {
    if (!isApiJsonObject(received) || !hasExactKeys(received, ['principalId', 'name', 'question', 'isWaiting'])) {
        return undefined;
    }
    const { principalId, name, isWaiting } = received;
    const question = decodeGuestMessage(received.question);
    return typeof principalId === 'string' && typeof name === 'string' && typeof isWaiting === 'boolean' &&
            question?.kind === 'question'
        ? { principalId, name, question, isWaiting }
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
