import {
    expect,
    test,
    type Page
} from '@playwright/test';

import {
    agreeScore,
    goRounds,
    intersections,
    openGoReview
} from '../../game-night/go-review.ts';
import { createGameNight } from '../../game-night/guest-lobby.ts';
import { movesList } from '../../game-night/won-rounds.ts';
import { expectTextContrast } from '../expect-text-contrast.ts';
import { startStationFinal } from '../knockout.ts';

test.use({ trace: 'off', video: 'off', screenshot: 'off' });
test.skip(process.env.TABLE_GAME_NIGHT_API === 'false', 'Requires guest creation');

for (const round of goRounds) {
    const { game, title, size, label } = round;
    test(
        title + ' station restores marked stones and broadcasts the agreed finish',
        async ({ page: host, browser }) => {
            test.setTimeout(180000);
            await createGameNight(host, 1, game);
            const tv = await browser.newPage({ viewport: { width: 1280, height: 720 } });
            const tablet = await browser.newPage({ viewport: { width: 768, height: 1024 } });
            try {
                await startStationFinal(host, tablet, tv);
                await expect(tv.getByText(title, { exact: true })).toBeVisible();
                if (game === 'go-19') {
                    await panEnlargedBoard(tablet);
                }
                await openGoReview(tablet, tablet, round);
                await expect(tablet.getByText('to move · Seat 1')).toBeVisible();
                await tablet.getByLabel('A' + size + ', Black', { exact: true }).click();
                const marked = 'A' + size + ', Black, marked dead';
                for (const viewer of [host, tv]) {
                    await expect(viewer.getByLabel(marked)).toBeDisabled();
                    await expect(viewer.getByRole('button', { name: 'Agree score' })).toBeDisabled();
                }
                await tablet.reload();
                await expect(tablet.getByText('to move · Seat 2')).toBeVisible();
                await expect(movesList(tablet).last()).toHaveText('Black · Mark dead A' + size);
                await tablet.getByLabel(marked).click();
                await expect(tablet.getByText('to move · Seat 1')).toBeVisible();
                await agreeScore(tablet, tablet);

                await expect(host.getByText('Champion · Bo', { exact: true })).toBeVisible();
                await expect(tv.getByText('Champion · Player 2', { exact: true })).toBeInViewport();
                for (const screen of [tablet, host, tv]) {
                    await expect(screen.getByText('White won', { exact: true })).toBeVisible();
                    const board = screen.getByRole('group', { name: 'Go board' });
                    await expect(board.getByRole('button', { name: intersections, disabled: true })).toHaveCount(
                        size * size
                    );
                    await expect(board.getByLabel('A' + size + ', Black', { exact: true })).toBeDisabled();
                    await expect(board.getByLabel('B' + size + ', White', { exact: true })).toBeDisabled();
                    await expectTextContrast(board.getByText(label, { exact: true }));
                }
                await expect(tv.getByText(label, { exact: true })).toBeInViewport({ ratio: 1 });
            }
            finally {
                await Promise.all([tablet.close(), tv.close()]);
            }
        }
    );
}

async function panEnlargedBoard(tablet: Page) {
    const corner = tablet.getByLabel('A19, empty');
    const point = tablet.getByLabel('E15, empty');
    const readWidth = () => point.evaluate((button) => button.getBoundingClientRect().width);
    const width = await readWidth();
    await tablet.getByRole('button', { name: 'Zoom in' }).click();
    await expect.poll(readWidth).toBeGreaterThan(width);
    await point.dragTo(corner);
    await expect(corner).not.toBeInViewport();
    await expect(tablet.getByText('No moves yet')).toBeVisible();
    await tablet.getByRole('button', { name: 'Zoom out' }).click();
    await expect.poll(readWidth).toBe(width);
    await expect(corner).toBeEnabled();
}
