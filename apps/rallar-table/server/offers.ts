import { isApiJsonObject, type ApiJsonValue } from '../../../packages/shared/api/api-json-value.ts';

import type { Offer, OfferResponse } from '../src/opponents/offer.ts';
import { readTableParticipants } from '../src/table-participants.ts';
import {
    readCredentials,
    verifyAccount,
    verifySeat,
    type TableCredentials
} from './verify-player.ts';

interface Invitation {
    readonly offer: Offer;
    readonly recipient: string;
    hostDeadline: number;
    state: 'sent' | 'declined' | 'cancelled' | 'accepted';
}

const unavailable: OfferResponse = { state: 'unavailable', offers: [] };
const expired: OfferResponse = { state: 'expired', offers: [] };
const lifetime = 5 * 60_000;
const hostTimeout = 10_000;

function hasExpired(entry: Invitation, now: number) {
    return entry.offer.expires <= now || (entry.state === 'sent' && entry.hostDeadline <= now);
}

function result({ offer, state }: Invitation): OfferResponse {
    return { state, offers: state === 'sent' ? [offer] : [] };
}

// A short-lived discovery index only. A response never grants access to a Rallar room.
export class Offers {
    private readonly invitations = new Map<string, Invitation>();

    async respond(target: string, frame: string): Promise<OfferResponse> {
        try {
            const input: ApiJsonValue = JSON.parse(frame);
            const credentials = readCredentials(input);
            if (!credentials || !isApiJsonObject(input)) {
                return unavailable;
            }
            const { principalId, request } = credentials;
            if (!await verifyAccount(target, principalId, request)) {
                return unavailable;
            }
            const { kind, groupId, recipient } = input;
            const now = Date.now();
            for (const [id, entry] of this.invitations) {
                if (hasExpired(entry, now)) {
                    this.invitations.delete(id);
                }
            }
            if (kind === 'list') {
                const offers = Array.from(this.invitations.values())
                    .filter((entry) => entry.recipient === principalId && entry.state === 'sent')
                    .map((entry) => entry.offer);
                return { state: 'sent', offers };
            }
            if (typeof groupId !== 'string') {
                return unavailable;
            }
            if (kind === 'send' && typeof recipient === 'string') {
                return await this.send(target, { groupId, recipient }, credentials);
            }
            const entry = this.invitations.get(groupId);
            if (!entry) {
                return expired;
            }
            if ((kind === 'status' || kind === 'cancel') && entry.offer.owner === principalId) {
                entry.hostDeadline = now + hostTimeout;
                if (kind === 'cancel' && entry.state === 'sent') {
                    entry.state = 'cancelled';
                }
                return result(entry);
            }
            if (entry.recipient !== principalId || (kind !== 'accept' && kind !== 'decline')) {
                return unavailable;
            }
            if (entry.state === 'sent' && kind === 'decline') {
                entry.state = 'declined';
            }
            if (entry.state !== 'sent') {
                return result(entry);
            }
            return await this.accept(target, entry, credentials);
        }
        catch {
            // Invalid input or an unavailable account service must never disclose another account's invitations.
            return unavailable;
        }
    }

    private async accept(target: string, entry: Invitation, credentials: TableCredentials): Promise<OfferResponse> {
        const seat = await verifySeat(target, entry.offer.groupId, credentials);
        // A cancellation or a second device may have won while Rallar was responding.
        const now = Date.now();
        if (hasExpired(entry, now)) {
            return expired;
        }
        if (entry.state !== 'sent') {
            return result(entry);
        }
        if (
            !seat || seat.player.authority !== entry.offer.authority || seat.player.owner !== entry.offer.owner ||
            seat.player.gameId !== entry.offer.gameId ||
            seat.player.version !== entry.offer.version || seat.player.count !== 2 ||
            seat.snapshot.group.joinMode !== 'invite-only' ||
            !readTableParticipants(seat.snapshot, now).some((player) => player.principalId === entry.offer.owner)
        ) {
            return unavailable;
        }
        entry.state = 'accepted';
        return result(entry);
    }

    private async send(
        target: string,
        { groupId, recipient }: { readonly groupId: string; readonly recipient: string; },
        credentials: TableCredentials
    ): Promise<OfferResponse> {
        const seat = await verifySeat(target, groupId, credentials);
        if (
            !seat || seat.player.owner !== credentials.principalId || seat.player.count !== 2 ||
            seat.snapshot.group.joinMode !== 'invite-only' || seat.snapshot.group.activeMemberCount !== 1
        ) {
            return unavailable;
        }
        const { owner, gameId, version, authority } = seat.player;
        const member = seat.snapshot.members.find((member) => member.principalId === recipient);
        if (
            member?.status !== 'invited' || member.invitedByPrincipalId !== owner ||
            member.invitationExpiresAtEpochMs === null
        ) {
            return unavailable;
        }
        const expires = Math.min(
            member.updated.atEpochMs + lifetime,
            member.invitationExpiresAtEpochMs,
            seat.snapshot.group.expiresAtEpochMs ?? Infinity
        );
        if (expires <= Date.now()) {
            return unavailable;
        }
        const current = this.invitations.get(groupId);
        if (current) {
            return current.recipient === recipient && current.offer.owner === owner ? result(current) : unavailable;
        }
        if (this.invitations.size >= 1024) {
            return unavailable;
        }
        const offer = { groupId, owner, gameId, version, authority, expires };
        this.invitations.set(groupId, { offer, recipient, state: 'sent', hostDeadline: Date.now() + hostTimeout });
        return { state: 'sent', offers: [offer] };
    }
}
