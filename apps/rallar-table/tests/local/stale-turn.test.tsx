// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { colours, fourInARow, type Position } from '../../src/four-in-a-row/four-in-a-row.ts';
import { LocalNavigation } from '../../src/local/local-navigation.ts';
import { PassAndPlay } from '../../src/local/pass-and-play.tsx';
import type { BoardProps } from '../../src/table-match.ts';

it('rejects delayed moves during handover, after Ready and across a rematch', ({ onTestFinished }) => {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    onTestFinished(() => {
        root.unmount();
        container.remove();
    });
    const moves: ((column: number) => void)[] = [];
    function Board({ onTurn }: BoardProps<Position, number>) {
        return <button onClick={() => moves.push(onTurn)}>Begin move</button>;
    }
    const navigation = new LocalNavigation(window, () => {});
    navigation.setup();
    const game = { name: 'Four in a Row', image: '', duration: '5 min' };
    flushSync(() =>
        root.render(
            <PassAndPlay
                game={game}
                navigation={navigation}
                definition={{
                    id: fourInARow.id,
                    counts: [2],
                    rules: () => fourInARow,
                    colours: () => colours,
                    view: (position) => position
                }}
                Board={Board}
            />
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
    click('Start game');
    for (const column of [0, 1, 0, 1, 0, 1, 0]) {
        click('Begin move');
        flushSync(() => moves.at(-1)!(column));
        if (moves.length < 7) {
            flushSync(() => moves[0](3));
            expect(container.querySelectorAll('li')).toHaveLength(moves.length);
            click('Ready');
            flushSync(() => moves[0](3));
            expect(container.querySelectorAll('li')).toHaveLength(moves.length);
        }
    }
    click('Rematch');
    flushSync(() => moves[0](3));
    expect(container.querySelectorAll('li')).toHaveLength(0);
    expect(container.querySelector('[role="status"]')?.textContent).toBe('Player 2’s turn');
});
