import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { hasExactKeys } from '@shared/api/exact-object-decoding.ts';
import { isGuestInvitationVerifier } from '@shared/api/room-guests/invitation.ts';

export const SHOW_NAME_MAX_LENGTH = 60;
export const SHOW_LINE_MAX_LENGTH = 160;

/** Everything a follower shows. Every message carries all of it, so any one message is enough to catch up. */
export interface ShowState {
    /** Counts every change of the show from 1, also across reloads of the host's page. */
    readonly revision: number;
    readonly phase: 'live' | 'ended';
    readonly showName: string;
    /** The line on the big screen; empty until the host writes one. */
    readonly line: string;
    /** The invitation that works now, for the code on the big screen. */
    readonly invitationSecret: string;
}

const SHOW_STATE_KEYS = ['revision', 'phase', 'showName', 'line', 'invitationSecret'] as const satisfies readonly (
    keyof ShowState
)[];

export function startShow(showName: string, invitationSecret: string): ShowState {
    return { revision: 1, phase: 'live', showName, line: '', invitationSecret };
}

export function toNextShow(show: ShowState, change: Partial<Omit<ShowState, 'revision'>>): ShowState {
    return { ...show, ...change, revision: show.revision + 1 };
}

export function decodeShowState(payload: ApiJsonValue): ShowState | undefined {
    if (!isApiJsonObject(payload) || !hasExactKeys(payload, SHOW_STATE_KEYS)) {
        return undefined;
    }
    const { revision, phase, showName, line, invitationSecret } = payload;
    return typeof revision === 'number' && Number.isSafeInteger(revision) && revision > 0 &&
            (phase === 'live' || phase === 'ended') &&
            typeof showName === 'string' && showName.length > 0 && showName.length <= SHOW_NAME_MAX_LENGTH &&
            typeof line === 'string' && line.length <= SHOW_LINE_MAX_LENGTH &&
            isGuestInvitationVerifier(invitationSecret)
        ? { revision, phase, showName, line, invitationSecret }
        : undefined;
}
