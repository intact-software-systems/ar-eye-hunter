import { expect, test } from '@playwright/test';

import { setPageVisibility } from '../../../tests/playwright/page-visibility.ts';

import { readTraffic } from './page-traffic.ts';
import { closeEveryPage, joinAs, openScreen, openShow } from './stage-pages.ts';
import { ask } from './take-part.ts';

test.afterEach(({ browser }) => closeEveryPage(browser));

test('the host alone gets a question, and shows or removes it', async ({ browser }) => {
    const host = await openShow(browser, 'Questions');
    const screen = await openScreen(browser, host);
    const ada = await joinAs(browser, host, 'Ada');
    const grace = await joinAs(browser, host, 'Grace');
    await host.getByRole('button', { name: 'Take questions' }).click();
    await expect(screen.getByText('What would you like to ask?')).toBeVisible();

    await ask(ada, 'Can I pick the next round?');
    await expect(ada.getByRole('heading', { name: 'The host has your question' })).toBeVisible();
    await ask(grace, 'Is Reykjavik even farther north?');
    await expect(grace.getByRole('heading', { name: 'The host has your question' })).toBeVisible();
    const waiting = host.getByRole('list', { name: 'Questions that wait' }).getByRole('paragraph');
    await expect(waiting).toHaveText(['Ada: Can I pick the next round?', 'Grace: Is Reykjavik even farther north?']);
    for (const other of [grace, screen]) {
        expect(await readTraffic(other, { direction: 'received', text: 'next round' })).toEqual([]);
    }

    await host.getByRole('button', { name: 'Show the question from Ada' }).click();
    await expect(screen.getByText('Can I pick the next round?')).toBeVisible();
    await expect(screen.getByText('Asked by Ada')).toBeVisible();
    await expect(grace.getByText('Can I pick the next round?')).toBeVisible();
    for (const other of [grace, screen]) {
        expect(await readTraffic(other, { direction: 'received', text: 'next round' })).not.toEqual([]);
    }
    await expect(ada.getByLabel('Your question to the host')).toBeVisible();

    await host.getByRole('button', { name: 'Remove the question from Grace' }).click();
    await expect(grace.getByLabel('Your question to the host')).toBeVisible();
    await expect(waiting).toHaveCount(0);
    expect(await readTraffic(screen, { direction: 'received', text: 'Reykjavik' })).toEqual([]);

    await host.getByRole('button', { name: 'Take it off the screen' }).click();
    await expect(screen.getByText('What would you like to ask?')).toBeVisible();
    await expect(screen.getByText('Can I pick the next round?')).toBeHidden();
});

test('a question while the host is away arrives after the return, and a reload of the host keeps it', async ({ browser }) => {
    const host = await openShow(browser, 'Patience');
    const ada = await joinAs(browser, host, 'Ada');
    await host.getByRole('button', { name: 'Take questions' }).click();
    await expect(ada.getByLabel('Your question to the host')).toBeVisible();
    await setPageVisibility(host, 'hidden');
    await expect(ada.getByText('The host will be right back')).toBeVisible();

    await ask(ada, 'Are you there?');
    await expect(ada.getByText('This phone keeps your question and sends it as soon as the host is in reach'))
        .toBeVisible();
    await setPageVisibility(host, 'visible');
    await expect(ada.getByRole('heading', { name: 'The host has your question' })).toBeVisible();

    await host.reload();
    await expect(host.getByText('Ada: Are you there?')).toBeVisible();
    await ada.reload();
    await expect(ada.getByRole('heading', { name: 'The host has your question' })).toBeVisible();
});

test('a question that is half written is still there when the host takes questions again', async ({ browser }) => {
    const host = await openShow(browser, 'Half written');
    const ada = await joinAs(browser, host, 'Ada');
    const field = ada.getByLabel('Your question to the host');
    await host.getByRole('button', { name: 'Take questions' }).click();
    await field.fill('Who won the');
    await host.getByRole('button', { name: 'Close questions' }).click();
    await expect(ada.getByText('Watch the big screen.')).toBeVisible();
    await host.getByRole('button', { name: 'Take questions' }).click();
    await expect(field).toHaveValue('Who won the');

    await ask(ada, 'Who won the first round?');
    await host.getByRole('button', { name: 'Remove the question from Ada' }).click();
    await expect(field).toHaveValue('');
});
