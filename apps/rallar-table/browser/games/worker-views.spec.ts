import { expect, test } from '@playwright/test';

import { observeComputer } from '../private-views.ts';

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

const openingKeys = {
    'Festival Faces': ['comparisons', 'placing', 'preview', 'scores', 'side'],
    'Ridge Lines': ['board', 'last', 'round', 'scores', 'side'],
    'Night Market': ['day', 'investors', 'scores', 'sellers', 'side', 'stock'],
    Waypoints: ['goal', 'goals', 'projects', 'round', 'scores', 'side', 'travelers'],
    'Lantern Case': ['correct', 'notes', 'records', 'side'],
    'Word Ferries': ['crossing', 'deliveries', 'rack', 'scores', 'side']
};

for (const [name, keys] of Object.entries(openingKeys)) {
    test(name + ' sends only the opening seat view to the computer', async ({ page }) => {
        await observeComputer(page);
        await page.goto('/');
        await page.getByRole('button', { name }).click();
        await page.getByRole('button', { name: 'Blue', exact: true }).click();
        await page.getByRole('button', { name: /Start game/ }).click();
        await expect(page.getByText('Your turn', { exact: true })).toBeVisible();
        const body = page.locator('body');
        const request = JSON.parse((await body.getAttribute('data-first-computer'))!);
        expect(Object.keys(request).sort()).toEqual(['id', 'level', 'position', 'revision']);
        expect(request.revision).toBe(0);
        const opening = request.position;
        expect(Object.keys(opening).sort()).toEqual(keys);
        expect(opening.side).toBe(0);
        if (name === 'Festival Faces') {
            expect(opening.preview).toHaveLength(5);
            const placement = JSON.parse((await body.getAttribute('data-computer'))!);
            expect(placement.revision).toBe(1);
            expect(placement.position).toEqual({ comparisons: [], placing: true, scores: [0, 0], side: 0 });
        }
        if (name === 'Waypoints') {
            expect(opening.goals).toEqual([]);
            expect(typeof opening.goal).toBe('number');
        }
        if (name === 'Lantern Case') {
            expect(opening.notes).toEqual([]);
            expect(opening.correct).toEqual([]);
            expect(opening.records).toEqual(Array(2).fill({ count: 0, sealed: false }));
        }
        if (name === 'Word Ferries') {
            expect(opening.rack).toMatch(/^[A-Z]{8}$/);
            expect(opening.deliveries).toEqual([]);
        }
    });
}
