import { fileURLToPath } from 'node:url';
import { assertDeclaredNodeVersion } from '../assert-declared-node-version.ts';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

assertDeclaredNodeVersion();

export default {
    resolve: {
        alias: {
            '@shared-web': `${repoRoot}/packages/shared-web`,
            '@shared-server': `${repoRoot}/packages/shared-server`,
            '@shared': `${repoRoot}/packages/shared`,
            '@shared-graph': `${repoRoot}/packages/shared-graph`,
            '@shared-test': `${repoRoot}/packages/shared-test`,
            '@ar-eye-hunter': `${repoRoot}/packages/ar-eye-hunter`,
            '@relic-hunters': `${repoRoot}/packages/relic-hunters`
        }
    },
    test: {
        environment: 'node',
        globals: true,
        reporters: process.env.RALLAR_REQUIRE_POSTGRES_EXECUTION === '1'
            ? ['default', `${repoRoot}/scripts/postgres-test-execution-reporter.mjs`]
            : ['default'],
        setupFiles: [`${repoRoot}/packages/tests/setup-vitest.ts`]
    }
};
