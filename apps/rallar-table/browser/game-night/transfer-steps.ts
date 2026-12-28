import { expect, type Page } from '@playwright/test';

export async function issue(source: Page) {
    await source.getByRole('button', { name: 'Get transfer code' }).click();
    const code = await source.getByLabel('Transfer code', { exact: true }).inputValue();
    expect(code.length).toBe(12);
    return code;
}

export async function redeem(target: Page, code: string) {
    const field = target.getByLabel('Transfer code', { exact: true });
    await expect(field).toBeEditable();
    await field.fill(code);
    await target.getByRole('button', { name: 'Transfer my place' }).click();
}
