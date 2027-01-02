import type { JSHandle, Page } from '@playwright/test';
import type { GroupRef } from '@shared/api/group-types.ts';
import { fileURLToPath } from 'node:url';

export type PageRallar = typeof import('@shared-web/browser/rallar.ts').rallar;

/** Where a page of this suite imports the browser sources from. */
export const sharedWeb = `/@fs${fileURLToPath(new URL('../../../packages/shared-web/browser/', import.meta.url))}`;
export const shared = `/@fs${fileURLToPath(new URL('../../../packages/shared/', import.meta.url))}`;
/** A page with no application of its own. */
export const plainPageUrl = `/@fs${
    fileURLToPath(new URL('../../../examples/room-scoreboard/index.html', import.meta.url))
}`;

export function createRoomRef(): GroupRef {
    return { applicationId: 'club', workspaceId: crypto.randomUUID(), groupId: 'table' };
}

/** Without an invitation the page signs in and creates the room; with one it enters as a guest. */
export async function enterRoomAsPlayer(
    page: Page,
    input: { readonly room: GroupRef; readonly invitationSecret: string | null; readonly apiBaseUrl: string; }
): Promise<JSHandle<PageRallar>> {
    await page.goto(plainPageUrl);
    return await page.evaluateHandle(async ({ room, invitationSecret, sharedWeb, apiBaseUrl }) => {
        const { rallar }: typeof import('@shared-web/browser/rallar.ts') = await import(`${sharedWeb}rallar.ts`);
        rallar.configure({ apiBaseUrl });
        rallar.setDefaults({ applicationId: room.applicationId, workspaceId: room.workspaceId });
        if (invitationSecret === null) {
            await rallar.auth.login({ username: 'admin', password: 'admin' });
            await rallar.connect();
            await rallar.rooms.createAndSwitch({ ...room, displayName: 'Table', joinMode: 'invite-only' });
            return rallar;
        }
        const { createRoomGuestSecret, redeemRoomGuestInvitation }:
            typeof import('@shared-web/browser/rooms/entry/redeem-guest-invitation.ts') = await import(
                `${sharedWeb}rooms/entry/redeem-guest-invitation.ts`
            );
        const access = await redeemRoomGuestInvitation(
            room,
            { guestSecret: createRoomGuestSecret(), invitationSecret },
            { requestId: crypto.randomUUID() }
        );
        await rallar.auth.activateGuest({ room, access, username: 'Guest' });
        await rallar.connect();
        await rallar.rooms.join(room, { presenceOnly: true, preserveCurrentMembership: true });
        return rallar;
    }, { ...input, sharedWeb });
}

export async function inviteGuests(owner: JSHandle<PageRallar>, room: GroupRef): Promise<string> {
    return await owner.evaluate(async (rallar, { room, shared, sharedWeb }) => {
        const { createRoomGuestSecret }: typeof import('@shared-web/browser/rooms/entry/redeem-guest-invitation.ts') =
            await import(`${sharedWeb}rooms/entry/redeem-guest-invitation.ts`);
        const { hashRoomInvitationSecret }: typeof import('@shared/api/room-guests/invitation.ts') = await import(
            `${shared}api/room-guests/invitation.ts`
        );
        const secret = createRoomGuestSecret();
        await rallar.rooms.update({ roomRef: room, guestInvitationVerifier: await hashRoomInvitationSecret(secret) });
        return secret;
    }, { room, shared, sharedWeb });
}
