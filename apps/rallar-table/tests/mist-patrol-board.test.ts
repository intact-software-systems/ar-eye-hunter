import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { MistPatrolBoard } from '../src/mist-patrol/mist-patrol-board.tsx';
import type { View } from '../src/mist-patrol/mist-patrol.ts';

const valley: View = { board: Array(15).fill(null), side: 0, turn: 10 };

function renderBoard(position: View, ended: boolean) {
    return renderToStaticMarkup(createElement(MistPatrolBoard, {
        position,
        ended,
        disabled: ended,
        seat: 0,
        onTurn() {}
    }));
}

it('keeps the completed round on screen after Blue replies to a beacon claim', () => {
    const result = { winner: 0, reason: 'Red held both beacons through a full round' } as const;
    expect(renderBoard({ ...valley, result }, true)).toContain('Round 4 / 20');
});

it('shows round 20 at dusk', () => {
    const result = { winner: 'draw', reason: 'Dusk after 20 rounds' } as const;
    expect(renderBoard({ ...valley, turn: 42, result }, true)).toContain('Round 20 / 20');
});

it('shows the current round during play and when resignation or timeout ends play without a move', () => {
    expect(renderBoard(valley, false)).toContain('Round 5 / 20');
    expect(renderBoard(valley, true)).toContain('Round 5 / 20');
});
