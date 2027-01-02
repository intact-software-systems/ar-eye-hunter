import { expect, test } from '@playwright/test';

import { setPageVisibility } from '../../../tests/playwright/page-visibility.ts';

import { repeatToHost } from './page-modules.ts';
import { readTraffic, sendRawFrame } from './page-traffic.ts';
import { closeEveryPage, joinAs, openScreen, openShow, putOnScreen } from './stage-pages.ts';
import { startVote } from './take-part.ts';

const CAPITALS = { question: 'Which capital is farthest north?', answers: ['Oslo', 'Helsinki', 'Tallinn'] };
const IS_IN = 'Your vote is in. You can change it until the result comes.';
const IS_KEPT = 'This phone keeps your vote and sends it as soon as the host is in reach.';

test.afterEach(({ browser }) => closeEveryPage(browser));

test('a vote reaches the host alone, and nobody can read the right answer before the result', async ({ browser }) => {
    const host = await openShow(browser, 'Votes');
    const screen = await openScreen(browser, host);
    const ada = await joinAs(browser, host, 'Ada');
    const grace = await joinAs(browser, host, 'Grace');
    await startVote(host, { ...CAPITALS, right: 'Helsinki' });
    await expect(screen.getByRole('heading', { name: CAPITALS.question })).toBeVisible();
    await expect(screen.getByText('0 have voted')).toBeVisible();
    await expect(grace.getByText('Only the host’s page gets your vote.')).toBeVisible();

    await ada.getByRole('button', { name: 'Helsinki' }).click();
    await expect(ada.getByText(IS_IN)).toBeVisible();
    await expect(ada.getByRole('button', { name: 'Helsinki' })).toHaveAttribute('aria-pressed', 'true');
    await expect(screen.getByText('1 has voted')).toBeVisible();
    await expect(host.getByText('1 vote so far')).toBeVisible();
    await expect(host.getByLabel('The answers').getByRole('listitem')).toHaveText(['Oslo', '✓ Helsinki', 'Tallinn']);

    const [vote] = await readTraffic(ada, { direction: 'sent', carrier: 'ws', text: 'stage.to-host' });
    const voteId = /\\"id\\":\\"([0-9a-f-]{36})/u.exec(vote!)![1]!;
    expect(await readTraffic(host, { direction: 'received', carrier: 'ws', text: 'stage.to-host' })).not.toEqual([]);
    expect(await readTraffic(host, { direction: 'received', carrier: 'rtc', text: 'stage.to-host' })).toEqual([]);
    for (const other of [grace, screen]) {
        expect(await readTraffic(other, { direction: 'received', text: 'stage.to-host' })).toEqual([]);
        expect(await readTraffic(other, { direction: 'received', text: 'rightChoice' })).toEqual([]);
        // It learns of a vote with this random id, in the same record that would show the vote itself.
        await expect.poll(() => readTraffic(other, { direction: 'received', text: voteId })).not.toEqual([]);
    }

    await host.getByRole('button', { name: 'Show the result' }).click();
    await expect(screen.getByText('1 of 1 had the right answer')).toBeVisible();
    await expect(host.getByLabel('The answers').getByRole('listitem'))
        .toHaveText(['Oslo0', '✓ Helsinki1', 'Tallinn0']);
    await expect(ada.getByRole('heading', { name: 'Helsinki. You got it!' })).toBeVisible();
    await expect(grace.getByRole('heading', { name: 'The answer is Helsinki' })).toBeVisible();
    await expect(grace.getByRole('listitem')).toHaveText(['Oslo0 votes', 'Helsinki1 vote', 'Tallinn0 votes']);
});

test('a changed vote replaces the first one, and a vote that arrives twice counts once', async ({ browser }) => {
    const host = await openShow(browser, 'Changed');
    const ada = await joinAs(browser, host, 'Ada');
    const grace = await joinAs(browser, host, 'Grace');
    await startVote(host, CAPITALS);
    await ada.getByRole('button', { name: 'Oslo' }).click();
    await expect(ada.getByText(IS_IN)).toBeVisible();
    await ada.getByRole('button', { name: 'Tallinn' }).click();
    await expect(ada.getByText(IS_IN)).toBeVisible();
    await repeatToHost(ada);
    await grace.getByRole('button', { name: 'Tallinn' }).click();
    await expect(host.getByText('2 votes so far')).toBeVisible();

    await host.getByRole('button', { name: 'Show the result' }).click();
    await expect(ada.getByRole('heading', { name: 'The result' })).toBeVisible();
    await expect(ada.getByRole('listitem')).toHaveText([
        'Oslo0 votes',
        'Helsinki0 votes',
        'Tallinn (your choice)2 votes'
    ]);
});

