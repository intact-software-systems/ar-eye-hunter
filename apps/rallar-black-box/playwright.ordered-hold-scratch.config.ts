// SCRATCH, removed before #1243 is ready.
import base from './playwright.full-stack.config.ts';
export default {
    ...base,
    testDir: '../../tests/playwright/ordered-hold-scratch',
    testMatch: /reconnect-outage\.spec\.ts/,
    projects: base.projects!.map((p) => ({
        ...p,
        use: { ...p.use, launchOptions: { ...p.use?.launchOptions, executablePath: '/opt/pw-browsers/chromium' } }
    }))
};
