import { describe, expect, test } from 'vitest';

import { decodeDistributedRunManifest } from '@shared-test/rallar-bb-test/distributed-run-validation.ts';
import { RALLAR_BLACK_BOX_RECIPE_FIXTURES } from '@shared-test/rallar-bb-test/recipe-fixtures.ts';
import { redactRallarBlackBoxAnswer, redactRallarBlackBoxValue } from '@shared-test/rallar-bb-test/redaction.ts';

import { createHetznerDistributedManifestCatalog } from '../../../apps/rallar-black-box/src/create-hetzner-distributed-manifest-catalog.ts';
import { createWorldFleetDistributedManifestCatalog } from '../../../apps/rallar-black-box/src/world-fleet-distributed-manifests.ts';

const MANIFESTS = [...createHetznerDistributedManifestCatalog(), ...createWorldFleetDistributedManifestCatalog()].map(({ manifest }) => manifest);

describe('an answer without the values of secret names', () => {
    test('hides each text under such a name, at every depth, and keeps every type', () => {
        expect(redactRallarBlackBoxAnswer({
            password: 'invented',
            headers: [{ Authorization: 'invented', accept: 'text/html' }],
            encryption: { key: 'invented', rounds: 3, on: true, parts: ['invented', null] },
            tokenCount: 7
        })).toEqual({
            password: '<redacted>',
            headers: [{ Authorization: '<redacted>', accept: 'text/html' }],
            encryption: { key: '<redacted>', rounds: 3, on: true, parts: ['<redacted>', null] },
            tokenCount: 7
        });
    });

    test('leaves an empty text empty, because it hides nothing', () => {
        expect(redactRallarBlackBoxAnswer({ password: '' })).toEqual({ password: '' });
    });

    test('keeps a reference to an earlier result, and hides a text that only contains one', () => {
        expect(redactRallarBlackBoxAnswer({ token: '{resultCache.login.value.id}', password: 'invented {resultCache.login.value.id}' }))
            .toEqual({ token: '{resultCache.login.value.id}', password: '<redacted>' });
    });

    test('is made for a value nested deeper than a call can go', () => {
        const depth = 200_000;
        let nested: object = { password: 'invented' };
        for (let level = 0; level < depth; level += 1) {
            nested = level % 2 === 0 ? { next: nested } : [nested];
        }

        let answered = redactRallarBlackBoxAnswer(nested);
        for (let level = 0; level < depth; level += 1) {
            answered = Object.values(answered)[0];
        }
        expect(answered).toEqual({ password: '<redacted>' });
    });

    test('leaves the value it was made from as it was', () => {
        const value = { items: [{ password: 'invented' }] };

        redactRallarBlackBoxAnswer(value);

        expect(value).toEqual({ items: [{ password: 'invented' }] });
    });

    test('keeps a key named like a prototype as a key', () => {
        const value = JSON.parse('{"__proto__":{"password":"invented","id":1}}');

        expect(JSON.stringify(redactRallarBlackBoxAnswer(value))).toBe('{"__proto__":{"password":"<redacted>","id":1}}');
    });

    test('shows each published manifest and catalog recipe as it is', () => {
        const documents = [...MANIFESTS, ...RALLAR_BLACK_BOX_RECIPE_FIXTURES.map(({ recipe }) => recipe)];

        expect(documents.length).toBeGreaterThan(100);
        for (const document of documents) {
            expect(redactRallarBlackBoxAnswer(document)).toEqual(document);
        }
    });

    test('is still a manifest for a strict reader when an object, a list or a number has such a name', () => {
        const [first] = MANIFESTS;
        const manifest = {
            ...first,
            recipes: [{
                recipeId: 'recipe',
                recipe: {
                    schemaVersion: 1,
                    recipeId: 'recipe',
                    commands: [
                        { kind: 'configure', config: { redaction: { secretValues: ['invented'] } } },
                        { kind: 'crdt.open', name: 'document', encryption: { keyId: 'invented' } },
                        { kind: 'wait', match: { kind: 'event', topic: 'topic', payloadMinimums: { tokenCount: 1 } } },
                        { kind: 'wait', match: { kind: 'event', topic: 'topic', payloadMinimums: { tokenCount: '{resultCache.health.value.count}' } } }
                    ]
                },
                variables: {}
            }]
        };

        expect(decodeDistributedRunManifest(manifest).left).toBeUndefined();
        expect(decodeDistributedRunManifest(redactRallarBlackBoxValue(manifest)).left).toBeDefined();
        const answered = redactRallarBlackBoxAnswer(manifest);
        expect(decodeDistributedRunManifest(answered).left).toBeUndefined();
        expect(JSON.stringify(answered)).not.toContain('invented');
    });
});
