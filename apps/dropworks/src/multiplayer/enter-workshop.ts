import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import type { RallarFacade } from '@shared-web/browser/rallar-facade-contract.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import {
    createRoomGuestSecret,
    redeemRoomGuestInvitation
} from '@shared-web/browser/rooms/entry/redeem-guest-invitation.ts';
import { TemporaryRoomCreation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';
import type { RallarRoomSession } from '@shared-web/browser/rooms/rallar-room-contracts.ts';
import { isGuestSeatEnd } from '@shared-web/browser/session/is-guest-seat-end.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { hashRoomInvitationSecret } from '@shared/api/room-guests/invitation.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { Either } from '@shared/resilience/Either.ts';

import {
    decodeWorkshopSeatRecord,
    resolveWorkshopSeatRecord,
    toWorkshopSeatKey
} from './workshop-seat.ts';
import type { WorkshopSeat } from './workshop-seat.ts';

export namespace WorkshopAdmission {
    export type Refusal = 'missing-invitation' | 'seat-open-elsewhere';
}

/** A seated player connected to its workshop room. */
export interface WorkshopAdmission {
    readonly session: RallarRoomSession;
    readonly own: string;
    readonly principalId: string;
    /** Only the host shares an invitation. */
    readonly inviteUrl: string | undefined;
    readonly rallar: RallarFacade;
}

/** The player-facing problem for each refused admission. */
export const WORKSHOP_ADMISSION_MESSAGES: Readonly<Record<WorkshopAdmission.Refusal, string>> = {
    'missing-invitation': 'Open the invitation link from the host to claim a seat.',
    'seat-open-elsewhere': 'This workshop is already open in another tab on this device.'
};

interface WorkshopSeatClaim {
    readonly room: GroupRef;
    readonly seat: WorkshopSeat;
    /** The link's invitation, while a seat from an earlier visit is tried first. */
    readonly unusedInvitationSecret: string | undefined;
}

interface WorkshopSeatFollow {
    /** Whether the seat has ended; settles once the browser has forgotten it. */
    hasEnded(): Promise<boolean>;
}

interface JoinWorkshopInput {
    readonly claim: WorkshopSeatClaim;
    readonly apiBaseUrl: string;
    readonly signal: AbortSignal;
}

interface RedeemWorkshopInvitationInput {
    readonly room: GroupRef;
    readonly invitationSecret: string;
    readonly signal: AbortSignal;
}

const WORKSHOP_SCOPE: StateScope = { applicationId: 'dropworks', workspaceId: 'default' };

/** Without an invitation the player creates a room and hosts it; with one it takes or restores a seat there. */
export async function enterWorkshop(
    invitation: URLSearchParams | undefined,
    signal: AbortSignal
): Promise<Either<WorkshopAdmission.Refusal, WorkshopAdmission>> {
    const apiBaseUrl = import.meta.env.VITE_RALLAR_API_BASE_URL || location.origin;
    configureApiClient({ apiBaseUrl });
    const claimed = invitation === undefined
        ? Either.ofRight<WorkshopAdmission.Refusal, WorkshopSeatClaim>(await createWorkshopRoom(signal))
        : await claimInvitedSeat(invitation, signal);
    return await claimed.fold(
        (refusal) => Promise.resolve(Either.ofLeft(refusal)),
        (claim) => joinWorkshop({ claim, apiBaseUrl, signal })
    );
}

async function createWorkshopRoom(signal: AbortSignal): Promise<WorkshopSeatClaim> {
    const creation = new TemporaryRoomCreation(WORKSHOP_SCOPE);
    const created = await creation.start({ displayName: 'Workshop host', capacity: 4 }, signal);
    const seat: WorkshopSeat = { access: created.access, invitationSecret: created.invitationSecret };
    await browserCredentialStore.write(toWorkshopSeatKey(created.room.groupId), JSON.stringify(seat));
    history.replaceState(null, '', '#' + new URLSearchParams({ room: created.room.groupId }));
    await creation.clear();
    return { room: created.room, seat, unusedInvitationSecret: undefined };
}

async function claimInvitedSeat(
    invitation: URLSearchParams,
    signal: AbortSignal
): Promise<Either<WorkshopAdmission.Refusal, WorkshopSeatClaim>> {
    const groupId = invitation.get('room');
    const invitationSecret = invitation.get('invite');
    if (groupId === null) {
        return Either.ofLeft('missing-invitation');
    }
    const room = { ...WORKSHOP_SCOPE, groupId };
    const stored = decodeWorkshopSeatRecord(await browserCredentialStore.read(toWorkshopSeatKey(groupId)));
    if (stored !== undefined && 'access' in stored) {
        return Either.ofRight({ room, seat: stored, unusedInvitationSecret: invitationSecret ?? undefined });
    }
    if (!invitationSecret) {
        return Either.ofLeft('missing-invitation');
    }
    const seat = await redeemWorkshopInvitation({ room, invitationSecret, signal });
    return Either.ofRight({ room, seat, unusedInvitationSecret: undefined });
}

/**
 * The redemption is stored before it is sent, so a lost reply is retried with the same request. A seat another tab
 * stored meanwhile is kept, so two tabs never redeem two seats.
 */
async function redeemWorkshopInvitation(input: RedeemWorkshopInvitationInput): Promise<WorkshopSeat> {
    const { room, invitationSecret, signal } = input;
    const key = toWorkshopSeatKey(room.groupId);
    const candidate = {
        invitationVerifier: await hashRoomInvitationSecret(invitationSecret),
        guestSecret: createRoomGuestSecret(),
        requestId: crypto.randomUUID()
    };
    const stored = decodeWorkshopSeatRecord(await browserCredentialStore.readOrCreate(key, JSON.stringify(candidate)));
    const record = resolveWorkshopSeatRecord(stored, candidate);
    if ('access' in record) {
        return record;
    }
    // The rule answers the stored record itself when it is already the one to send.
    if (record !== stored) {
        await browserCredentialStore.write(key, JSON.stringify(record));
    }
    const access = await redeemRoomGuestInvitation(room, {
        invitationSecret,
        guestSecret: record.guestSecret,
        displayName: 'Workshop player'
    }, { requestId: record.requestId, signal });
    const seat: WorkshopSeat = { access, invitationSecret: undefined };
    await browserCredentialStore.write(key, JSON.stringify(seat));
    return seat;
}

async function joinWorkshop(input: JoinWorkshopInput): Promise<Either<WorkshopAdmission.Refusal, WorkshopAdmission>> {
    const locked = await lockWorkshopSeat(input.claim.room, input.signal);
    return await locked.fold(
        (refusal) => Promise.resolve(Either.ofLeft(refusal)),
        (release) =>
            startClaimedSeat(input).then(
                (admission) => Either.ofRight(admission),
                (error) => {
                    release();
                    throw error;
                }
            )
    );
}

/** Where the workshop refuses the seat of an earlier visit, the link's invitation takes a new one in the same entry. */
async function startClaimedSeat(input: JoinWorkshopInput): Promise<WorkshopAdmission> {
    const { claim: { room, unusedInvitationSecret: invitationSecret }, signal } = input;
    const follow = followSeatEnd(input.claim, signal);
    try {
        return await startWorkshopSession(input);
    }
    catch (error) {
        if (!invitationSecret || !await follow.hasEnded()) {
            throw error;
        }
    }
    const seat = await redeemWorkshopInvitation({ room, invitationSecret, signal });
    return await startClaimedSeat({ ...input, claim: { room, seat, unusedInvitationSecret: undefined } });
}

// Two tabs sharing one credential would compete for the same socket and host clock.
async function lockWorkshopSeat(
    room: GroupRef,
    signal: AbortSignal
): Promise<Either<WorkshopAdmission.Refusal, () => void>> {
    if (!('locks' in navigator)) {
        return Either.ofRight(() => {});
    }
    const released = Promise.withResolvers<void>();
    const locked = Promise.withResolvers<boolean>();
    navigator.locks.request(toWorkshopSeatKey(room.groupId), { ifAvailable: true }, (lock) => {
        locked.resolve(lock !== null);
        return lock === null ? undefined : released.promise;
    }).catch(locked.reject);
    if (!await locked.promise) {
        return Either.ofLeft('seat-open-elsewhere');
    }
    const release = (): void => released.resolve();
    signal.addEventListener('abort', release, { once: true });
    return Either.ofRight(release);
}

async function startWorkshopSession({ claim, apiBaseUrl, signal }: JoinWorkshopInput): Promise<WorkshopAdmission> {
    const { room, seat } = claim;
    signal.throwIfAborted();
    const username = seat.invitationSecret === undefined ? 'Workshop player' : 'Workshop host';
    await rallar.auth.activateGuest({ room, access: seat.access, username });
    await rallar.setup({
        apiBaseUrl,
        ...WORKSHOP_SCOPE,
        groupPresence: { leaseMs: 15000, renewalIntervalMs: 2500, requestTimeoutMs: 2500, retryMs: 300 },
        start: { connect: true, refreshRooms: false, refreshPeople: false, signal }
    });
    await rallar.rooms.join(room, { presenceOnly: true, signal });
    const session = rallar.rooms.session(room);
    if (!session.snapshot()) {
        throw new Error('Could not read the workshop roster.');
    }
    return {
        session,
        own: seat.access.sessionId,
        principalId: seat.access.clientId,
        inviteUrl: toInviteUrl(room, seat),
        rallar
    };
}

/** Forgets the seat once it has ended, so that a fresh invitation takes a new one; a seat stored since is kept. */
function followSeatEnd({ room, seat }: WorkshopSeatClaim, signal: AbortSignal): WorkshopSeatFollow {
    let previous: AuthSession | undefined;
    let forgotten: Promise<void> | undefined;
    const stop = rallar.auth.onChange((state) => {
        if (isGuestSeatEnd(previous, state)) {
            forgotten = browserCredentialStore.removeIfEqual(toWorkshopSeatKey(room.groupId), JSON.stringify(seat))
                .catch((error) => console.warn('Could not forget the ended workshop seat:', error));
        }
        previous = state.session;
    });
    signal.addEventListener('abort', stop, { once: true });
    return {
        hasEnded: async () => {
            await forgotten;
            return forgotten !== undefined;
        }
    };
}

function toInviteUrl(room: GroupRef, seat: WorkshopSeat): string | undefined {
    if (seat.invitationSecret === undefined) {
        return undefined;
    }
    const inviteUrl = new URL(location.pathname, location.origin);
    inviteUrl.hash = new URLSearchParams({ room: room.groupId, invite: seat.invitationSecret }).toString();
    return inviteUrl.href;
}
