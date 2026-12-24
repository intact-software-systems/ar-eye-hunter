import { readFileSync } from 'node:fs';
import path from 'node:path';

// Below the major in `.nvmrc` there is no native `Temporal`: `setup-vitest.ts` installs the polyfill, and
// every test that calls `vi.useFakeTimers()` fails with "Cannot redefine property: Now" (TOOL1). Each
// Vitest configuration that loads that setup file calls this first, so the run stops with the reason.
export function assertDeclaredNodeVersion(): void {
    const declared = readFileSync(path.resolve(__dirname, '../../.nvmrc'), 'utf8').trim();
    const requiredMajor = Number(declared);

    if (!Number.isInteger(requiredMajor)) {
        throw new Error(`.nvmrc must name one Node major, found "${declared}"`);
    }
    if (Number(process.versions.node.split('.')[0]) < requiredMajor) {
        throw new Error(
            `This repository needs Node >=${requiredMajor} (.nvmrc), running v${process.versions.node}`
        );
    }
}
