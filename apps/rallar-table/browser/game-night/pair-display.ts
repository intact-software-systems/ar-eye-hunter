import { expect, type Page } from '@playwright/test';

export async function pairDisplay(tv: Page, host: Page) {
    await tv.goto('/');
    await tv.getByRole('button', { name: 'Show on TV' }).click();
    const code = tv.getByRole('region', { name: 'Display code' });
    await expect(code).toHaveText(/^\d{6}$/);
    await host.getByRole('button', { name: 'Pair TV' }).click();
    await host.getByRole('textbox', { name: 'TV code' }).fill(await code.innerText());
    await host.getByRole('button', { name: 'Connect TV', exact: true }).click();
    await expect(tv.getByRole('region', { name: 'TV view' })).toBeVisible();
}
