import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import {
    previewRoomGuestInvitation,
    TemporaryRoomCreation
} from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';

import { requestTable, TableRequestClosed } from '../party/request-table.ts';
import { readGameNightInvitation, type GameNightInvitation } from '../read-invitation.ts';
import { scope } from '../table-participants.ts';
import {
    readAdmission,
    readAdmissionAccess,
    saveAdmission,
    startAdmission,
    type GameNightAdmission
} from './game-night-admission.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import { forgetGameNightVisit, writeGameNightVisit } from './game-night-visits.ts';
import {
    gameNightCapacity,
    readCreationAttempt,
    type GameNightChoices,
    type InvalidCreation,
    type PendingGameNight
} from './pending-creation.ts';
import {
    isNightGame,
    nightTitle,
    readNightTitle,
    type NightGame
} from './round.ts';

export type GameNightEntry =
    | { readonly kind: 'host'; }
    | PendingGameNight
    | InvalidCreation
    | {
        readonly kind: 'join';
        readonly game: NightGame;
        readonly invitation: GameNightInvitation;
        readonly host: string;
    }
    | { readonly kind: 'unavailable'; readonly message: string; }
    | { readonly kind: 'reconnect'; readonly message: string; }
    | {
        readonly kind: 'active';
        readonly game: NightGame;
        readonly event: RallarRoomEvent;
        readonly visit: GameNightVisit;
    };

export interface GameNightVisit extends GameNightInvitation {
    readonly displayName: string;
}

export async function openGameNight(link: string, signal: AbortSignal): Promise<GameNightEntry> {
    const invitation = link ? readGameNightInvitation(link) : undefined;
    if (link && !invitation) {
        return { kind: 'unavailable', message: 'Invalid Game Night invitation. Ask the host for a new link.' };
    }
    await rallar.setup({
        ...scope,
        apiBaseUrl: location.origin,
        start: {
            restoreSession: false,
            connect: false,
            refreshRooms: false,
            refreshPeople: false,
            signal
        }
    });
    const groupId = invitation ? invitation.lobby.groupId : gameNightNavigation.active;
    if (typeof groupId !== 'string' || !validateRallarRouteId(groupId).ok) {
        return { kind: 'host' };
    }

    const lobby = { ...scope, groupId };
    const saved = await readAdmission(lobby);
    if (saved && (!invitation || saved.visit.invitationSecret === invitation.invitationSecret)) {
        return connectGameNight(saved, signal, invitation);
    }

    if (!invitation) {
        return missingVisit(groupId);
    }
    return previewGameNight(invitation, signal);
}

async function missingVisit(groupId: string): Promise<GameNightEntry> {
    await forgetGameNightVisit(groupId);
    return { kind: 'unavailable', message: 'Reopen your Game Night invitation to join again.' };
}

async function previewGameNight(invitation: GameNightInvitation, signal: AbortSignal): Promise<GameNightEntry> {
    const preview = await previewRoomGuestInvitation(invitation.lobby, invitation.invitationSecret, signal);
    const title = readNightTitle(preview.displayName);
    if (!title) {
        return { kind: 'unavailable', message: 'This invitation is for an unsupported game.' };
    }
    return preview.availableSeats === 0
        ? { kind: 'unavailable', message: 'This Game Night is full.' }
        : { kind: 'join', invitation, ...title };
}

export async function hostGameNight(
    choices: GameNightChoices,
    signal: AbortSignal,
    retryRequestId?: string
): Promise<GameNightEntry> {
    let recovery: Extract<GameNightEntry, { kind: 'pending' | 'invalid' | 'unavailable'; }> | undefined;
    const creation = new TemporaryRoomCreation(scope, {
        async readOrCreate(key, candidate) {
            const attempt = await readCreationAttempt(key, candidate, retryRequestId);
            if (attempt.kind !== 'saved') {
                recovery = attempt;
                throw new DOMException('Cannot replay this Game Night.', 'AbortError');
            }
            recovery = attempt.entry;
            if (
                recovery.choices.game !== choices.game || recovery.choices.displayName !== choices.displayName ||
                recovery.choices.twoTables !== choices.twoTables
            ) {
                throw new DOMException('Confirm the pending Game Night before replaying it.', 'AbortError');
            }
            return attempt.saved;
        },
        async removeIfEqual(key, saved) {
            recovery = undefined;
            await browserCredentialStore.removeIfEqual(key, saved);
        }
    });
    let created: TemporaryRoomCreation.Created;
    try {
        created = await creation.startEvent({
            displayName: nightTitle(choices.game, choices.displayName),
            capacity: gameNightCapacity,
            courtCapacities: choices.twoTables ? [2, 2] : [2]
        }, signal);
    }
    catch (error) {
        if (!recovery) {
            throw error;
        }
        return recovery;
    }
    const visit = { lobby: created.room, invitationSecret: created.invitationSecret, displayName: choices.displayName };
    await saveAdmission({ visit }, signal);
    await creation.clear();
    return connectGameNight({ visit }, signal);
}

