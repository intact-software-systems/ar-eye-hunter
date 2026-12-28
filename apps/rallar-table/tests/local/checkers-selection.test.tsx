// @vitest-environment happy-dom
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { CheckersBoard } from '../../src/checkers/checkers-board.tsx';
import { checkers } from '../../src/checkers/checkers.ts';

it('locks the layout during selection and releases it on cancellation', ({ onTestFinished }) => {
    const container = document.createElement('div');
    const root = createRoot(container);
    onTestFinished(() => root.unmount());
    let pending = false;
    flushSync(() =>
        root.render(
            <CheckersBoard
                position={checkers.initial()}
                seat={0}
                orientation={0}
                disabled={false}
                ended={false}
                onTurn={() => {
                    throw new Error('No move expected');
                }}
                onActionPending={(value) => {
                    pending = value;
                }}
            />
        )
    );
    const piece = container.querySelector<HTMLButtonElement>('[aria-label^="a3 "]')!;
    flushSync(() => piece.click());
    expect(pending).toBe(true);
    flushSync(() => piece.click());
    expect(pending).toBe(false);
    expect(container.querySelector('[aria-label="Rotate board"]')).toBeNull();
});
