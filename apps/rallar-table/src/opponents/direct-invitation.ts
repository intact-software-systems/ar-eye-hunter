import { rallar } from '@shared-web/browser/rallar.ts';
import { Either } from '@shared/resilience/Either.ts';
import { sleepWithAbortReason } from '@shared/resilience/timing/sleep-with-abort-reason.ts';

import { catalogue } from '../catalogue.ts';
import { supportsReferee } from '../party/confirm-series.ts';
import { scope } from '../table-participants.ts';
import {
    admitPlayer,
    openRoom,
    type TableChoice,
    type TableRoom
} from '../table-room.ts';
import type { Offer } from './offer.ts';
import { requestOffer } from './request-offer.ts';

export type OpenTable = (signal: AbortSignal) => Promise<Either<string, TableRoom>>;

export function invite(choice: TableChoice, recipient: string, cancel: AbortSignal): OpenTable {
    return async (lifetime) => {
        const signal = AbortSignal.any([lifetime, cancel]);
        const { game, authority } = choice;
        const room = await openRoom({ ...choice, signal, joinMode: 'invite-only' });
        const { groupId } = room.roomRef;
        let accepted = false;
        try {
            const expires = Date.now() + 300000;
            await rallar.rooms.invite(room.roomRef, recipient, { signal, invitationExpiresAtEpochMs: expires });
            const response = await awaitDecision(groupId, recipient, signal);
            if (response.state === 'accepted') {
                accepted = true;
                return Either.ofRight({ game, room, authority, creator: true, count: 2 });
            }
            if (response.state === 'declined') {
                return Either.ofLeft('Invitation declined.');
            }
            if (response.state === 'unavailable') {
                return Either.ofLeft('Invitation unavailable. Share a QR table instead.');
            }
            return Either.ofLeft('Invitation expired or cancelled.');
        }
        finally {
            if (!accepted) {
                try {
                    await rallar.rooms.revokeInvite(room.roomRef, recipient);
                }
                finally {
                    await rallar.rooms.archive(room.roomRef);
                }
            }
        }
    };
}

async function awaitDecision(groupId: string, recipient: string, signal: AbortSignal) {
    try {
        let response = await requestOffer({ kind: 'send', groupId, recipient }, signal);
        while (response.state === 'sent') {
            await sleepWithAbortReason(1500, signal, (s) => s.reason);
            response = await requestOffer({ kind: 'status', groupId }, signal);
        }
        return response;
    }
    catch {
        // Acceptance can win while the status request is in flight. Resolve cancellation before releasing the room.
        return requestOffer({ kind: 'cancel', groupId });
    }
}

export function offeredGame(offer: Offer) {
    if (!supportsReferee(offer.gameId, offer.authority)) {
        return;
    }
    return catalogue.find((game) => game.id === offer.gameId && game.version === offer.version);
}

export function accept(offer: Offer): OpenTable {
    return async (signal) => {
        const game = offeredGame(offer);
        if (!game || offer.expires <= Date.now()) {
            return Either.ofLeft('Invitation expired or rules changed.');
        }
        const { groupId } = offer;
        const { group } = await rallar.rooms.join({ roomRef: { ...scope, groupId }, participation: 'player', signal });
        const result = await admitPlayer(group, game);
        const table = result.right;
        if (!table) {
            return result;
        }
        let accepted = false;
        try {
            if (
                group.ownerPrincipalId === offer.owner && group.joinMode === 'invite-only' && table.count === 2 &&
                table.authority === offer.authority
            ) {
                const response = await requestOffer({ kind: 'accept', groupId }, signal);
                accepted = response.state === 'accepted';
            }
            return accepted ? result : Either.ofLeft('Invitation is no longer available.');
        }
        finally {
            if (!accepted) {
                await table.room.leave();
            }
        }
    };
}
