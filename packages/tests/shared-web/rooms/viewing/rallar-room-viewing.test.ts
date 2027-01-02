import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
    withdrawalCount = 0;
    subjectId: string | null = 'match-1';
    refusal: string | null = null;
    /** Runs after a change is committed and before its answer goes out. */
    beforeAnswer: () => Promise<void> = async () => undefined;
    readonly requests: { readonly path: string; readonly body: string | null; }[] = [];

    readonly fetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
        this.requests.push({ path, body: init.body ? String(init.body) : null });
        if (init.method !== 'POST') {
            return Response.json(this.toView());
        }
        if (this.refusal) {
            return Response.json({ status: 'refused', code: this.refusal });
        }
        const change = JSON.parse(String(init.body));
        this.agreed = change.action === 'agree';
        this.withdrawalCount += change.action === 'withdraw' ? 1 : 0;
        this.subjectId = change.subjectId ?? this.subjectId;
        await Promise.race([this.beforeAnswer(), rejectOnAbort(init.signal!)]);
        return Response.json({ status: change.action === 'agree' ? 'agreed' : 'withdrawn' });
    };

    toView() {
        const agreedCount = this.agreed ? 2 : 1;
        const open = agreedCount === this.playerCount;
        return {
            subjectId: this.subjectId,
            agreed: this.agreed,
            agreedCount,
            playerCount: this.playerCount,
            open,
            viewingId: open ? 'viewing-1' : null,
            choiceToken: `token-${this.withdrawalCount}`
        };
    }

    readChanges(): readonly object[] {
        return this.requests.flatMap(({ body }) => body === null ? [] : [JSON.parse(body)]);
    }

    countReads(): number {
        return this.requests.filter(({ body }) => body === null).length;
    }
}

/** As the browser does with a request that its page gives up. */
function rejectOnAbort(signal: AbortSignal): Promise<never> {
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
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
    vi.useRealTimers();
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
    await viewing.agree('match-1');
    expect(viewing.getState()).toMatchObject({ view: { agreed: true, open: true, viewingId: 'viewing-1' }, busy: false, error: null });
    await viewing.withdraw();
    expect(viewing.getState()).toMatchObject({ view: { agreed: false, open: false, viewingId: null }, busy: false, error: null });
    expect(stored.requests.filter(({ body }) => body !== null)).toEqual([
        { path: requestIds, body: '{"action":"agree","subjectId":"match-1","replaces":"match-1","choiceToken":"token-0"}' },
        { path: requestIds, body: '{"action":"withdraw"}' }
    ]);
});

it.each([
    ['not-present-player', 'in the room'],
    ['stale-choice', 'decide again'],
    ['stale-subject', 'something else']
])('says why the server refused with %s', async (refusal, text) => {
    stored.refusal = refusal;
    await viewing.agree('match-1');
    expect(viewing.getState()).toMatchObject({ view: { agreed: false }, error: expect.stringContaining(text) });
});

it('names the subject it saw when it agrees to another one', async () => {
    await viewing.agree('match-2');
    expect(stored.readChanges()).toEqual([{ action: 'agree', subjectId: 'match-2', replaces: 'match-1', choiceToken: 'token-0' }]);
    expect(viewing.getState().view).toMatchObject({ subjectId: 'match-2', agreed: true });
});

it('carries the token it read last', async () => {
    await viewing.withdraw();
    await viewing.agree('match-1');
    expect(stored.readChanges().at(-1)).toMatchObject({ action: 'agree', choiceToken: 'token-1' });
});

it('only reads when it has no view yet', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('connection lost')));
    await viewing.refresh();
    expect(viewing.getState().view).toBeNull();
    vi.stubGlobal('fetch', stored.fetch);
    await viewing.agree('match-1');
    expect(stored.readChanges()).toEqual([]);
    expect(viewing.getState()).toMatchObject({ view: { agreed: false }, error: null });
});

