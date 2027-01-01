import { expect, type Page } from '@playwright/test';

import { goFinishes } from '../../tests/tournament/replay/go-finishes.ts';
import { movesList } from './won-rounds.ts';

export const goRounds = goFinishes.map((finish) => ({
    ...finish,
    size: Number.parseInt(finish.title, 10)
}));

export const intersections = /^[A-HJ-T]\d+, /;

export async function openGoReview(black: Page, white: Page, { size, label }: typeof goRounds[number]) {
    await expect(black.getByRole('button', { name: intersections })).toHaveCount(size * size);
    await black.getByLabel('A' + size + ', empty').click();
    await expect(white.getByLabel('A' + size + ', Black')).toBeDisabled();
    await white.getByLabel('B' + size + ', empty').click();
    await expect(black.getByLabel('B' + size + ', White')).toBeVisible();
    await black.getByRole('button', { name: 'Pass', exact: true }).click();
    await expect(white.getByText('One pass · Pass to score')).toBeVisible();
    await white.getByRole('button', { name: 'Pass', exact: true }).click();
    await expect(black.getByText(label, { exact: true })).toBeVisible();
    const opening = [
        'Black · A' + size,
        'White · B' + size,
        'Black · Pass',
        'White · Pass'
    ];
    await expect(movesList(black)).toHaveText(opening);
    return opening;
}

export async function agreeScore(first: Page, second: Page) {
    await first.getByRole('button', { name: 'Agree score' }).click();
    await expect(second.getByText(/One approval/)).toBeVisible();
    await second.getByRole('button', { name: 'Agree score' }).click();
}
