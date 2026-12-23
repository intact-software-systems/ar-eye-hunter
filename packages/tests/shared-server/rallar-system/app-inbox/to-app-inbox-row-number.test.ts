import { describe, expect, it } from 'vitest';

import { AppInboxType } from '@shared-server/rallar-system/app-inbox/app-inbox-contracts.ts';
import { toAppInboxRowNumber } from '@shared-server/rallar-system/app-inbox/to-app-inbox-row-number.ts';
import type { Db } from '@shared/queuebox/ResourceEntry.ts';
import { toResourceEntryWithKey } from '@shared/queuebox/ResourceEntry.ts';

function entryWithDb(db: Db | undefined) {
    const key = { topicId: AppInboxType.CLIENT_SESSION_CONNECT, contextId: 'context', resourceId: 'request-1' };
    return { ...toResourceEntryWithKey(key, 'APP_INBOX', {}), db };
}

describe('toAppInboxRowNumber', () => {
    it.each([['1', 1], ['41', 41], ['9007199254740991', Number.MAX_SAFE_INTEGER]])(
        'reads the row id %s as its number',
        (id, rowNumber) => {
            expect(toAppInboxRowNumber(entryWithDb({ id }))).toBe(rowNumber);
        }
    );

    it.each(['', '0', '-1', '+1', '007', ' 5', '5 ', '5.0', '1e3', '0x10', 'abc', '9007199254740992', '9007199254740993'])(
        'refuses the row id %j, which no inbox row holds as a number',
        (id) => {
            expect(() => toAppInboxRowNumber(entryWithDb({ id }))).toThrow(TypeError);
        }
    );

    it('refuses an entry the store gave no row id', () => {
        expect(() => toAppInboxRowNumber(entryWithDb(undefined))).toThrow(TypeError);
    });
});
