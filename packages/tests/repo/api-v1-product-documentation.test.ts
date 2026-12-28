import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '../../..');
const apiReference = readFileSync(path.join(repoRoot, 'docs/rallar-api-reference.md'), 'utf8');
const rttReporting = readFileSync(path.join(repoRoot, 'docs/rallar-rtc-rtt-reporting.md'), 'utf8');
const environmentVariables = readFileSync(path.join(repoRoot, 'docs/environment-variables.md'), 'utf8');

describe('API-v1 product documentation', () => {
    it('describes the implemented graph topology REST and recompute behavior', () => {
        expect(apiReference).toMatch(/\/graphs\/global/);
        expect(apiReference).toMatch(/\/topology\/reconfigure/);
        expect(rttReporting).toMatch(/REST reconfigure/i);
        expect(rttReporting).toMatch(/shared recompute path/i);
    });

    it('describes the implemented admin operations REST auth and safety behavior', () => {
        expect(apiReference).toMatch(/\/api\/admin\/operations\/overview/);
        expect(apiReference).toMatch(/\/api\/admin\/operations\/maintenance\/prune-expired/);
        expect(apiReference).toMatch(/payloads redacted/i);
        expect(environmentVariables).toMatch(/admin operations/);
        expect(environmentVariables).toMatch(/platform-admin allow-list/i);
    });

    it('describes the implemented SPA statistics REST auth and safety behavior', () => {
        expect(apiReference).toMatch(/\/stats\/summary/);
        expect(apiReference).toMatch(/\/stats\/me\/realtime/);
        expect(apiReference).toMatch(/strict read auth independent/i);
        expect(apiReference).toMatch(/does not expose admin operations/i);
        expect(environmentVariables).toMatch(/SPA statistics/i);
    });
});
