import { expect, type Page } from '@playwright/test';

import { play } from './players.ts';

export async function playToPromotion(white: Page, black: Page) {
    const opening = 'a2a4 h7h5 a4a5 h5h4 a5a6 h4h3 a6b7 h3g2'.split(' ');
    for (const [index, move] of opening.entries()) {
        await play(index % 2 === 0 ? white : black, [move.slice(0, 2), move.slice(2)]);
    }
}

export async function openPromotionChoices(white: Page) {
    await play(white, ['b7', 'a8']);
    await expect(white.getByRole('button', { name: /Promote to/ })).toHaveCount(4);
}
