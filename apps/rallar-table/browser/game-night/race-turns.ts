import type { Page } from '@playwright/test';

import { holes } from '../../src/chinese-checkers/star.ts';
import type { raceGames } from '../../tests/game-night/event-games.ts';

export type RaceGame = typeof raceGames[number][0];

interface OpeningRoll {
    readonly label: string;
    readonly historyPrefix: string;
    readonly guestStarts: boolean;
}

export async function playDiceTurn(page: Page, game: 'ludo' | 'backgammon') {
    if (game === 'ludo') {
        await page.getByRole('button', { name: /^(Pawn [1-4] |Pass$)/, disabled: false }).first().press('Enter');
        return;
    }
    const available = page.getByRole('button', { name: / available$/ }).first();
    if (await page.getByRole('button', { name: 'Pass available' }).isVisible()) {
        await available.press('Enter');
        return;
    }
    do {
        await available.press('Enter');
        await available.press('Enter');
    }
    while (await page.getByRole('button', { name: 'Reset turn' }).isVisible());
}

export async function moveMarble(page: Page, [from, to]: readonly [number, number]) {
    await page.getByRole('button', { name: 'Select ' + holes[from].label, exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Move to ' + holes[to].label, exact: true }).press('Enter');
}

export async function readRoll(page: Page) {
    const label = await page.getByRole('img', { name: /^Di(e|ce) / }).getAttribute('aria-label');
    if (!label) {
        throw new Error('Missing roll');
    }
    return label;
}

export async function readOpeningRoll(page: Page): Promise<OpeningRoll> {
    const label = await readRoll(page);
    const faces = label.match(/[1-6]/g);
    if (!faces) {
        throw new Error('Missing dice values');
    }
    return {
        label,
        historyPrefix: faces.length === 1 ? 'Ruby ' + faces[0] + ' · ' : faces.join('-') + ' ',
        guestStarts: faces.length === 2 && faces[1] > faces[0]
    };
}