test('a vote while the host is away arrives after the return, also from a phone that was locked', async ({ browser }) => {
    const host = await openShow(browser, 'Away');
    const ada = await joinAs(browser, host, 'Ada');
    const grace = await joinAs(browser, host, 'Grace');
    await startVote(host, CAPITALS);
    await expect(ada.getByRole('button', { name: 'Oslo' })).toBeVisible();
    await expect(grace.getByRole('button', { name: 'Oslo' })).toBeVisible();

    await setPageVisibility(host, 'hidden');
    await expect(ada.getByText('The host will be right back')).toBeVisible();
    await ada.getByRole('button', { name: 'Oslo' }).click();
    await expect(ada.getByText(IS_KEPT)).toBeVisible();
    await expect(grace.getByText('The host will be right back')).toBeVisible();
    await grace.getByRole('button', { name: 'Oslo' }).click();
    await setPageVisibility(grace, 'hidden');

    await setPageVisibility(host, 'visible');
    await expect(ada.getByText(IS_IN)).toBeVisible();
    await expect(host.getByText('1 vote so far')).toBeVisible();
    await setPageVisibility(grace, 'visible');
    await expect(grace.getByText(IS_IN)).toBeVisible();
    await expect(host.getByText('2 votes so far')).toBeVisible();
});

test('a reload of the host keeps the votes, and a reload of a phone shows its own', async ({ browser }) => {
    const host = await openShow(browser, 'Reloads');
    const ada = await joinAs(browser, host, 'Ada');
    await startVote(host, { ...CAPITALS, right: 'Oslo' });
    await ada.getByRole('button', { name: 'Oslo' }).click();
    await expect(ada.getByText(IS_IN)).toBeVisible();

    await host.reload();
    await expect(host.getByText('1 vote so far')).toBeVisible();
    await ada.reload();
    await expect(ada.getByRole('button', { name: 'Oslo' })).toHaveAttribute('aria-pressed', 'true');
    await expect(ada.getByText(IS_IN)).toBeVisible();
    // After the reload the phone still outnumbers its earlier vote.
    await ada.getByRole('button', { name: 'Tallinn' }).click();
    await expect(ada.getByText(IS_IN)).toBeVisible();

    await host.getByRole('button', { name: 'Show the result' }).click();
    await expect(ada.getByRole('heading', { name: 'The answer is Oslo' })).toBeVisible();
    await expect(ada.getByRole('listitem').filter({ hasText: 'Tallinn' })).toHaveText('Tallinn (your choice)1 vote');
});

test('a vote that comes after the result does not count, and its guest is told', async ({ browser }) => {
    const host = await openShow(browser, 'Too late');
    const ada = await joinAs(browser, host, 'Ada');
    await startVote(host, { ...CAPITALS, right: 'Oslo' });
    await expect(ada.getByRole('button', { name: 'Oslo' })).toBeVisible();
    await setPageVisibility(ada, 'hidden');
    await expect(host.getByText('In the room: 0')).toBeVisible();
    await ada.getByRole('button', { name: 'Oslo' }).click();
    await host.getByRole('button', { name: 'Show the result' }).click();
    await setPageVisibility(ada, 'visible');
    await expect(ada.getByRole('heading', { name: 'The answer is Oslo' })).toBeVisible();
    await expect(ada.getByRole('listitem').first()).toHaveText('Oslo (your choice, too late to count)0 votes');
});

