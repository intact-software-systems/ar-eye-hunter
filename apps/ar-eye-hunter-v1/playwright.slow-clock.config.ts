import base from './playwright.config.ts';
export default {
    ...base,
    timeout: 420_000,
    reporter: [['list']],
    use: { ...base.use, trace: 'off', screenshot: 'off' },
    projects: [{ name: 'slow', testMatch: '**/slow-clock.spec.ts', use: base.projects?.[0]?.use }]
};
