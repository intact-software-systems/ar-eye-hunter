import { expect, type Browser, type Page } from '@playwright/test';

import { installPageVisibility } from '../../../tests/playwright/page-visibility.ts';

import { installPageTraffic } from './page-traffic.ts';

export const CODE = 'Code to scan with a phone to join the show';
export const HOST_AWAY = 'The host will be right back';

/** Otherwise every page of every earlier show would still run beside the next test. */
export async function closeEveryPage(browser: Browser): Promise<void> {
    await Promise.all(browser.contexts().map((context) => context.close()));
}

/** A browser of its own, as each person has: with a page whose visibility the test can set. */
export async function openPerson(browser: Browser, address: string): Promise<Page> {
    const context = await browser.newContext();
    await context.addInitScript(installPageVisibility);
    await context.addInitScript(installPageTraffic);
    const page = await context.newPage();
    await page.goto(address);
    return page;
}

/** A new host account with an open show. */
export async function openShow(browser: Browser, showName: string): Promise<Page> {
    const host = await openPerson(browser, '/');
    await host.getByLabel('Username').fill(`host-${crypto.randomUUID().slice(0, 8)}`);
    await host.getByLabel('Password').fill('a long enough password');
    await host.getByRole('button', { name: 'Create account' }).click();
    await nameShow(host, showName);
    return host;
}

export async function nameShow(host: Page, showName: string): Promise<void> {
    await host.getByLabel('Name of the show').fill(showName);
    await host.getByRole('button', { name: 'Open the show' }).click();
    await expect(host.getByLabel('Link for guests')).toHaveValue(/\/join#room=.+&invite=/u);
}

export function readJoinLink(host: Page): Promise<string> {
    return host.getByLabel('Link for guests').inputValue();
}

export async function joinAs(browser: Browser, host: Page, name: string): Promise<Page> {
    const guest = await openPerson(browser, await readJoinLink(host));
    await guest.getByLabel('Your name').fill(name);
    await guest.getByRole('button', { name: 'Join', exact: true }).click();
    await expect(guest.getByText(`You’re in, ${name}`)).toBeVisible();
    return guest;
}

export async function openScreen(browser: Browser, host: Page): Promise<Page> {
    const link = await host.getByRole('link', { name: 'Open the big screen' }).getAttribute('href');
    return openPerson(browser, link ?? '');
}

export async function putOnScreen(host: Page, line: string): Promise<void> {
    await host.getByLabel('Next line').fill(line);
    await host.getByRole('button', { name: 'Put it on the screen' }).click();
}
