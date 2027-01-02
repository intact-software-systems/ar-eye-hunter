// @vitest-environment happy-dom
import type { ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Scene } from 'three';
import {
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { GoBoard } from '../../src/go/go-board.tsx';
import { definitionFor } from '../../src/go/go.ts';
import { MorrisBoard } from '../../src/morris/morris-board.tsx';
import { morris } from '../../src/morris/morris.ts';
import { ReversiBoard } from '../../src/reversi/reversi-board.tsx';
import { reversi } from '../../src/reversi/reversi.ts';

const rendered = vi.hoisted(() => new WeakMap<HTMLCanvasElement, Scene>());

vi.mock('three', async (importOriginal) => ({
    ...await importOriginal<typeof import('three')>(),
    WebGLRenderer: class {
        readonly domElement: HTMLCanvasElement;

        constructor({ canvas }: { canvas: HTMLCanvasElement; }) {
            this.domElement = canvas;
        }

        render(scene: Scene) {
            rendered.set(this.domElement, scene);
        }

        setSize() {}
        dispose() {}
        forceContextLoss() {}
    }
}));

const go = definitionFor('go').rules(2);
const props = { disabled: false, ended: false, onTurn: () => {} };

it.each([
    {
        move: 'Reversi e6',
        initial: <ReversiBoard {...props} position={reversi.initial()} seat={0} />,
        play: (orientation: 0 | 1) => <ReversiBoard {...props} position={reversi.apply(reversi.initial(), 'e6').right!} seat={1} orientation={orientation} />
    },
    {
        move: 'Morris a7',
        initial: <MorrisBoard {...props} position={morris.initial()} seat={0} />,
        play: (orientation: 0 | 1) => (
            <MorrisBoard {...props} position={morris.apply(morris.initial(), { from: null, to: 0, remove: null }).right!} seat={1} orientation={orientation} />
        )
    },
    {
        move: 'Go A9',
        initial: <GoBoard {...props} position={go.initial()} seat={0} />,
        play: (orientation: 0 | 1) => <GoBoard {...props} position={go.apply(go.initial(), 0).right!} seat={1} orientation={orientation} />
    }
])('animates $move and keeps pieces settled when turning the board', async ({ initial, play }) => {
    const board = document.createElement('div');
    const root = createRoot(board);
    vi.useFakeTimers({ toFake: ['performance', 'requestAnimationFrame', 'cancelAnimationFrame'] });
    onTestFinished(() => {
        root.unmount();
        vi.useRealTimers();
    });
    const show = (element: ReactElement) => flushSync(() => root.render(element));
    show(initial);
    const canvas = board.querySelector('canvas')!;
    Object.defineProperties(canvas, { clientWidth: { value: 400 }, clientHeight: { value: 400 } });
    await vi.waitFor(() => expect(canvas.hidden).toBe(false), { timeout: 5000 });

    function poses() {
        return rendered.get(canvas)!.children
            .filter((piece) => piece.visible && (piece.type === 'Group' || piece.type === 'Mesh'))
            .map((piece) => [piece.rotation.x, piece.scale.x])
            .sort();
    }

    show(play(0));
    vi.advanceTimersByTime(80);
    const moving = poses();
    vi.advanceTimersByTime(500);
    const settled = poses();
    expect(moving).not.toEqual(settled);
    show(play(1));
    vi.advanceTimersByTime(80);
    expect(poses()).toEqual(settled);
});
