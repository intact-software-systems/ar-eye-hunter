import { type Page } from '@playwright/test';

export function dominoesMove(page: Page) {
    return page.getByRole('group', { name: 'Dominoes board' }).getByRole('button', { disabled: false }).first();
}

export async function playDominoesTurn(page: Page) {
    await dominoesMove(page).press('Enter');
    const left = page.getByRole('button', { name: 'Play left' });
    if (await left.isVisible()) {
        await left.press('Enter');
    }
}
