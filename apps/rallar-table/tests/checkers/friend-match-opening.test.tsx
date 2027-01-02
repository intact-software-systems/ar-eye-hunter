// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { computeRoomMoveListChange } from '@shared/api/room-move-lists/compute-room-move-list-change.ts';
import { decodeRoomMoveListChange, type RoomMoveListChange } from '@shared/api/room-move-lists/room-move-list-change.ts';
import { toRoomMoveList, type RoomMoveListRecord } from '@shared/api/room-move-lists/room-move-list-record.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';
import { ViewPushBrowser } from '../../../../packages/tests/shared-web/api/view-push-browser.ts';
import { createGroupSnapshotFixture } from '../../../../packages/tests/shared-web/authoritative-group-fixtures.ts';

import { catalogue } from '../../src/catalogue.ts';
import { FriendMatch } from '../../src/checkers/friend-match.tsx';
import type { TableRoom } from '../../src/table-room.ts';

const roomRef = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'table' };
const ada: AuthSession = { clientId: 'ada', username: 'ada', sessionId: 'ada', accessToken: 'token', expiresAtEpochMs: 9_999_999_999_999 };
const fixture = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['ada', 'ben'] });
const both: GroupSnapshot = { ...fixture, group: { ...fixture.group, maxMembers: 2 } };
const withoutBen: GroupSnapshot = { ...both, activeSessions: both.activeSessions.filter(({ principalId }) => principalId !== 'ben') };

const page = vi.hoisted(() => ({ rallar: {} }));
vi.mock('@shared-web/browser/rallar.ts', async (original) => ({ ...await original<object>(), ...page }));

afterEach(() => vi.unstubAllGlobals());

/** The table's list as the server keeps it, which decides by its own rule and sees who is there before the page does. */
class TableServer {
    present = withoutBen;
    record: RoomMoveListRecord | null = null;
    readonly moves: RoomMoveList.Move[] = [];
    readonly changes: RoomMoveListChange[] = [];

    readonly answer = async (_url: string, init?: RequestInit): Promise<Response> => {
        if (init?.method !== 'POST') {
            return Response.json({ list: this.record && toRoomMoveList(this.record), moves: this.moves });
        }
        const change = decodeRoomMoveListChange(JSON.parse(String(init.body)));
        this.changes.push(change);
        const { outcome, write } = computeRoomMoveListChange(
            { snapshot: this.present, nowEpochMs: 1_000, list: this.record, hidden: null },
            { roomRef, principalId: 'ada', sessionId: 'ada' },
            change
        );
        this.record = write?.list ?? this.record;
        if (outcome.status === 'appended') {
            this.moves.push(outcome.move);
        }
        return Response.json(outcome);
    };
}

it('opens no board for one player when the friend leaves at that moment, then plays and alerts the friend', async () => {
    const server = new TableServer();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('fetch', server.answer);
    configureApiClient({ apiBaseUrl: '' });
    const browser = new ViewPushBrowser(() => ada);
    const session = { roomRef, snapshot: () => both };
    Object.assign(page.rallar, {
        session: () => ada,
        auth: { onChange: () => () => {} },
        deadlineAfter: (ms: number) => 1_000 + ms,
        messages: browser.messages,
        ws: { ...browser.ws, status: () => ({ isOpen: true }) },
        rooms: { ...browser.rooms, session: () => session }
    });
    const table: TableRoom = { game: catalogue[0], room: session as object as TableRoom['room'], count: 2, creator: true };
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(<FriendMatch table={table} leave={() => {}} endTable={async () => {}} onEnd={() => {}} signedOut={() => {}} />));
    const press = (label: string) => act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label^="${label}"]`)!.click());

    await vi.waitFor(() => expect(server.changes).toHaveLength(1));
    expect(server.changes[0]).toMatchObject({ action: 'open', rulesId: 'checkers-friends.v1', seatCount: 2 });
    expect(server.record).toBeNull();
    expect(container.textContent).toContain('Setting up the board…');

    server.present = both;
    await vi.waitFor(() => expect(container.textContent).toContain('Your turn'), { timeout: 10_000 });
    expect(server.record?.seats).toEqual([{ seat: 1, principalId: 'ada' }, { seat: 2, principalId: 'ben' }]);

    await press('a3 ');
    await press('b4 ');
    await vi.waitFor(() => expect(server.moves).toHaveLength(1));
    expect(server.changes.at(-1)).toMatchObject({ action: 'append', value: { path: ['a3', 'b4'] }, alertSeats: [2] });
    await act(async () => root.unmount());
}, 20_000);
