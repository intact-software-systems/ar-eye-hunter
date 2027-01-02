import { readTemporaryGameLink, type TemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import type { GuestLobbyConnection } from '@shared-web/browser/rooms/connection/guest-lobby-connection.ts';
import { guestRoomProofKey } from '@shared-web/browser/rooms/entry/guest-room-requests.ts';
import { TemporaryRoomCreation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import { redeemGuestAdmission, startGuestAdmission } from '@shared-web/browser/rooms/events/guest-admission.ts';
import { saveEventGuestAccess } from '@shared-web/browser/rooms/events/guest-event-access.ts';
import { GuestEventTransfer } from '@shared-web/browser/rooms/events/guest-event-transfer.ts';
import { joinGuestLobby, startGuestEvent } from '@shared-web/browser/rooms/events/guest-lobby.ts';
import type { RallarRoomEvent } from '@shared-web/browser/rooms/events/rallar-room-event.ts';
import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { validateRallarRouteId } from '@shared/api/rallar-validation.ts';
import { isGuestInvitationVerifier, isRoomGuestDisplayName } from '@shared/api/room-guests/invitation.ts';

import { isReplayedGame, type ReplayedGame } from '../../rallar-table/public-description.ts';
import { courtCapacities } from '../night-activities.ts';

export interface Evening {
    readonly lobby: GroupRef;
    readonly displayName: string;
    readonly invitationSecret: string;
    readonly event: RallarRoomEvent;
    readonly connection: GuestLobbyConnection;
}

export type Entry =
    | { readonly kind: 'host'; readonly game: ReplayedGame; }
    | { readonly kind: 'join'; readonly invitation: TemporaryGameLink; }
    | { readonly kind: 'return'; readonly lobby: GroupRef; }
    | { readonly kind: 'invalid'; };

interface Admission extends Omit<Evening, 'event' | 'connection'> {
    readonly access: TemporaryRoomCreation.Created['access'];
}

interface PendingEvening {
    readonly kind: 'pending';
    readonly game: ReplayedGame;
}

const scope = { applicationId: 'rallar-game-night', workspaceId: 'default' };

export function readEntry(): Entry {
    const invitation = readTemporaryGameLink(location.href, location.href, scope);
    const fields = new URLSearchParams(location.hash.slice(1));
    const groupId = fields.get('returnCourt');
    if (location.hash) {
        history.replaceState(null, '', location.pathname);
        if (invitation?.kind === 'join') {
            return { kind: 'join', invitation };
        }
        if (fields.size === 1 && groupId && validateRallarRouteId(groupId).ok) {
            const lobby = { ...scope, groupId };
            history.replaceState({ groupId }, '', location.pathname);
            return { kind: 'return', lobby };
        }
        return { kind: 'invalid' };
    }
    const state: ApiJsonValue = history.state;
    if (isApiJsonObject(state) && typeof state.groupId === 'string' && validateRallarRouteId(state.groupId).ok) {
        return { kind: 'return', lobby: { ...scope, groupId: state.groupId } };
    }
    return { kind: 'host', game: 'checkers' };
}

export async function startEvening(signal: AbortSignal) {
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
    signal.throwIfAborted();
}

export async function enterEvening(
    entry: Entry,
    displayName: string,
    signal: AbortSignal
): Promise<Evening | PendingEvening | undefined> {
    if (entry.kind === 'invalid' || (entry.kind !== 'return' && !isRoomGuestDisplayName(displayName))) {
        return;
    }
    if (entry.kind !== 'host') {
        const admission = await readEveningAdmission(entry, displayName, signal);
        return admission && openLobby(admission, signal);
    }
    return hostEvening(entry.game, displayName, signal);
}

async function hostEvening(
    game: ReplayedGame,
    displayName: string,
    signal: AbortSignal
): Promise<Evening | PendingEvening> {
    const settings = {
        displayName: 'Game Night',
        capacity: courtCapacities.trivia,
        courtActivities: [game, 'hearts', 'trivia'],
        courtCapacities: [courtCapacities.table, courtCapacities.hearts, courtCapacities.trivia]
    };
    let pending: PendingEvening | undefined;
    const creation = new TemporaryRoomCreation(scope, {
        async readOrCreate(key, candidate) {
            const saved = await browserCredentialStore.readOrCreate(key, candidate);
            const request: ApiJsonValue = JSON.parse(saved);
            const original = isApiJsonObject(request) && Array.isArray(request.courtActivities)
                ? request.courtActivities[0]
                : undefined;
            if (!isReplayedGame(original)) {
                // No court plays that game any more, so the request has nothing to recover.
                await browserCredentialStore.removeIfEqual(key, saved);
                return this.readOrCreate(key, candidate);
            }
            if (original !== game) {
                pending = { kind: 'pending', game: original };
                throw new DOMException('Choose the pending game before retrying.', 'AbortError');
            }
            return saved;
        },
        removeIfEqual: browserCredentialStore.removeIfEqual
    });
    let created: TemporaryRoomCreation.Created;
    try {
        created = await creation.startEvent(settings, signal);
    }
    catch (error) {
        if (pending && !signal.aborted) {
            return pending;
        }
        throw error;
    }
    const { room: lobby, invitationSecret, access } = created;
    await writeEvening(guestRoomProofKey(lobby), displayName, invitationSecret);
    const evening = await openLobby({ lobby, displayName, invitationSecret, access }, signal);
    await creation.clear();
    return evening;
}

async function readEveningAdmission(
    entry: Extract<Entry, { kind: 'return' | 'join'; }>,
    displayName: string,
    signal: AbortSignal
): Promise<Admission | undefined> {
    const lobby = entry.kind === 'return' ? entry.lobby : entry.invitation.roomRef;
    const access = await new GuestEventTransfer(lobby).savedAccess();
    if (access) {
        // Saved access bypasses redemption, so the incoming name and invitation are unverified.
        const raw = await browserCredentialStore.read(guestRoomProofKey(lobby) + '.night');
        const saved: ApiJsonValue = raw && JSON.parse(raw);
        if (
            !isApiJsonObject(saved) || !isRoomGuestDisplayName(saved.displayName) ||
            !isGuestInvitationVerifier(saved.invitationSecret)
        ) {
            return;
        }
        return { lobby, displayName: saved.displayName, invitationSecret: saved.invitationSecret, access };
    }
    if (entry.kind === 'return') {
        return;
    }

    const visit = { lobby, displayName, invitationSecret: entry.invitation.secret };
    const requestId = await startGuestAdmission(visit, '.night-join');
    const redeemed = await redeemGuestAdmission(visit, requestId, signal);
    if (!redeemed) {
        return;
    }

    // Saved access bypasses redemption, so the verified invitation must already be durable.
    await writeEvening(redeemed.proofKey, displayName, visit.invitationSecret);
    await saveEventGuestAccess(redeemed.proofKey, redeemed.access);
    return { ...visit, access: redeemed.access };
}

function writeEvening(proofKey: string, displayName: string, invitationSecret: string) {
    return browserCredentialStore.write(proofKey + '.night', JSON.stringify({ displayName, invitationSecret }));
}

async function openLobby(
    { lobby, displayName, invitationSecret, access }: Admission,
    signal: AbortSignal
): Promise<Evening> {
    const name = await joinGuestLobby({ lobby, displayName }, access, signal);
    signal.throwIfAborted();
    history.replaceState({ groupId: lobby.groupId }, '', location.pathname);
    const started = await startGuestEvent(lobby, signal);
    return { ...started, lobby, displayName: name, invitationSecret };
}
