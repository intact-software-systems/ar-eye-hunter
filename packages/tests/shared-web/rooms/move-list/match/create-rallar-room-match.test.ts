import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { createRallarRoomMatch } from '@shared-web/browser/rooms/move-list/rallar-room-match.ts';
import type { RallarRoomMoveList } from '@shared-web/browser/rooms/move-list/rallar-room-move-list.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { afterEach, expect, it, vi } from 'vitest';

import { COURT_MATCH_ID, toCourtRoomSnapshot } from '../../../../shared/to-court-room-snapshot.ts';
import { ViewPushBrowser } from '../../../api/view-push-browser.ts';
import { createGroupSnapshotFixture } from '../../../authoritative-group-fixtures.ts';

const room = { applicationId: 'games', workspaceId: 'default', groupId: 'court' };
const ada: AuthSession = { clientId: 'ada', username: 'ada', sessionId: 'ada', accessToken: 'token', expiresAtEpochMs: 9_999_999_999_999 };
const court = toCourtRoomSnapshot(createGroupSnapshotFixture({ ...room, sessionIds: ['ada', 'ben'] }));

afterEach(() => vi.unstubAllGlobals());

it('plays over the room’s list on the server', async () => {
    configureApiClient({ apiBaseUrl: '' });
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('navigator', { onLine: true });
    const list = {
        listId: COURT_MATCH_ID,
        rulesId: 'rules@1',
        seats: [{ seat: 1, principalId: 'ada' }, { seat: 2, principalId: 'ben' }],
        openedAtEpochMs: 1,
        lastNumber: 0,
        result: null
    };
    const bodies: object[] = [];
    vi.stubGlobal('fetch', async (_path: string, init?: RequestInit) => {
        if (init?.method === 'POST') {
            bodies.push(JSON.parse(String(init.body)));
            browser.returnTo(room);
            return Response.json({ status: 'opened', list });
        }
        return Response.json({ list: bodies.length > 0 ? list : null, moves: [] });
    });
    const browser = new ViewPushBrowser(() => ada);
    const match = createRallarRoomMatch(toRallar(browser), room, {
        place: 'server',
        matchId: COURT_MATCH_ID,
        rulesId: 'rules@1',
        computeRanks: () => null
    });
    await vi.waitFor(() => expect(match.getView()).toMatchObject({ status: 'playing', isConnected: true, isFull: true, seat: 1 }));
    match.close();
    expect(bodies).toEqual([{ action: 'open', listId: COURT_MATCH_ID, rulesId: 'rules@1', playerCount: 2 }]);
});

function toRallar({ messages, rooms, ws }: ViewPushBrowser): RallarRoomMoveList.Browser {
    const fake = {
        session: () => ada,
        auth: { onChange: () => () => {} },
        deadlineAfter: (ms: number) => 1_000 + ms,
        messages,
        ws: { ...ws, status: () => ({ isOpen: true }) },
        rooms: { ...rooms, onChange: () => () => {}, session: () => ({ snapshot: () => court }) }
    };
    return fake as object as RallarRoomMoveList.Browser;
}
