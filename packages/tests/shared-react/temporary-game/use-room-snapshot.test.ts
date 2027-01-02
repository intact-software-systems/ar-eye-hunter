// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { useRoomSnapshot } from '@shared-react/temporary-game/use-room-snapshot.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';

import { createWatchedRoom } from '../../shared-web/rooms/move-list/match/simulated-match-list.ts';

const page = vi.hoisted(() => ({ rallar: {} }));
vi.mock('@shared-web/browser/rallar.ts', () => page);

afterEach(() => vi.unstubAllGlobals());

function Room({ roomRef }: { readonly roomRef: GroupRef; }) {
    return createElement('p', null, useRoomSnapshot(roomRef)?.members.length ?? 'unknown');
}

it('keeps the room through the loss of its snapshot, and never shows another room’s', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const room = createWatchedRoom(['ada', 'ben'], 6);
    const snapshots = new Map<string, GroupSnapshot>([[room.group.groupId, room]]);
    const listeners = new Set<() => void>();
    Object.assign(page.rallar, {
        rooms: {
            session: ({ groupId }: GroupRef) => ({ snapshot: () => snapshots.get(groupId) }),
            onChange: (listener: () => void) => {
                listeners.add(listener);
                listener();
                return () => listeners.delete(listener);
            }
        }
    });
    const container = document.createElement('div');
    const root = createRoot(container);
    const show = (groupId: string) => act(async () => root.render(createElement(Room, { roomRef: { ...room.group, groupId } })));
    const change = () => act(async () => listeners.forEach((listener) => listener()));

    await show('court');
    expect(container.textContent).toBe('3');
    snapshots.clear();
    await change();
    expect(container.textContent).toBe('3');
    snapshots.set('court', { ...room, members: room.members.slice(1) });
    await change();
    expect(container.textContent).toBe('2');
    await show('other');
    expect(container.textContent).toBe('unknown');
    snapshots.set('other', { ...room, group: { ...room.group, groupId: 'other' }, members: [] });
    await change();
    expect(container.textContent).toBe('0');
    await act(async () => root.unmount());
    expect(listeners.size).toBe(0);
});
