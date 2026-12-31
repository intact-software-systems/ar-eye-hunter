import { describe, expect, it } from 'vitest';

import { asPlayer } from '../../../../tests/playwright/fifty-players/as-player.ts';
import { toPublicReason } from '../../../../tests/playwright/fifty-players/to-public-reason.ts';

describe('toPublicReason', () => {
    it('keeps the first line and drops addresses, invitations and codes', () => {
        const error = new Error(
            'page.goto: net::ERR_FAILED at https://town.example/guest#room=temporary-1&invite=secret\n' +
                'Received: "another-secret"'
        );
        error.stack = 'Error\n    at gather (/work/tests/playwright/fifty-players/games/gather-dropworks.ts:21:9)';
        expect(toPublicReason(error)).toBe(
            'page.goto: net::ERR_FAILED at <address> (fifty-players/games/gather-dropworks.ts:21)'
        );
    });

    it('drops a long identifier outside an address, and keeps ordinary words', () => {
        const error = new Error('No room temporary-46be7c07898d in locator.waitForFunction');
        error.stack = undefined;
        expect(toPublicReason(error)).toBe('No room <identifier> in locator.waitForFunction');
    });

    it('drops a short code, and keeps how long Playwright waited', () => {
        const error = new Error('locator.click: Timeout 30000ms exceeded in room KX7P2Q; invite=abc12');
        error.stack = undefined;
        expect(toPublicReason(error)).toBe(
            'locator.click: Timeout 30000ms exceeded in room <identifier>; invite=<identifier>'
        );
    });

    it('names the player and the step, and where the step failed', async () => {
        const cause = new Error('locator.click: Timeout 30000ms exceeded.');
        cause.stack = 'Error\n    at act (/work/tests/playwright/fifty-players/games/gather-dropworks.ts:21:9)';
        const failed = asPlayer(2, 'join the workshop', () => Promise.reject(cause));
        expect(toPublicReason(await failed.catch((error: Error) => error) as Error)).toBe(
            'player 2 could not join the workshop: locator.click: Timeout 30000ms exceeded. ' +
                '(fifty-players/games/gather-dropworks.ts:21)'
        );
    });
});
