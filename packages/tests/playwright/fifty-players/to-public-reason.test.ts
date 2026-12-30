import { describe, expect, it } from 'vitest';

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

    it('quotes nothing of a value that is no error', () => {
        expect(toPublicReason('secret')).toBe('an error without a message');
    });
});
