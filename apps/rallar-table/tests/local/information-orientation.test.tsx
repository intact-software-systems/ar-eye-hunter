// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { NightMarketBoard } from '../../src/night-market/night-market-board.tsx';
import { nightMarket } from '../../src/night-market/night-market.ts';
import type { Seat } from '../../src/table-match.ts';

function merchantRows(count: number, orientation: Seat | undefined) {
    const rules = nightMarket.rules(count);
    const position = rules.apply(rules.initial(), 1).right!;
    const board = document.createElement('div');
    board.innerHTML = renderToStaticMarkup(
        <NightMarketBoard
            position={position}
            seat={1}
            orientation={orientation}
            ended={false}
            disabled={false}
            onTurn={() => {
                throw new Error('Unexpected trade');
            }}
        />
    );
    return Array.from(board.querySelectorAll('b'), (label) => label.textContent).filter((text) => text.includes('coin'));
}

it('changes merchant order only for the explicitly turned two-player view', () => {
    const red = 'Red · 3 coins';
    const blue = 'Blue · 0 coins';
    expect(merchantRows(2, undefined)).toEqual([red, blue]);
    expect(merchantRows(2, 0)).toEqual([red, blue]);
    expect(merchantRows(3, 1)).toEqual([red, blue, 'Green · 0 coins']);
    expect(merchantRows(2, 1)).toEqual([blue, red]);
});
