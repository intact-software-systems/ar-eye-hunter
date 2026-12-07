import { configureAuthSessionStorage, writeSession } from '@shared/api/auth.ts';
import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { browserCredentialStore } from '@shared-web/browser/auth/browser-credential-store.ts';
import { rallar } from '@shared-web/browser/rallar.ts';
import { createRoomGuestSecret, redeemRoomGuestInvitation } from '@shared-web/browser/rooms/entry/redeem-guest-invitation.ts';
import { TemporaryRoomCreation } from '@shared-web/browser/rooms/entry/temporary-room-creation.ts';

const scope = { applicationId: 'dropworks', workspaceId: 'default' };

export async function enterWorkshop(invitation, signal) {
    const apiBaseUrl = import.meta.env.VITE_RALLAR_API_BASE_URL || location.origin;
    configureApiClient({ apiBaseUrl });
    let room;
    let access;
    let secret;
    if (!invitation) {
        const creation = new TemporaryRoomCreation(scope);
        const created = await creation.start({ displayName: 'Workshop host', capacity: 4 }, signal);
        ({ room, access, invitationSecret: secret } = created);
        await browserCredentialStore.write('dropworks.seat.' + room.groupId, JSON.stringify({ access, secret }));
        history.replaceState(null, '', '#' + new URLSearchParams({ room: room.groupId }));
        await creation.clear();
    } else {
        room = { ...scope, groupId: invitation.get('room') };
        const key = 'dropworks.seat.' + room.groupId;
        const saved = JSON.parse(await browserCredentialStore.read(key));
        if (saved?.access) {
            ({ access, secret } = saved);
        } else {
            const invite = invitation.get('invite');
            if (!invite) throw new Error('Open the invitation link from the host to claim a seat.');
            const attempt = JSON.parse(await browserCredentialStore.readOrCreate(key, JSON.stringify({
                guestSecret: createRoomGuestSecret(), requestId: crypto.randomUUID()
            })));
            access = await redeemRoomGuestInvitation(room, {
                invitationSecret: invite, guestSecret: attempt.guestSecret, displayName: 'Workshop player'
            }, { requestId: attempt.requestId, signal });
            await browserCredentialStore.write(key, JSON.stringify({ access }));
        }
    }
    // Two tabs sharing one credential would compete for the same socket and host clock.
    let releaseSeat;
    if (navigator.locks) {
        await new Promise((resolve, reject) => {
            const released = new Promise(done => { releaseSeat = done; });
            navigator.locks.request('dropworks.seat.' + room.groupId, { ifAvailable: true }, lock => {
                if (!lock) {
                    reject(new Error('This workshop is already open in another tab on this device.'));
                    return;
                }
                resolve();
                return released;
            }).catch(reject);
        });
        signal.addEventListener('abort', releaseSeat, { once: true });
    }
    try {
        signal.throwIfAborted();
        configureAuthSessionStorage('memory');
        writeSession({ ...access, username: secret ? 'Workshop host' : 'Workshop player', guestRoom: room });
        await rallar.setup({ apiBaseUrl, ...scope,
            groupPresence: { leaseMs: 15000, renewalIntervalMs: 2500, requestTimeoutMs: 2500, retryMs: 300 },
            start: { connect: true, refreshRooms: false, refreshPeople: false, signal }
        });
        await rallar.rooms.join(room, { presenceOnly: true, signal });
        const session = rallar.rooms.session(room);
        const current = session.snapshot();
        if (!current) throw new Error('Could not read the workshop roster.');
        if (current.group.metadata.roomDocumentGeneration && !Object.hasOwn(current.group.metadata, 'roomDocumentCheckpoint')) {
            await rallar.disconnect();
            throw new Error('This workshop uses an older drawing format. Choose Back to solo to start a fresh room.');
        }
        const own = access.sessionId;
        const inviteUrl = new URL(location.pathname, location.origin);
        inviteUrl.hash = new URLSearchParams({ room: room.groupId, invite: secret ?? '' }).toString();
        return { session, own, principalId: access.clientId, inviteUrl: secret ? inviteUrl.href : '', rallar };
    } catch (error) {
        releaseSeat?.();
        throw error;
    }
}
