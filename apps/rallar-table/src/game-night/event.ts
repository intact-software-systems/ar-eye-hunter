import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import {
    previewRoomGuestInvitation,
    TemporaryRoomCreation
} from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { requestTable } from '../party/request-table.ts';
import {
    readGameNightLink,
    type GameNightInvitation
} from '../read-invitation.ts';
import { scope } from '../table-participants.ts';
import {
    readAdmission,
    readAdmissionAccess,
    saveAdmission,
    startAdmission,
    type GameNightAdmission
} from './game-night-admission.ts';
import { gameNightFailure } from './game-night-failure.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import { forgetRoomVisit, writeRoomVisit } from './game-night-visits.ts';
import {
    readCreationAttempt,
    type GameNightChoices,
    type InvalidCreation,
    type PendingGameNight
} from './pending-creation.ts';
import {
    isNightGame,
    nightTitle,
    readNightTitle,
    turnSeconds,
    type NightGame
} from './round.ts';
import { gameNightCapacity, tableLayouts } from './table-layout.ts';
import { movedGuest, movedMessage } from './transfer/moved-guest.ts';

export type GameNightEntry =
    | { readonly kind: 'host'; }
    | { readonly kind: 'transfer'; readonly lobby: GroupRef; }
    | PendingGameNight
    | InvalidCreation
    | {
        readonly kind: 'join';
        readonly game: NightGame;
        readonly secondGame?: NightGame;
        readonly invitation: GameNightInvitation;
        readonly host: string;
        readonly timed: boolean;
        readonly admission: 'open' | 'full' | 'moved';
    }
    | { readonly kind: 'unavailable'; readonly message: string; }
    | { readonly kind: 'reconnect'; readonly message: string; }
    | {
        readonly kind: 'active';
        readonly turnSeconds?: number;
        readonly game: NightGame;
        readonly event: RallarRoomEvent;
        readonly visit: GameNightVisit;
    };

export interface InvitedGameNightVisit extends GameNightInvitation {
    readonly displayName: string;
    readonly sourceParty?: string;
}

export type GameNightVisit = InvitedGameNightVisit | {
    readonly lobby: GroupRef;
    readonly displayName: string;
    readonly invitationSecret: null;
    readonly sourceParty?: string;
};

export async function setupTableGuest(signal: AbortSignal) {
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
}

export async function openGameNight(link: string, signal: AbortSignal): Promise<GameNightEntry> {
    const invitation = link ? readGameNightLink(link) : undefined;
    if (link && !invitation) {
        return { kind: 'unavailable', message: 'Invalid Game Night invitation. Ask the host for a new link.' };
    }
    await setupTableGuest(signal);
    if (invitation?.invitationSecret === null) {
        return { kind: 'transfer', lobby: invitation.lobby };
    }
    const groupId = invitation?.lobby.groupId ?? gameNightNavigation.active;
    if (typeof groupId !== 'string' || !validateRallarRouteId(groupId).ok) {
        return { kind: 'host' };
    }

    const lobby = { ...scope, groupId };
    const saved = await readAdmission(lobby);
    if (!invitation && gameNightNavigation.alert && saved?.pendingRequestId) {
        return { kind: 'unavailable', message: 'Return to the library and resume Game Night to finish joining.' };
    }
    if (saved && (!invitation || saved.visit.invitationSecret === invitation.invitationSecret)) {
        return connectGameNight(saved, signal, invitation);
    }

    if (!invitation) {
        return missingVisit(groupId);
    }
    return previewGameNight(invitation, signal);
}

async function missingVisit(groupId: string): Promise<GameNightEntry> {
    await forgetRoomVisit('game-night', groupId);
    return { kind: 'unavailable', message: 'Reopen your Game Night invitation to join again.' };
}

async function previewGameNight(
    invitation: GameNightInvitation,
    signal: AbortSignal,
    moved?: 'moved'
): Promise<GameNightEntry> {
    const preview = await previewRoomGuestInvitation(invitation.lobby, invitation.invitationSecret, signal);
    const title = readNightTitle(preview.displayName);
    if (!title) {
        return { kind: 'unavailable', message: 'This invitation is for an unsupported game.' };
    }
    const admission = moved ?? (preview.availableSeats === 0 ? 'full' : 'open');
    return { kind: 'join', invitation, ...title, admission };
}