export async function enterGameNight(visit: GameNightVisit, signal: AbortSignal): Promise<GameNightEntry> {
    return connectGameNight(await startAdmission(visit, signal), signal);
}

async function connectGameNight(
    admission: GameNightAdmission,
    signal: AbortSignal,
    invitation?: GameNightInvitation
): Promise<GameNightEntry> {
    const { visit } = admission;
    const { lobby, displayName } = visit;
    signal.throwIfAborted();
    await writeGameNightVisit(lobby.groupId, Date.now());
    let access;
    try {
        access = await readAdmissionAccess(admission, signal);
    }
    catch (error) {
        if (error instanceof ApiHttpError && error.status === 400) {
            return previewGameNight(visit, signal);
        }
        throw error;
    }
    if (!access) {
        const missing = await missingVisit(lobby.groupId);
        return invitation ? previewGameNight(invitation, signal) : missing;
    }
    signal.throwIfAborted();
    gameNightNavigation.activate(lobby.groupId);
    try {
        await rallar.auth.activateGuest({ room: lobby, access, username: displayName });
        return await joinLobby(visit, signal);
    }
    catch (error) {
        if (error instanceof Error && gameNightFailure(error).kind === 'unavailable') {
            await forgetGameNightVisit(lobby.groupId);
        }
        throw error;
    }
}

async function joinLobby(visit: GameNightVisit, signal: AbortSignal): Promise<GameNightEntry> {
    const { lobby } = visit;
    signal.throwIfAborted();
    await rallar.connect({ signal });
    signal.throwIfAborted();
    await rallar.rooms.join(lobby, { signal, presenceOnly: true, preserveCurrentMembership: true });
    signal.throwIfAborted();
    const selection = await requestTable<ApiJsonValue>(
        '/table-round',
        { kind: 'lobby', lobbyId: lobby.groupId },
        signal
    );
    if (!isApiJsonObject(selection) || !isNightGame(selection.game)) {
        return { kind: 'unavailable', message: 'Game Night is closed or unavailable.' };
    }
    const event = new RallarRoomEvent(rallar, lobby);
    // Losing lobby access can close the socket before it delivers the event revision.
    const unsubscribe = rallar.ws.onLifecycle((change) => {
        if (change.kind === 'close' && !change.intentional && change.code === 1008) {
            void event.refresh();
        }
    }, { emitCurrent: false });
    signal.addEventListener('abort', () => {
        unsubscribe();
        event.stop();
    }, { once: true });
    await event.start();
    return { kind: 'active', game: selection.game, event, visit };
}

export function followMembers(visit: GameNightVisit, refresh: () => Promise<void>) {
    return rallar.rooms.onEvent(refresh, {
        roomRef: visit.lobby,
        eventTypes: ['member-joined', 'member-left', 'member-banned']
    });
}

export function stopGameNight() {
    if (rallar.session()?.guestRoom) {
        void rallar.disconnect();
    }
}

export function gameNightFailure(error: Error): Extract<GameNightEntry, { kind: 'unavailable' | 'reconnect'; }> {
    if (error instanceof TableRequestClosed && error.code === 4004) {
        return { kind: 'unavailable', message: 'Game Night is closed or unavailable.' };
    }
    if (error instanceof ApiHttpError) {
        if (error.status === 403 && error.path.includes('/guest-events/')) {
            return { kind: 'unavailable', message: 'Game Night hosting is disabled on this server.' };
        }
        const refusal = error.mutationFailure?.denial?.code ?? error.mutationFailure?.code ?? error.policyError?.code;
        if (refusal === 'group-full') {
            return { kind: 'unavailable', message: 'This Game Night is full.' };
        }
        if ([401, 403, 404, 410].includes(error.status)) {
            return {
                kind: 'unavailable',
                message: 'This Game Night is closed or the invitation is invalid or expired.'
            };
        }
    }
    return { kind: 'reconnect', message: 'Could not connect to Game Night. Check your connection and try again.' };
}
