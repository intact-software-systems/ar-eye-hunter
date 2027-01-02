// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { BlackHoleBoard } from '../../src/black-hole/black-hole-board.tsx';
import { blackHole } from '../../src/black-hole/black-hole.ts';
import { HarborTilesBoard } from '../../src/harbor-tiles/harbor-tiles-board.tsx';
import { harborTiles } from '../../src/harbor-tiles/harbor-tiles.ts';

it('keeps the hole and its scoring neighbours together in Blue’s reading order', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const rules = blackHole.rules(2);
    let position = rules.initial();
    for (const cell of [0, 1, 2, 3, 10, 4, 5, 6, 7, 8, 9, 17, 12, 11, 15, 13, 14, 18, 19, 20]) {
        position = rules.apply(position, cell).right!;
    }
    flushSync(() =>
        root.render(
            <BlackHoleBoard
                position={position}
                seat={1}
                orientation={1}
                disabled
                ended
                onTurn={() => {
                    throw new Error('Finished game');
                }}
            />
        )
    );
    const buttons = Array.from(board.querySelectorAll('button'));
    expect(buttons.every((button) => button.disabled)).toBe(true);
    expect(buttons[4].getAttribute('aria-label')).toBe('F2 black hole');
    const counted = buttons.map((button) => button.getAttribute('aria-label')).filter((name) => name?.includes('counted'));
    expect(counted).toEqual([
        'F3 Blue 6 counted',
        'F1 Red 8 counted',
        'E2 Blue 7 counted',
        'E1 Red 3 counted'
    ]);
    expect(board.textContent).toContain('Around F2 · ● Red 11 · ■ Blue 13');
});

it('locks layout only while a Harbor Tiles placement is previewed', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const rules = harborTiles.rules(2);
    const position = rules.apply(rules.initial(), 'Pier 0° B1').right!;
    let pending = false;
    const turns: string[] = [];
    flushSync(() =>
        root.render(
            <HarborTilesBoard
                position={position}
                seat={1}
                orientation={1}
                disabled={false}
                ended={false}
                onActionPending={(value) => pending = value}
                onTurn={(turn) => turns.push(turn)}
            />
        )
    );
    const cells = board.querySelectorAll<HTMLButtonElement>('button[aria-label]');
    expect(cells[0].getAttribute('aria-label')).toBe('G7 Blue dock');
    expect(cells[3].getAttribute('aria-label')).toContain('D7 available');
    flushSync(() => cells[3].click());
    expect(pending).toBe(true);
    expect(cells[1].getAttribute('aria-label')).toBe('F7 preview');
    const rotate = Array.from(board.querySelectorAll('button')).find((button) => button.textContent === 'Rotate')!;
    flushSync(() => rotate.click());
    expect(pending).toBe(false);
    expect(cells[1].getAttribute('aria-label')).toBe('F7 water');
    expect(turns).toEqual([]);
});