test('a change that comes after the result leaves the vote before it counted, and its guest is told', async ({ browser }) => {
    const host = await openShow(browser, 'Late change');
    const ada = await joinAs(browser, host, 'Ada');
    await startVote(host, { ...CAPITALS, right: 'Helsinki' });
    await ada.getByRole('button', { name: 'Helsinki' }).click();
    await expect(ada.getByText(IS_IN)).toBeVisible();
    await setPageVisibility(ada, 'hidden');
    await expect(host.getByText('In the room: 0')).toBeVisible();
    await ada.getByRole('button', { name: 'Oslo' }).click();
    await host.getByRole('button', { name: 'Show the result' }).click();
    await setPageVisibility(ada, 'visible');
    await expect(ada.getByRole('heading', { name: 'Helsinki. You got it!' })).toBeVisible();
    await expect(ada.getByText('Your change to “Oslo” came too late, so “Helsinki” counted.')).toBeVisible();
    await expect(ada.getByRole('listitem')).toHaveText([
        'Oslo0 votes',
        'Helsinki (your choice)1 vote',
        'Tallinn0 votes'
    ]);
});

test('a vote from another tab of the same guest counts, and the first tab does not call its own one late', async ({ browser }) => {
    const host = await openShow(browser, 'Two tabs');
    const first = await joinAs(browser, host, 'Ada');
    await startVote(host, CAPITALS);
    await first.getByRole('button', { name: 'Oslo' }).click();
    await expect(first.getByText(IS_IN)).toBeVisible();
    const second = await first.context().newPage();
    await second.goto(first.url());
    await expect(first.getByText('This show is open in another tab of this browser.')).toBeVisible();
    await second.getByRole('button', { name: 'Helsinki' }).click();
    await expect(second.getByText(IS_IN)).toBeVisible();
    await expect(host.getByText('1 vote so far')).toBeVisible();

    await host.getByRole('button', { name: 'Show the result' }).click();
    await first.getByRole('button', { name: 'Use this tab' }).click();
    await expect(first.getByRole('listitem')).toHaveText(['Oslo0 votes', 'Helsinki1 vote', 'Tallinn0 votes']);
});

test('a guest cannot vote in the name of another', async ({ browser }) => {
    const host = await openShow(browser, 'Forged vote');
    const ada = await joinAs(browser, host, 'Ada');
    const mallory = await joinAs(browser, host, 'Mallory');
    await startVote(host, CAPITALS);
    await mallory.getByRole('button', { name: 'Oslo' }).click();
    await expect(mallory.getByText(IS_IN)).toBeVisible();
    const readSession = (frame: string): string => JSON.parse(frame).id.senderId;
    const [malloryFrame] = await readTraffic(mallory, { direction: 'sent', carrier: 'ws', text: 'stage.to-host' });
    const [adaFrame] = await readTraffic(ada, { direction: 'sent', carrier: 'ws', text: '"senderId"' });
    expect(readSession(adaFrame!)).not.toBe(readSession(malloryFrame!));

    const forged = JSON.parse(malloryFrame!);
    const forgedId = crypto.randomUUID();
    forged.id = { ...forged.id, msgId: forgedId, senderId: readSession(adaFrame!) };
    forged.payload.resource = JSON.stringify({
        ...JSON.parse(forged.payload.resource),
        id: forgedId,
        order: Date.now() * 2_000,
        choice: 1
    });
    await sendRawFrame(mallory, JSON.stringify(forged));
    // The same frame in Mallory's own name does arrive, so the one before it was refused for its sender.
    forged.id = { ...forged.id, msgId: crypto.randomUUID(), senderId: readSession(malloryFrame!) };
    await sendRawFrame(mallory, JSON.stringify(forged));
    await expect.poll(() => readTraffic(ada, { direction: 'received', text: forgedId })).not.toEqual([]);
    await expect(host.getByText('1 vote so far')).toBeVisible();

    await host.getByRole('button', { name: 'Show the result' }).click();
    await expect(ada.getByRole('listitem')).toHaveText(['Oslo0 votes', 'Helsinki1 vote', 'Tallinn0 votes']);
});

test('a dropped vote leaves the screen to the next line', async ({ browser }) => {
    const host = await openShow(browser, 'Dropped');
    const ada = await joinAs(browser, host, 'Ada');
    await startVote(host, CAPITALS);
    await expect(ada.getByRole('button', { name: 'Oslo' })).toBeVisible();
    await host.getByRole('button', { name: 'Drop this vote' }).click();
    await expect(ada.getByText('Watch the big screen.')).toBeVisible();
    await host.getByRole('button', { name: 'A line' }).click();
    await putOnScreen(host, 'On we go');
    await expect(ada.getByText('On we go')).toBeVisible();
});
