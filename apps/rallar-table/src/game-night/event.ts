import { ApiHttpError } from '@shared-web/browser/api/http-error.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { GuestRoomRequests } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { redeemRoomGuestInvitation } from '@shared-web/browser/rooms/entry/redeem-guest-invitation.ts';
import {
    previewRoomGuestInvitation,
    TemporaryRoomCreation
} from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import { isGuestInvitationVerifier, isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';

import { requestTable, TableRequestClosed } from '../party/request-table.ts';
import { readGameNightInvitation, type GameNightInvitation } from '../read-invitation.ts';
import { scope } from '../table-participants.ts';
import { gameNightNavigation } from './game-night-navigation.ts';
import {
    gameNightCapacity,
    readCreationAttempt,
    type GameNightChoices,
    type InvalidCreation,
    type PendingGameNight
} from './pending-creation.ts';
import { isNightGame, nightTitle, readNightTitle, type NightGame } from './round.ts';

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
    const invitation = link && readGameNightInvitation(link);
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
    const guest = new GuestRoomRequests(lobby, 'room');
    const raw = await browserCredentialStore.read(guest.key + '.table-visit');
    if (raw) {
        const saved: ApiJsonValue = JSON.parse(raw);
        if (
            isApiJsonObject(saved) && isRoomGuestDisplayName(saved.displayName) &&
            isGuestInvitationVerifier(saved.invitationSecret) &&
            (!invitation || saved.invitationSecret === invitation.invitationSecret)
        ) {
            return enterGameNight(
                { lobby, displayName: saved.displayName, invitationSecret: saved.invitationSecret },
                signal
            );
        }
    }

    if (!invitation) {
        return { kind: 'unavailable', message: 'Reopen your Game Night invitation to join again.' };
    }
    return previewGameNight(invitation, signal);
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
    await saveVisit(visit, signal);
    await creation.clear();
    return connectGameNight(visit, signal);
}

async function saveVisit({ lobby, displayName, invitationSecret }: GameNightVisit, signal: AbortSignal) {
    const guest = new GuestRoomRequests(lobby, 'room');
    signal.throwIfAborted();
    await browserCredentialStore.write(guest.key + '.table-visit', JSON.stringify({ displayName, invitationSecret }));
    signal.throwIfAborted();
    gameNightNavigation.activate(lobby.groupId);
}

export async function enterGameNight(visit: GameNightVisit, signal: AbortSignal): Promise<GameNightEntry> {
    await saveVisit(visit, signal);
    return connectGameNight(visit, signal);
}

async function connectGameNight(visit: GameNightVisit, signal: AbortSignal): Promise<GameNightEntry> {
    const { lobby, displayName } = visit;
    let access = await new GuestEventTransfer(lobby).savedAccess();
    if (!access) {
        try {
            access = await redeemInvitation(visit, signal);
        }
        catch (error) {
            // Redemption can report a generic refusal if the event closed after Welcome opened.
            if (error instanceof ApiHttpError && error.status === 400) {
                return previewGameNight(visit, signal);
            }
            throw error;
        }
    }
    signal.throwIfAborted();
    await rallar.auth.activateGuest({ room: lobby, access, username: displayName });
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

// The high-level transfer join omits displayName. Keep its proof and grant store for named admissions.
async function redeemInvitation({ lobby, displayName, invitationSecret }: GameNightVisit, signal: AbortSignal) {
    const guest = new GuestRoomRequests(lobby, 'room');
    const guestSecret = await guest.proof();
    const { requestId } = await guest.decide('.table-join', 'join', '', displayName);
    signal.throwIfAborted();
    const access = await redeemRoomGuestInvitation(lobby, { guestSecret, displayName, invitationSecret }, {
        requestId,
        signal
    });
    await saveEventGuestAccess(guest.key, access);
    return access;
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
