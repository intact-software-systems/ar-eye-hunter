// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { BattleshipBoard } from '../../src/battleship/battleship-board.tsx';
import * as Battleship from '../../src/battleship/battleship.ts';
import { DominoesBoard } from '../../src/dominoes/dominoes-board.tsx';
import * as Dominoes from '../../src/dominoes/dominoes.ts';
import { FestivalFacesBoard } from '../../src/festival-faces/festival-faces-board.tsx';
import * as FestivalFaces from '../../src/festival-faces/festival-faces.ts';
import { LocalNavigation } from '../../src/local/local-navigation.ts';
import { PassAndPlay } from '../../src/local/pass-and-play.tsx';

const active = { seat: 1, disabled: false, ended: false } as const;

it('aligns both axes and previously marked shots with Gold’s firing coordinates', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: Battleship.Action[] = [];
    const position: Battleship.View = {
        side: 1,
        settingUp: false,
        fleet: [0, 5, 10, 13, 16],
        shots: [{ cell: 99, mark: 'Hit' }],
        incoming: []
    };
    for (const orientation of [0, 1] as const) {
        flushSync(() =>
            root.render(
                <BattleshipBoard {...active} orientation={orientation} position={position} onTurn={(turn) => turns.push(turn)} />
            )
        );
        const cells = board.querySelectorAll<HTMLButtonElement>('button[aria-label]');
        expect(cells[0].getAttribute('aria-label')).toBe(orientation ? 'J10 Hit' : 'Fire A1');
        expect(cells[0].disabled).toBe(Boolean(orientation));
        expect(board.querySelector('span')?.textContent).toBe(orientation ? '10' : '1');
        expect(board.querySelectorAll('span')[10].textContent).toBe(orientation ? 'J' : 'A');
        cells[1].click();
    }
    expect(turns).toEqual([1, 98]);
});

it('uses the same rotated coordinates to remember, reconstruct and submit a mask', ({ onTestFinished }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    onTestFinished(() => root.unmount());
    const turns: FestivalFaces.Action[] = [];
    const show = (preview: FestivalFaces.Mask | undefined) => {
        const position = { side: 1, scores: [0, 0], comparisons: [], preview, placing: !preview };
        flushSync(() =>
            root.render(
                <FestivalFacesBoard {...active} orientation={1} position={position} onTurn={(turn) => turns.push(turn)} />
            )
        );
    };
    show([24, 23, 22, 21, 20]);
    expect(board.querySelector('[aria-label="Mask preview"]')?.firstElementChild?.textContent).toBe('E5Eye');
    show(undefined);
    const cells = board.querySelectorAll<HTMLButtonElement>('[aria-label="Your mask"] button');
    for (let index = 0; index < 5; index++) {
        flushSync(() => cells[index].click());
    }
    expect(cells[4].getAttribute('aria-label')).toBe('A5 · Crown');
    Array.from(board.querySelectorAll('button')).find((button) => button.textContent === 'Submit mask')!.click();
    expect(turns).toEqual([[24, 23, 22, 21, 20]]);
});

for (const [button, end] of [['Play left', 'right'], ['Play right', 'left']] as const) {
    it(button + ' extends the matching end on Ivory’s reversed chain', ({ onTestFinished }) => {
        const board = document.createElement('div');
        const root = createRoot(board);
        onTestFinished(() => root.unmount());
        const turns: Dominoes.Action[] = [];
        const position: Dominoes.View = {
            side: 1,
            chain: [[1, 3], [3, 5]],
            hand: [[1, 5], [2, 5]],
            opponentCount: 3,
            stockCount: 0
        };
        flushSync(() =>
            root.render(
                <DominoesBoard {...active} orientation={1} position={position} onTurn={(turn) => turns.push(turn)} />
            )
        );
        expect(board.textContent).toContain('Left · 5');
        expect(board.textContent).toContain('Right · 1');
        expect(Array.from(board.querySelectorAll('[role="img"]'), (tile) => tile.getAttribute('aria-label'))).toEqual(['5–3', '3–1']);
        flushSync(() => board.querySelector<HTMLButtonElement>('[aria-label="Tile 1–5"]')!.click());
        Array.from(board.querySelectorAll('button')).find((choice) => choice.textContent === button)!.click();
        expect(turns).toEqual([[0, end]]);
    });
}

for (
    const [hand, stockCount, button, action] of [
        [[[2, 5]], 1, 'Tile 2–5', [0, 'right']],
        [[[2, 4]], 1, 'Draw tile', 'draw'],
        [[[2, 4]], 0, 'Pass', 'pass']
    ] as const
) {
    it(button + ' needs no end choice when turned', ({ onTestFinished }) => {
        const board = document.createElement('div');
        const root = createRoot(board);
        onTestFinished(() => root.unmount());
        const turns: Dominoes.Action[] = [];
        const position: Dominoes.View = { side: 1, chain: [[1, 5]], hand, opponentCount: 3, stockCount };
        flushSync(() =>
            root.render(
                <DominoesBoard {...active} orientation={1} position={position} onTurn={(turn) => turns.push(turn)} />
            )
        );
        Array.from(board.querySelectorAll('button')).find((choice) => (choice.getAttribute('aria-label') ?? choice.textContent) === button)!.click();
        expect(turns).toEqual([action]);
    });
}

it('resumes the rotated mask and selected feature only for the current private turn', ({ onTestFinished }) => {
    const table = document.createElement('div');
    document.body.append(table);
    const root = createRoot(table);
    onTestFinished(() => {
        root.unmount();
        table.remove();
    });
    const navigation = new LocalNavigation(window, () => {});
    navigation.setup();
    flushSync(() =>
        root.render(
            <PassAndPlay
                game={{ name: 'Festival Faces', image: '/festival-faces.svg', duration: '5 min' }}
                navigation={navigation}
                definition={FestivalFaces.festivalFaces}
                Board={FestivalFacesBoard}
            />
        )
    );
    function click(label: string) {
        const choice = Array.from(table.querySelectorAll('button')).find((button) => (button.getAttribute('aria-label') ?? button.textContent) === label);
        if (!choice) {
            throw new Error('Missing ' + label);
        }
        flushSync(() => choice.click());
    }
    click('Pass and play');
    flushSync(() => table.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    click('Start game →');
    click('Ready · Player 1');
    click('Hide mask');
    for (const cell of ['A1', 'B1', 'C1', 'D1', 'E1']) {
        click(cell);
    }
    click('Submit mask');
    click('Ready · Player 2');
    click('Hide mask');
    expect(table.querySelector('[aria-label="Your mask"] button')?.getAttribute('aria-label')).toBe('E5');
    expect(table.querySelector('[aria-label="A1 · Eye"]')).toBeNull();
    click('E5');
    click('Crown');
    window.dispatchEvent(new Event('pagehide'));
    expect(table.querySelector('[aria-label="Festival Faces board"]')).toBeNull();
    click('Ready · Player 2');
    expect(table.querySelector('[aria-label="Mask preview"]')).toBeNull();
    expect(table.querySelector('[aria-label="Your mask"] button')?.getAttribute('aria-label')).toBe('E5 · Eye');
    click('D5');
    expect(table.querySelector('[aria-label="D5 · Crown"]')).not.toBeNull();
    for (const cell of ['C5', 'B5', 'A5']) {
        click(cell);
    }
    click('Submit mask');
    click('Ready · Player 1');
    click('Hide mask');
    expect(table.querySelector('[aria-label="Your mask"] [aria-label*="·"]')).toBeNull();
});
