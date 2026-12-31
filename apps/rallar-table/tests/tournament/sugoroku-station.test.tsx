// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { SugorokuBoard } from '../../src/sugoroku/sugoroku-board.tsx';
import type { AssignmentView, CupCommand } from '../../src/tournament/cup.ts';
import { GameBoard } from '../../src/tournament/game-board.tsx';

it('sends the restored route once from the acting seat at a shared station', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const submitted: CupCommand[] = [];
    const assignment: AssignmentView = {
        slot: 2,
        attempt: 2,
        allowed: [0, 1],
        players: [2, 1],
        ready: [0, 1],
        station: 1,
        table: 1,
        physical: null,
        view: {
            game: 'sugoroku',
            seat: 0,
            ready: 2,
            paused: false,
            interrupted: false,
            match: {
                id: '11/2/2',
                revision: 1,
                history: ['Red rolled 2'],
                position: { side: 0, stops: [0, 0], resting: [false, false], die: 2, choosing: true, last: undefined }
            }
        }
    };
    flushSync(() => root.render(<GameBoard assignment={assignment} labels={['Ada', 'Bea']} submit={(command) => submitted.push(command)} />));
    const ridge = Array.from(board.querySelectorAll('button')).find((button) => button.textContent?.includes('Ridge'))!;
    expect(ridge.textContent).toContain('detour to 1');
    ridge.click();
    expect(submitted).toEqual([{ type: 'turn', slot: 2, attempt: 2, id: '11/2/2', revision: 1, seat: 0, action: 'ridge' }]);
});

it('does not spend the second click of a double roll on the newly displayed route', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const submissions: string[] = [];
    const pending = { side: 0, stops: [0, 0], resting: [false, false], die: 2, choosing: true, last: undefined };
    flushSync(() => root.render(<SugorokuBoard position={pending} seat={0} disabled={false} ended={false} onTurn={(action) => submissions.push(action)} />));
    const river = Array.from(board.querySelectorAll('button')).find((button) => button.textContent?.includes('River'))!;
    river.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(submissions).toEqual([]);
    river.click();
    expect(submissions).toEqual(['river']);
});
