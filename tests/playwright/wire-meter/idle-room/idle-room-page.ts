import { rallar } from '@shared-web/browser/rallar.ts';

import type {} from './idle-room-page-contract.ts';

const SCOPE = { applicationId: 'wire-idle', workspaceId: 'default' };
const START = { connect: true, refreshRooms: false, refreshPeople: false };

/** The platform alone in a page, without an app: what its member receives is what the platform costs. */
window.idleRoomPage = {
    signIn: async ({ apiBaseUrl, username }) => {
        await rallar.setup({
            apiBaseUrl,
            ...SCOPE,
            // Grumpy Town's timings, the shortest renewal of any product.
            groupPresence: { leaseMs: 11_000, renewalIntervalMs: 1_000, requestTimeoutMs: 2_000, retryMs: 250 },
            start: START
        });
        await rallar.auth.registerAndLogin({ username, password: crypto.randomUUID(), displayName: username });
        await rallar.start(START);
    },
    createRoom: async (maxMembers) => {
        const { group } = await rallar.rooms.createAndSwitch({
            ...SCOPE,
            displayName: 'Idle room',
            joinMode: 'open',
            directoryListing: 'unlisted',
            maxMembers,
            maxSessionsPerMember: 1
        });
        return { ...SCOPE, groupId: group.groupId };
    },
    joinRoom: async (room) => {
        await rallar.rooms.join(room);
    }
};
