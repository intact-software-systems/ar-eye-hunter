// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { toTemporaryGameLink } from '@shared-react/temporary-game/temporary-game-link.ts';

import { beaconRoomName } from '../../../apps/rallar-party/beacon-protocol.ts';
import { beaconScope } from '../../../apps/rallar-party/public-description.ts';
import BeaconEntry from '../../../apps/rallar-party/src/beacon-entry.tsx';

const roomRef = { ...beaconScope, groupId: 'shore' };
const container = document.createElement('div');
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    document.body.append(container);
    root = createRoot(container);
});

afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

it('shows the actual Japanese input mode in a private invitation before joining', async () => {
    const url = toTemporaryGameLink(location.href, roomRef, { kind: 'join', secret: 'ab'.repeat(32) });
    history.replaceState(null, '', url);
    vi.stubGlobal('fetch', async () => Response.json({ displayName: beaconRoomName('ja-kana'), capacity: 6, availableSeats: 4 }));
    await act(async () => root.render(createElement(BeaconEntry)));
    expect(container.textContent).toContain('Beacon Dash · 日本語 · かな');
    expect(container.textContent).not.toContain('ja-kana');
});
