import path from 'node:path';

import { defineConfig } from 'vitest/config';
import { assertDeclaredNodeVersion } from './packages/tests/assert-declared-node-version';

process.chdir(__dirname);

assertDeclaredNodeVersion();

const SUITE_TESTS = [
    'packages/tests/**/*.test.ts',
    'packages/shared-rtc-bench/tests/**/*.test.ts',
    'apps/rallar-table/tests/**/*.test.{ts,tsx}',
    'apps/relic-hunters-v1/tests/**/*.test.ts'
];
const EXCLUDED_TESTS = [
    'packages/tests/hetzner/live-alerts/**',
    'packages/tests/shared-server/integration/**',
    'packages/tests/shared-test/scenario-black-box-rtc-config.test.ts',
    'packages/tests/shared-test/rtc-client-provider/**'
];
// Tests of what the documents say. They take seconds and read documents by name or by folder, so the gate runs them in
// a lane of their own, and beside an earlier green run that still counts (TOOL7).
const DOCUMENTATION_TESTS = [
    'packages/tests/repo/api-v1-product-documentation.test.ts',
    'packages/tests/repo/general-agent-guidance/**/*.test.ts',
    'packages/tests/repo/organizing-repository-structure/**/*.test.ts',
    'packages/tests/repo/rallar-authoritative-mutation-guidance-integrity.test.ts',
    'packages/tests/repo/rallar-code-writing/**/*.test.ts',
    'packages/tests/repo/rallar-group-documentation.test.ts',
    'packages/tests/repo/rallar-skill-app-examples-integrity.test.ts',
    'packages/tests/repo/rallar-skill-plugin-publication-integrity.test.ts',
    'packages/tests/repo/repo-code-style-*-integrity.test.ts',
    'packages/tests/repo/repository-governance.test.ts',
    'packages/tests/repo/validation-evidence/build-affecting-markdown-coverage.test.ts',
    'packages/tests/shared-test/alm-carrier-matrix.test.ts'
];
// Benchmark-evidence and repository tooling tests hold about two thirds of the suite's run time, so
// the Release Gate runs them in a lane of their own. `vitest run` without --project still runs every one.
// A test that lists the folder of all apps or packages is here too, because this lane always runs (TOOL9).
const TOOLING_TESTS = [
    'packages/shared-rtc-bench/tests/architecture/rtc-benchmark-package-boundaries.test.ts',
    'packages/tests/rallar-black-box/live-rtc-three-browser-script-gates.test.ts',
    'packages/tests/shared-test/hosted-caddy/**/*.test.ts',
    'packages/tests/shared-web/page-bundle/page-bundle-alias.test.ts',
    'packages/tests/shared-server/performance/**/*.test.ts',
    'packages/tests/repo/**/*.test.ts',
    'packages/tests/hetzner/**/*.test.ts'
];

export default defineConfig({
    root: __dirname,
    resolve: {
        alias: {
            '@ar-eye-hunter/relic-hunters': path.resolve(__dirname, 'packages/relic-hunters'),
            '@ar-eye-hunter': path.resolve(__dirname, 'packages/ar-eye-hunter'),
            '@shared-react': path.resolve(__dirname, 'packages/shared-react'),
            '@shared-web': path.resolve(__dirname, 'packages/shared-web'),
            '@shared-server': path.resolve(__dirname, 'packages/shared-server'),
            '@shared': path.resolve(__dirname, 'packages/shared'),
            '@shared-graph': path.resolve(__dirname, 'packages/shared-graph'),
            '@shared-test': path.resolve(__dirname, 'packages/shared-test'),
            '@relic-hunters': path.resolve(__dirname, 'packages/relic-hunters')
        }
    },

    test: {
        environment: 'node',
        globals: true,
        setupFiles: ['packages/tests/setup-vitest.ts'],
        projects: [
            {
                extends: true,
                test: { name: 'tooling', include: TOOLING_TESTS, exclude: [...EXCLUDED_TESTS, ...DOCUMENTATION_TESTS] }
            },
            {
                extends: true,
                test: { name: 'docs', include: DOCUMENTATION_TESTS, exclude: EXCLUDED_TESTS }
            },
            {
                extends: true,
                test: {
                    name: 'unit',
                    include: SUITE_TESTS,
                    exclude: [...EXCLUDED_TESTS, ...DOCUMENTATION_TESTS, ...TOOLING_TESTS]
                }
            }
        ]
    }
});
