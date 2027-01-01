// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { FourInARowBoard } from '../../src/four-in-a-row/four-in-a-row-board.tsx';
import { FourInARowGame } from '../../src/four-in-a-row/four-in-a-row-game.tsx';
import type { Position } from '../../src/four-in-a-row/four-in-a-row.ts';
import { LocalNavigation, LocalPath } from '../../src/local/local-navigation.ts';

it('keeps full columns, drop targets and the winning line together on the opposite face', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: number[] = [];
    const position: Position = {
        columns: [[0, 1, 0, 1, 0, 1], [1, 1, 1], [], [0], [], [], [0, 0, 0]],
        side: 1
    };
    function show(rack: Position) {
        flushSync(() =>
            root.render(
                <FourInARowBoard
                    position={rack}
                    seat={rack.side}
                    orientation={1}
                    disabled={!!rack.result}
                    ended={!!rack.result}
                    onTurn={(column) => turns.push(column)}
                />
            )
        );
        return Array.from(board.querySelectorAll('button'));
    }

    const columns = show(position);
    expect(columns.map((column) => column.textContent)).toEqual(['7', '6', '5', '4', '3', '2', '1']);
    expect(columns[6].disabled).toBe(true);
    columns[6].click();
    columns[5].click();
    expect(turns).toEqual([1]);

    const finished = show({
        columns: position.columns.with(1, [1, 1, 1, 1]),
        side: 0,
        result: { winner: 1, reason: 'Four in a row' }
    });
    expect(finished.every((column) => column.disabled)).toBe(true);
    expect(finished[5].querySelectorAll('.winning')).toHaveLength(4);
    expect(finished[5].getAttribute('aria-label')).toBe('Column 2 Gold, Gold, Gold, Gold');
});

it('keeps the rack facing the last player when a winning drop ends pass and play', ({ onTestFinished }) => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    onTestFinished(() => {
        root.unmount();
        container.remove();
    });
    const navigation = new LocalNavigation(window, () => {});
    navigation.setup();
    const game = { name: 'Four in a Row', image: '/four.webp', duration: '5 min' };
    flushSync(() =>
        root.render(
            <LocalPath.Provider value={navigation}>
                <FourInARowGame game={game} leave={navigation.library} friend={() => {}} />
            </LocalPath.Provider>
        )
    );

    function click(label: string) {
        const button = Array.from(container.querySelectorAll('button')).find((button) => button.textContent?.startsWith(label));
        if (!button) {
            throw new Error('Missing ' + label);
        }
        flushSync(() => button.click());
    }

    click('Pass and play');
    flushSync(() => container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
    click('Start game');
    const firstColumn = () => container.querySelector('[aria-label^="Column "]')?.textContent;
    for (const column of ['1', '2', '1', '2', '1', '2']) {
        click(column);
        click('Ready');
        expect(firstColumn()).toBe(column === '1' ? '7' : '1');
    }
    click('1');
    expect(container.querySelector('[role=status]')?.textContent).toContain('Player 1 won');
    expect(firstColumn()).toBe('1');
});
