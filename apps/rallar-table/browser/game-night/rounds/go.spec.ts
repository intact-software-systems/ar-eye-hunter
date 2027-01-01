import {
    expect,
    test,
    type Page
} from '@playwright/test';

import { takeMatchedSeats } from '../gathering/take-matched-seats.ts';
import {
    agreeScore,
    goRounds,
    openGoReview
} from '../go-review.ts';
import {
    copyInvitation,
    createGameNight,
    expectVisitor,
    join,
    openInvitation,
    takeSeat
} from '../guest-lobby.ts';
import { movesList } from '../won-rounds.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

for (const round of goRounds) {
    const { game, title, size, label } = round;
    test(
        title + ' pauses the clock through a disputed score and separates computer standings',
        async ({ page: host, browser }) => {
            test.setTimeout(180000);
            const guest = await browser.newPage({ viewport: { width: 375, height: 745 } });
            const solo = await browser.newPage();
            try {
                await createGameNight(host, 'timed-mixed', game);
                const invitation = await copyInvitation(host);
                for (const [page, name] of [[guest, 'Bea'], [solo, 'Cam']] as const) {
                    await openInvitation(page, invitation);
                    await expect(page.getByText(/30 seconds per turn, paused during scoring review/)).toBeVisible();
                    await join(page, name);
                    await expectVisitor(page, title);
                }

                await takeSeat(host);
                await expect(host.getByText('Waiting for opponent')).toBeVisible();
                await takeSeat(guest);
                const phone = guest.getByRole('region', { name: title + ' round', exact: true });
                const clock = phone.getByRole('timer', { name: 'Turn clock' });
                await expect(clock).toHaveText(/^\d+s to move$/);
                await expect(guest.getByLabel('B' + size + ', empty')).toBeDisabled();
                const opening = await openGoReview(host, guest, round);
                await expect(clock).toBeHidden();
                await host.getByLabel('A' + size + ', Black', { exact: true }).click();
                const marked = phone.getByLabel('A' + size + ', Black, marked dead');
                await expect(marked).toBeEnabled();
                await guest.reload();
                await guest.getByRole('button', { name: 'Resume seat' }).click();
                await expect(marked).toBeEnabled();
                await expect(clock).toBeHidden();
                await expect(movesList(guest).last()).toHaveText('Black · Mark dead A' + size);
                await marked.click();
                await expect(host.getByText(label, { exact: true })).toBeVisible();
                await host.getByRole('button', { name: 'Agree score' }).click();
                await expect(phone.getByText(/One approval/)).toBeVisible();
                await expect(clock).toBeHidden();
                await phone.getByRole('button', { name: 'Resume play' }).click();
                await expect(clock).toHaveText(/^(?:30|2[6-9])s to move$/);
                await phone.getByRole('button', { name: 'Pass', exact: true }).click();
                await host.getByRole('button', { name: 'Pass', exact: true }).click();
                await agreeScore(guest, host);
                await expect(phone.getByText('You won')).toBeVisible();
                await expect(host.getByText('You lost')).toBeVisible();
                await expect(clock).toBeHidden();
                await expect(phone.getByText(label, { exact: true })).toBeVisible();
                await expect(movesList(guest)).toHaveText([
                    ...opening,
                    'Black · Mark dead A' + size,
                    'White · Restore A' + size,
                    'Black · Agree score',
                    'White · Resume play',
                    'White · Pass',
                    'Black · Pass',
                    'White · Agree score',
                    'Black · Agree score'
                ]);
                expect(await guest.evaluate(() => document.documentElement.scrollWidth)).toBe(375);

                await finishAgainstComputer(solo, size);
                await solo.getByRole('button', { name: 'Back to lobby' }).click();
                await solo.getByRole('button', { name: 'Evening standings' }).click();
                const computer = solo.getByRole('table', { name: 'Computer games' });
                await expect(computer.getByRole('cell')).toHaveText(['0', '0', '1']);
                const human = solo.getByRole('table', { name: 'Human games' });
                await expect(human.getByRole('cell')).toHaveText(['1', '0', '0', '0', '0', '1']);
            }
            finally {
                await Promise.all([guest.close(), solo.close()]);
            }
        }
    );

    test(title + ' matched parties finish an untimed game and return to the same lobby', async ({ page, browser }) => {
        test.skip(
            process.env.TABLE_PARTIES === 'false' || process.env.TABLE_MATCHMAKING === 'false',
            'Requires matching'
        );
        test.setTimeout(120000);
        const other = await browser.newPage();
        try {
            await takeMatchedSeats(page, other, round);
            await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
            await expect(page.getByRole('timer', { name: 'Turn clock' })).toBeHidden();
            await openGoReview(page, other, round);
            await agreeScore(page, other);
            await expect(page.getByText('You lost')).toBeVisible();
            await expect(other.getByText('You won')).toBeVisible();
            await other.getByRole('button', { name: 'Back to lobby' }).click();
            await expectVisitor(other, title);
        }
        finally {
            await other.close();
        }
    });
}

async function finishAgainstComputer(solo: Page, size: number) {
    await solo.getByRole('button', { name: 'Play next' }).click();
    await solo.getByRole('button', { name: 'Play against computer' }).click();
    const pass = solo.getByRole('button', { name: 'Pass', exact: true });
    await pass.click();
    await expect(movesList(solo)).toHaveText(['Black · Pass', /^White · [A-HJ-T]\d+$/]);
    await pass.click();
    await expect(solo.getByText('Black 0 · White ' + (size * size + 7.5))).toBeVisible();
    await expect(solo.getByRole('timer', { name: 'Turn clock' })).toBeHidden();
    await solo.getByRole('button', { name: 'Agree score' }).click();
    await expect(solo.getByText('You lost')).toBeVisible();
    await expect(movesList(solo).last()).toHaveText('White · Agree score');
}