export async function hostGameNight(
    choices: GameNightChoices,
    signal: AbortSignal,
    retryRequestId?: string
): Promise<GameNightEntry> {
    let recovery: Extract<GameNightEntry, { kind: 'pending' | 'invalid' | 'unavailable'; }> | undefined;
    let sourceParty: string | undefined;
    const creation = new TemporaryRoomCreation(scope, {
        async readOrCreate(key, candidate) {
            const attempt = await readCreationAttempt(key, candidate, retryRequestId);
            if (attempt.kind !== 'saved') {
                recovery = attempt;
                throw new DOMException('Cannot replay this Game Night.', 'AbortError');
            }
            recovery = attempt.entry;
            sourceParty = recovery.sourceParty;
            if (
                recovery.choices.game !== choices.game || recovery.choices.displayName !== choices.displayName ||
                recovery.choices.secondGame !== choices.secondGame || recovery.choices.layout !== choices.layout ||
                recovery.choices.timed !== choices.timed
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
            displayName: nightTitle(choices.game, choices.displayName, choices.timed, choices.secondGame),
            courtActivities: choices.secondGame ? [choices.game, choices.secondGame] : undefined,
            match: choices.match,
            capacity: gameNightCapacity,
            courtCapacities: tableLayouts[choices.layout].capacities
        }, signal);
    }
    catch (error) {
        return recovery ?? gameNightFailure(toError(error), choices.match);
    }
    const visit: GameNightVisit = {
        lobby: created.room,
        invitationSecret: choices.match ? null : created.invitationSecret,
        displayName: choices.displayName,
        sourceParty
    };
    await saveAdmission({ visit }, signal);
    await creation.clear();
    return connectGameNight({ visit }, signal);
}

export async function enterGameNight(visit: InvitedGameNightVisit, signal: AbortSignal): Promise<GameNightEntry> {
    return connectGameNight(await startAdmission(visit, signal), signal);
}

export async function connectGameNight(
    admission: GameNightAdmission,
    signal: AbortSignal,
    invitation?: GameNightInvitation
): Promise<GameNightEntry> {
    const { visit } = admission;
    const { lobby, displayName } = visit;
    signal.throwIfAborted();
    await writeRoomVisit('game-night', lobby.groupId, Date.now());
    let access;
    try {
        access = await readAdmissionAccess(admission, signal);
    }
    catch (error) {
        if (visit.invitationSecret !== null && error instanceof ApiHttpError && error.status === 400) {
            return previewGameNight(visit, signal);
        }
        throw error;
    }
    if (!access) {
        if (visit.invitationSecret === null) {
            await forgetRoomVisit('game-night', lobby.groupId);
            return { kind: 'unavailable', message: 'Your access has ended. Ask the host to let you join again.' };
        }
        const missing = await missingVisit(lobby.groupId);
        return invitation ? previewGameNight(invitation, signal) : missing;
    }
    signal.throwIfAborted();
    gameNightNavigation.activate(lobby.groupId);
    try {
        await rallar.auth.activateGuest({ room: lobby, access, username: displayName });
        return await joinLobby(visit, access.clientId, signal);
    }
    catch (error) {
        return recoverLobby({ lobby, invitation, signal, error: toError(error) });
    }
}

interface LobbyFailure {
    readonly lobby: GroupRef;
    readonly invitation: GameNightInvitation | undefined;
    readonly signal: AbortSignal;
    readonly error: Error;
}

async function recoverLobby({ lobby, invitation, signal, error }: LobbyFailure): Promise<GameNightEntry> {
    const failure = gameNightFailure(error);
    if (failure.kind === 'reconnect') {
        return failure;
    }
    if (await movedGuest(lobby, signal)) {
        return invitation
            ? previewGameNight(invitation, signal, 'moved')
            : { kind: 'unavailable', message: movedMessage };
    }
    await forgetRoomVisit('game-night', lobby.groupId);
    return failure;
}

async function joinLobby(visit: GameNightVisit, principalId: string, signal: AbortSignal): Promise<GameNightEntry> {
    const { lobby } = visit;
    signal.throwIfAborted();
    await rallar.connect({ signal });
    signal.throwIfAborted();
    const { members } = await rallar.rooms.join(lobby, {
        signal,
        presenceOnly: true,
        preserveCurrentMembership: true
    });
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
    const displayName = members.find((member) => member.principalId === principalId)?.guestLease?.displayName ??
        visit.displayName;
    return {
        kind: 'active',
        game: selection.game,
        turnSeconds: selection.turnSeconds === turnSeconds ? turnSeconds : undefined,
        event,
        visit: { ...visit, displayName }
    };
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
