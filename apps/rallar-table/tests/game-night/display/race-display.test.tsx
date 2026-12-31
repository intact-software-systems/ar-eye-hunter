// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
    expect,
    it,
    vi
} from 'vitest';

import type { LiveDisplay } from '../../../src/game-night/display/display-view.ts';
import { Display } from '../../../src/game-night/display/display.tsx';
import type { RoundView } from '../../../src/game-night/round.ts';
import * as table from '../../../src/party/request-table.ts';

for (const game of ['stigespill-tactical', 'sugoroku'] as const) {
    it(game + ' keeps the accepted roll on the paired TV once when time expires during a choice', async () => {
        const round = { seat: null, ready: 2, paused: false, interrupted: false } as const;
        const match = {
            id: 'round',
            revision: 2,
            history: ['Red rolled 4'],
            result: { winner: 1, reason: 'Time expired' }
        } as const;
        const choice = { side: 0, die: 4, choosing: true, last: undefined } as const;
        const view: RoundView = game === 'stigespill-tactical'
            ? { ...round, game, match: { ...match, position: { ...choice, pawns: [[0, 0], [0, 0]] } } }
            : { ...round, game, match: { ...match, position: { ...choice, stops: [0, 0], resting: [false, false] } } };
        const display: LiveDisplay = {
            status: 'live',
            tournament: null,
            lobby: { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'night' },
            game,
            tables: [{ computer: false, view }],
            scores: { people: [], computer: [] },
            now: 30000
        };

        using exchange = vi.spyOn(table, 'exchangeTableMessage').mockResolvedValue(display);
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        const container = document.createElement('div');
        const root = createRoot(container);
        try {
            await act(async () => root.render(<Display station={false} />));
            expect(container.textContent).toContain('Blue won');
            expect(container.textContent).toContain('Time expired');
            expect(container.textContent?.match(/Red rolled 4/g) ?? []).toHaveLength(1);
            for (const button of Array.from(container.querySelectorAll('button'))) {
                expect(button.textContent).not.toMatch(/Roll die|Pawn|River|Ridge/);
            }
        }
        finally {
            await act(async () => root.unmount());
            vi.unstubAllGlobals();
        }
    });
}
