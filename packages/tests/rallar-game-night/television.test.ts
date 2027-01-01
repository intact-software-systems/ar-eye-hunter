// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { Television } from '../../../apps/rallar-game-night/src/television.tsx';

afterEach(() => vi.unstubAllGlobals());

async function showOnTelevision(result: string | null) {
    const tile = { activity: 'checkers', round: 1, seats: 2, capacity: 2, result };
    const answer = JSON.stringify({ status: 'live', tiles: [tile] });
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
        'WebSocket',
        class {
            onopen?: () => void;
            onmessage?: (event: { data: string; }) => void;
            constructor() {
                queueMicrotask(() => this.onopen?.());
            }
            send() {
                this.onmessage?.({ data: answer });
            }
            close() {}
        }
    );
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => root.render(createElement(Television)));
    await act(async () => vi.waitFor(() => expect(container.textContent).not.toContain('Connecting')));
    const text = container.textContent;
    await act(async () => root.unmount());
    return text;
}

it('shows who confirmed the result of a table', async () => {
    expect(await showOnTelevision(null)).toContain('2 of 2 seats taken');
    expect(await showOnTelevision('server-validated')).toContain('Result confirmed');
    expect(await showOnTelevision('player-agreed')).toContain('Result agreed');
    expect(await showOnTelevision('player-reported')).toContain('TV disconnected');
});
