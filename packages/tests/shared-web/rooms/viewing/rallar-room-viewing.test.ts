import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { RallarRoomViewing } from '@shared-web/browser/rooms/viewing/rallar-room-viewing.ts';
import { newALBroadcastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { AppTopics, type AuthSession } from '@shared/api/api-config.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';

import { ViewPushBrowser } from '../../api/view-push-browser.ts';
import { createGroupSnapshotFixture } from '../../authoritative-group-fixtures.ts';

const scope = { applicationId: 'app-1', workspaceId: 'workspace-1' };
const room = { ...scope, groupId: 'room-1' };
const viewingPath = '/api/state/apps/app-1/workspaces/workspace-1/groups/room-1/viewing';
const ada: AuthSession = { clientId: 'ada', username: 'ada', sessionId: 'session', accessToken: 'token', expiresAtEpochMs: 9_999_999_999_999 };
const requestIds = expect.stringMatching(new RegExp(`^${viewingPath}/requests/[\\w-]{20,}$`));

/** The server's side: two players are in the room and the other one has agreed. */
class StoredViewing {
    agreed = false;
    playerCount = 2;
    refuses = false;
    readonly requests: { readonly path: string; readonly body: string | null; }[] = [];

    readonly fetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
        this.requests.push({ path, body: init.body ? String(init.body) : null });
        if (init.method !== 'POST') {
            return Response.json(this.toView());
        }
        if (this.refuses) {
            return Response.json({ status: 'refused', code: 'not-present-player' });
        }
        this.agreed = JSON.parse(String(init.body)).action === 'agree';
        return Response.json({ status: this.agreed ? 'agreed' : 'withdrawn' });
    };

    toView() {
        const agreedCount = this.agreed ? 2 : 1;
        const open = agreedCount === this.playerCount;
        return { agreed: this.agreed, agreedCount, playerCount: this.playerCount, open, viewingId: open ? 'viewing-1' : null };
    }

    countReads(): number {
        return this.requests.filter(({ body }) => body === null).length;
    }
}

let stored: StoredViewing;
let push: ViewPushBrowser;
let snapshot: GroupSnapshot | undefined;
let viewing: RallarRoomViewing;

beforeEach(async () => {
    configureApiClient({ apiBaseUrl: '' });
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('navigator', { onLine: true });
    stored = new StoredViewing();
    vi.stubGlobal('fetch', stored.fetch);
    push = new ViewPushBrowser(() => ada);
    snapshot = createGroupSnapshotFixture({ ...room, sessionIds: ['ada', 'ben'] });
    viewing = new RallarRoomViewing({
        messages: push.messages,
        ws: push.ws,
        session: push.session,
        auth: { onChange: () => () => undefined },
        rooms: { ...push.rooms, session: () => ({ snapshot: () => snapshot }) }
    }, room);
    await viewing.start();
});
afterEach(() => {
    viewing.stop();
    vi.unstubAllGlobals();
});

function notify(groupId: string): void {
    const message: ALMessage = newALBroadcastMessage({
        createdAtEpochMs: 1,
        senderId: 'server',
        route: newALRoute(AppTopics.viewInvalidated, 'change', 'all'),
        scope: 'all',
        typeId: AppTopics.viewInvalidated,
        resource: { version: 1, resource: 'room-viewing', scope, groupId, principalId: 'ada', changeId: 'change' }
    });
    push.deliver({ ...message, targets: { mode: 'broadcast', scope: 'principal', principalRef: { ...scope, principalId: 'ada' } } });
}

function showRoom(next: GroupSnapshot): void {
    snapshot = next;
    push.showRoom(next);
}

async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 10));
}

it('agrees and withdraws for this player and shows what the server says afterwards', async () => {
    expect(viewing.getState()).toMatchObject({ view: { agreed: false, open: false, viewingId: null }, busy: false, error: null });
    await viewing.agree();
    expect(viewing.getState()).toMatchObject({ view: { agreed: true, open: true, viewingId: 'viewing-1' }, busy: false, error: null });
    await viewing.withdraw();
    expect(viewing.getState()).toMatchObject({ view: { agreed: false, open: false, viewingId: null }, busy: false, error: null });
    expect(stored.requests.filter(({ body }) => body !== null)).toEqual([
        { path: requestIds, body: '{"action":"agree"}' },
        { path: requestIds, body: '{"action":"withdraw"}' }
    ]);
});

it('says why a player who is not in the room cannot decide', async () => {
    stored.refuses = true;
    await viewing.agree();
    expect(viewing.getState()).toMatchObject({ view: { agreed: false }, error: expect.stringContaining('in the room') });
});

it('reads again on a notice of its own room and after a reconnect', async () => {
    stored.agreed = true;
    notify('room-2');
    await settle();
    expect(stored.countReads()).toBe(1);
    notify(room.groupId);
    await vi.waitFor(() => expect(viewing.getState().view?.open).toBe(true));
    stored.agreed = false;
    push.returnTo(room);
    await vi.waitFor(() => expect(viewing.getState().view?.open).toBe(false));
});

it('reads again when a player comes, goes or becomes a spectator, and not for another change of the room', async () => {
    await viewing.agree();
    const both = snapshot!;
    const withCy = createGroupSnapshotFixture({ ...room, sessionIds: ['ada', 'ben', 'cy'] });
    stored.playerCount = 3;
    showRoom(withCy);
    await vi.waitFor(() => expect(viewing.getState().view).toMatchObject({ open: false, playerCount: 3 }));

    const { length } = stored.requests;
    showRoom({ ...withCy, group: { ...withCy.group, displayName: 'Another name' } });
    await settle();
    expect(stored.requests).toHaveLength(length);

    stored.playerCount = 2;
    showRoom({ ...withCy, members: withCy.members.map((member) => member.principalId === 'cy' ? { ...member, role: 'spectator' } as GroupMember : member) });
    await vi.waitFor(() => expect(viewing.getState().view).toMatchObject({ open: true }));
    stored.playerCount = 3;
    showRoom(withCy);
    await vi.waitFor(() => expect(viewing.getState().view).toMatchObject({ open: false }));
    stored.playerCount = 2;
    showRoom(both);
    await vi.waitFor(() => expect(viewing.getState().view).toMatchObject({ open: true }));
});

it('shows nothing and asks nothing once it is stopped', async () => {
    viewing.stop();
    const { length } = stored.requests;
    notify(room.groupId);
    showRoom(createGroupSnapshotFixture({ ...room, sessionIds: ['ada'] }));
    await settle();
    expect(stored.requests).toHaveLength(length);
    expect(viewing.getState().view).toBeNull();
});
