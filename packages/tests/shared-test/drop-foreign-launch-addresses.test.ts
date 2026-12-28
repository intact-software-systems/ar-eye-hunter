import { describe, expect, it } from 'vitest';

import { resolvePageBootstrapConfig } from '../../shared-test/rallar-bb-test/browser-control-agent-config.ts';

const env = {
    VITE_RALLAR_API_BASE_URL: 'https://api.own.test',
    VITE_RALLAR_CONTROL_URL: 'wss://control.own.test/control'
};

function resolveAt(hostname: string, params: Readonly<Record<string, string>>) {
    return resolvePageBootstrapConfig({ search: `?${new URLSearchParams(params)}`, env, hash: '', hostname });
}

describe('addresses in the link of a page', () => {
    it('are used when the page was built with their origin', () => {
        const config = resolveAt('page.own.test', {
            apiBaseUrl: 'https://API.own.test:443/',
            controlUrl: 'wss://control.own.test/control',
            reportUploadUrl: 'https://control.own.test/runs/run/report'
        });

        expect(config).toMatchObject({
            apiBaseUrl: 'https://API.own.test:443/',
            controlUrl: 'wss://control.own.test/control',
            finalReportUploadUrl: 'https://control.own.test/runs/run/report',
            issues: []
        });
    });

    it.each([
        'https://other.test',
        'http://api.own.test',
        'https://api.own.test:8443',
        'https://api.own.test.',
        'https://api.own.test.other.test',
        'https://api.own.test@other.test',
        'https://user@api.own.test',
        'https://other.test\\@api.own.test',
        '//other.test',
        '//api.own.test',
        '/other',
        'api.own.test',
        'javascript:alert(1)',
        'http://localhost:8080',
        'http://127.0.0.1:8080'
    ])('are not used on a hosted page when they are %s', (address) => {
        const config = resolveAt('page.own.test', { apiBaseUrl: address, controlUrl: address, reportUploadUrl: address });

        expect(config).toMatchObject({ apiBaseUrl: env.VITE_RALLAR_API_BASE_URL, controlUrl: env.VITE_RALLAR_CONTROL_URL });
        expect(config.finalReportUploadUrl).toBeUndefined();
        expect(config.issues.map((issue) => issue.launchKey)).toEqual(['controlUrl', 'apiBaseUrl', 'reportUploadUrl']);
        // The page shows the message, so it does not repeat what the link says.
        expect(JSON.stringify(config.issues)).not.toContain(address);
    });

    it.each(['localhost', '127.0.0.1', '[::1]', 'page.localhost'])('are any loopback address on a page served from %s, and no other', (hostname) => {
        for (const address of ['http://localhost:8080', 'http://127.0.0.1:9999', 'http://[::1]:8080', 'http://api.localhost:1']) {
            expect(resolveAt(hostname, { apiBaseUrl: address })).toMatchObject({ apiBaseUrl: address, issues: [] });
        }
        expect(resolveAt(hostname, { apiBaseUrl: 'https://other.test' })).toMatchObject({
            apiBaseUrl: env.VITE_RALLAR_API_BASE_URL,
            issues: [{ launchKey: 'apiBaseUrl' }]
        });
    });

    it('are not used when a second one with the same name is foreign', () => {
        const search = `?apiBaseUrl=${encodeURIComponent('https://api.own.test')}&apiBaseUrl=${encodeURIComponent('https://other.test')}`;

        expect(resolvePageBootstrapConfig({ search, env, hash: '', hostname: 'page.own.test' }).issues).toHaveLength(1);
    });

    it('are not used on a page that was built with none', () => {
        const config = resolvePageBootstrapConfig({ search: '?controlUrl=ws://localhost:5180/control', env: {}, hash: '', hostname: 'page.own.test' });

        expect(config.issues).toHaveLength(1);
    });
});
