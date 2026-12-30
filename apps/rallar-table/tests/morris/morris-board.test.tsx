// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';

import { MorrisBoard } from '../../src/morris/morris-board.tsx';
import { morris, playLegalTurn, points, type Action } from '../../src/morris/morris.ts';

it('keeps a started capture through a short interruption', async () => {
    const position = ['b2', 'd7', 'a7', 'd5', 'a1'].reduce(
        (before, point) => playLegalTurn(before, { from: null, to: points.indexOf(point), remove: null }),
        morris.initial()
    );
    const played: Action[] = [];
    const container = document.createElement('div');
    const root = createRoot(container);
    const show = (disabled: boolean) =>
        act(async () => root.render(<MorrisBoard position={position} seat={1} disabled={disabled} ended={false} onTurn={(turn) => played.push(turn)} />));
    const press = (point: string) => act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label^="${point} "]`)?.click());
    try {
        await show(false);
        await press('d6');
        expect(container.textContent).toContain('Mill! Remove a stone');
        await show(true);
        expect(container.querySelector('button[aria-label="d6 empty"]')).not.toBeNull();
        await show(false);
        await press('a7');
        expect(played).toEqual([{ from: null, to: points.indexOf('d6'), remove: points.indexOf('a7') }]);
    }
    finally {
        await act(async () => root.unmount());
    }
});
