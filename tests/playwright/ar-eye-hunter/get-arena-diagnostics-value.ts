import type { Locator, Page } from '@playwright/test';

/** The value beside `label` in the page's open Diagnostics drawer. */
export function getArenaDiagnosticsValue(page: Page, label: string): Locator {
    return page.getByRole('complementary', { name: 'Arena diagnostics' }).locator('.diagnostics-row')
        .filter({ has: page.getByText(label, { exact: true }) }).locator('strong');
}
