import { expect, test } from '@playwright/test';

import { closeEveryPage, joinAs, openShow } from './stage-pages.ts';
import { ask, startVote } from './take-part.ts';

test.afterEach(({ browser }) => closeEveryPage(browser));

test('a step that takes its own button away leaves the focus beside what it changed', async ({ browser }) => {
    const host = await openShow(browser, 'Keyboard');
    const ada = await joinAs(browser, host, 'Ada');
    const onScreen = host.getByLabel('On the big screen now');
    const press = async (name: string) => {
        await host.getByRole('button', { name }).focus();
        await host.keyboard.press('Enter');
    };

    await startVote(host, { question: 'Yes?', answers: ['Yes', 'No'] });
    await expect(onScreen).toBeFocused();
    await host.keyboard.press('Tab');
    await expect(host.getByRole('button', { name: 'Show the result' })).toBeFocused();
    await host.keyboard.press('Enter');
    await expect(onScreen).toBeFocused();
    await startVote(host, { question: 'Again?', answers: ['Yes', 'No'] });
    await press('Drop this vote');
    await expect(onScreen).toBeFocused();

    const questions = host.getByRole('heading', { name: 'Questions from the audience' });
    await press('Take questions');
    await expect(questions).toBeFocused();
    await ask(ada, 'Why?');
    await press('Show the question from Ada');
    await expect(questions).toBeFocused();
    await press('Take it off the screen');
    await expect(questions).toBeFocused();
    await ask(ada, 'How?');
    await press('Remove the question from Ada');
    await expect(questions).toBeFocused();
    await press('Close questions');
    await expect(questions).toBeFocused();

    await press('End the show');
    await expect(host.getByRole('button', { name: 'Keep going' })).toBeFocused();
    await host.keyboard.press('Enter');
    await expect(host.getByRole('button', { name: 'End the show' })).toBeFocused();
});