it('sends no second agreement while one is on its way', async () => {
    const answer = Promise.withResolvers<void>();
    stored.beforeAnswer = () => answer.promise;
    const agreeing = viewing.agree('match-1');
    await viewing.agree('match-1');
    answer.resolve();
    await agreeing;
    expect(stored.readChanges()).toHaveLength(1);
    expect(viewing.getState()).toMatchObject({ view: { agreed: true }, busy: false, error: null });
});

it.each(['agree', 'withdraw'])('agrees again after the answer to %s was lost', async (lost) => {
    stored.beforeAnswer = () => Promise.reject(new TypeError('connection lost'));
    await (lost === 'agree' ? viewing.agree('match-1') : viewing.withdraw());
    stored.beforeAnswer = async () => undefined;
    notify(room.groupId);
    await settle();
    await viewing.agree('match-1');
    expect(stored.readChanges().at(-1)).toMatchObject({ action: 'agree', choiceToken: `token-${stored.withdrawalCount}` });
    expect(viewing.getState()).toMatchObject({ view: { agreed: true }, retryPending: false, error: null });
});

describe('a withdrawal while an agreement is not settled', () => {
    const agreement = { action: 'agree', subjectId: 'match-1', replaces: 'match-1', choiceToken: 'token-0' };

    it('is sent when the agreement was committed and its answer was lost', async () => {
        stored.beforeAnswer = () => Promise.reject(new TypeError('connection lost'));
        await viewing.agree('match-1');
        expect(viewing.getState()).toMatchObject({ retryPending: true, busy: false });
        stored.beforeAnswer = async () => undefined;
        await viewing.withdraw();
        expect(stored.readChanges()).toEqual([agreement, { action: 'withdraw' }]);
        expect(viewing.getState()).toMatchObject({ view: { agreed: false }, retryPending: false, error: null });
    });

    it('is sent at once while the agreement is still on its way', async () => {
        stored.beforeAnswer = () => new Promise(() => {});
        const agreeing = viewing.agree('match-1');
        stored.beforeAnswer = async () => undefined;
        await Promise.all([agreeing, viewing.withdraw()]);
        expect(stored.readChanges()).toEqual([agreement, { action: 'withdraw' }]);
        expect(viewing.getState()).toMatchObject({ view: { agreed: false }, busy: false, retryPending: false, error: null });
    });

    it('can be tried again when its own answer is lost', async () => {
        stored.beforeAnswer = () => Promise.reject(new TypeError('connection lost'));
        await viewing.withdraw();
        expect(viewing.getState()).toMatchObject({ retryPending: true, error: expect.any(String) });
        stored.beforeAnswer = async () => undefined;
        await viewing.withdraw();
        expect(stored.readChanges()).toEqual([{ action: 'withdraw' }, { action: 'withdraw' }]);
        expect(viewing.getState()).toMatchObject({ retryPending: false, error: null });
    });

    it('says that it was not sent when the page has left the room', async () => {
        stored.beforeAnswer = () => new Promise(() => {});
        void viewing.agree('match-1');
        viewing.stop();
        await viewing.withdraw();
        expect(stored.readChanges()).toEqual([agreement]);
        expect(viewing.getState().error).toContain('not withdrawn');
    });
});

it.each(['agree', 'withdraw'] as const)('gives up waiting for an answer to %s after ten seconds', async (action) => {
    vi.useFakeTimers();
    stored.beforeAnswer = () => new Promise(() => {});
    const deciding = action === 'agree' ? viewing.agree('match-1') : viewing.withdraw();
    await vi.advanceTimersByTimeAsync(9_900);
    expect(viewing.getState()).toMatchObject({ busy: true, retryPending: false });
    await vi.advanceTimersByTimeAsync(200);
    expect(viewing.getState()).toMatchObject({ busy: false, retryPending: true, error: expect.any(String) });
    await deciding;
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
    await viewing.agree('match-1');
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
