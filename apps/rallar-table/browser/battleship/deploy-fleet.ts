import { expect, type Page } from '@playwright/test';

export interface Deployment {
    readonly fleet: readonly number[];
    readonly targets: readonly { readonly cell: number; readonly mark: 'Hit' | 'Sunk'; }[];
}

export async function deployFleet(page: Page): Promise<Deployment> {
    await page.getByRole('button', { name: 'Shuffle fleet' }).click();
    const chart = page.getByRole('group', { name: 'Your fleet' });
    const labels = await chart.getByRole('button').evaluateAll((buttons) =>
        buttons.map((button) => button.getAttribute('aria-label')?.split(' ')[1])
    );
    const fleet: number[] = [];
    const targets: Deployment['targets'][number][] = [];
    for (const ship of ['Carrier', 'Flagship', 'Cruiser', 'Submarine', 'Patrol']) {
        const cells = labels.flatMap((label, cell) => label === ship ? [cell] : []);
        const vertical = cells[1] - cells[0] === 10;
        fleet.push(cells[0] + (vertical ? 100 : 0));
        for (const cell of cells) {
            targets.push({ cell, mark: cell === cells.at(-1) ? 'Sunk' : 'Hit' });
        }
    }
    expect(targets.length).toBe(17);
    await page.getByRole('button', { name: 'Deploy fleet' }).click();
    return { fleet, targets };
}
