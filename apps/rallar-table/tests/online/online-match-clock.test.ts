import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';
import { createRallarGameMatch } from '@shared-web/game/mod.ts';

import { OnlineTable } from '../../src/online/online-table.ts';
import {
    isCell,
    isPlacement,
    placement
} from '../placement.ts';

vi.mock('@shared-web/game/mod.ts', async (importOriginal) => ({
    ...await importOriginal<typeof import('@shared-web/game/mod.ts')>(),
    createRallarGameMatch: vi.fn(() => ({ stop: () => {} }))
}));

afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
});

it('keeps online match time aligned to the server when the device clock is wrong and the connection drops', () => {
    vi.useFakeTimers({ now: 1_000 });
    vi.spyOn(rallar, 'session').mockReturnValue(undefined);
    const server = vi.spyOn(rallar, 'deadlineAfter').mockReturnValue(90_000);
    const table = new OnlineTable({
        room: {
            roomRef: { applicationId: 'table', workspaceId: 'default', groupId: 'room' },
            snapshot: () => undefined
        },
        rules: placement,
        isPosition: isPlacement,
        isAction: isCell,
        changed: () => {}
    });
    try {
        const [match] = vi.mocked(createRallarGameMatch).mock.calls[0];
        expect(match.nowEpochMs()).toBe(90_000);
        server.mockReturnValue(undefined);
        vi.setSystemTime(250_000);
        vi.advanceTimersByTime(500);
        expect(match.nowEpochMs()).toBe(90_500);
    }
    finally {
        table.stop();
    }
});
