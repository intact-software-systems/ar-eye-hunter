import { describe, expect, it } from 'vitest';

import {
    validateCreationPublicationGrants
} from '@shared-server/rallar-system/group-state/mutation/command-validation/validate-group-mutation-operation-input.ts';

describe('validateCreationPublicationGrants', () => {
    it('names the first problem of a declared grant', () => {
        const issues = validateCreationPublicationGrants({ feed: { publish: true, extra: 1, more: 2 } });

        expect(issues.map((issue) => issue.message)).toEqual([
            'Group createGroup publicationGrants is invalid: $["feed"]: Rallar user WS topic must start with app. or room..'
        ]);
    });

    it('shortens the text of a very long topic id', () => {
        const [issue] = validateCreationPublicationGrants({ ['x'.repeat(1_000)]: { publish: true } });

        expect(issue?.message.length).toBeLessThan(600);
    });

    it('accepts a declared grant of a user topic', () => {
        expect(validateCreationPublicationGrants({ 'room.feed': { publish: true, subscribe: false } })).toEqual([]);
    });
});
