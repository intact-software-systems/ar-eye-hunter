import { describe, expect, it } from 'vitest';

import { toLineKind } from '../../../../../../tests/playwright/alm/edge-reliable-rtc/joint-trial/compute-way-lines.ts';

describe('what a changed line of a way counts as', () => {
    it.each([
        ['packages/shared/alm/edge-delivery/edge-delivery.ts', 'product'],
        ['packages/shared-web/bundle-budgets.json', 'product'],
        ['apps/api-v1/src/main.ts', 'product'],
        ['packages/shared/some-feature/README.md', 'docs'],
        ['packages/shared-test/docs/some-schema.md', 'docs'],
        ['packages/tests/shared/al-contracts/al-policy.test.ts', 'tests'],
        ['packages/shared-test/black-box-runner/browser/connection-policy.ts', 'tests'],
        ['apps/rallar-black-box/playwright.full-stack-edge-delivery.config.ts', 'tests'],
        ['apps/api-v1/test/group-state/read-routes.test.ts', 'tests'],
        ['package.json', 'other']
    ])('%s: %s', (path, kind) => {
        expect(toLineKind(path)).toBe(kind);
    });
});
