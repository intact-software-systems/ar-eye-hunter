import { expect, type Page } from '@playwright/test';

export async function placeMask(page: Page) {
    const board = page.getByRole('group', { name: 'Festival Faces board' });
    const submit = board.getByRole('button', { name: 'Submit mask' });
    await expect(submit).toBeDisabled();
    for (const cell of ['A1', 'B2', 'C3', 'D4', 'E5']) {
        await board.getByRole('button', { name: cell, exact: true }).press('Enter');
    }
    await submit.click();
}
