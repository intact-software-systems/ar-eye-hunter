import { describe, expect, it } from 'vitest';
import {
    createFullStackPageServer,
    readFullStackPageBuild
} from '../../../apps/rallar-black-box/playwright-full-stack-page-server.ts';
import rootPackage from '../../../package.json' with { type: 'json' };

const input = {
    workspace: 'rallar-black-box',
    spaBaseUrl: 'http://localhost:5177',
    apiBaseUrl: 'http://localhost:18080',
    reuseExistingServer: true
} as const;

describe('rallar-black-box full-stack page server', () => {
    it('serves the development build unless a run names another', () => {
        expect(readFullStackPageBuild({})).toBe('development');
        expect(readFullStackPageBuild({ RALLAR_BLACK_BOX_PAGE_BUILD: ' production ' })).toBe('production');
        expect(() => readFullStackPageBuild({ RALLAR_BLACK_BOX_PAGE_BUILD: 'prod' })).toThrow(
            'RALLAR_BLACK_BOX_PAGE_BUILD'
        );
    });

    it('starts the dev server on the page port', () => {
        const server = createFullStackPageServer({ ...input, build: 'development' });
        expect(server.command).toBe('cd ../.. && npm --workspace rallar-black-box run dev -- --port 5177 --force');
        expect(server.env).toEqual({ VITE_RALLAR_API_BASE_URL: 'http://localhost:18080' });
        expect(server.url).toBe('http://localhost:5177');
        expect(server.reuseExistingServer).toBe(true);
    });

    it('builds and previews the production page, and never takes a dev server already on the port for it', () => {
        const server = createFullStackPageServer({ ...input, build: 'production' });
        expect(server.command).toBe(
            'cd ../.. && npm --workspace rallar-black-box run build && ' +
                'npm --workspace rallar-black-box run preview -- --host 127.0.0.1 --strictPort --port 5177'
        );
        expect(server.reuseExistingServer).toBe(false);
    });

    it('waits for the headless page at its own path', () => {
        const server = createFullStackPageServer({
            ...input,
            workspace: 'rallar-black-box-headless',
            build: 'development'
        });
        expect(server.url).toBe('http://localhost:5177/headless/');
    });

    it.each(['memory', 'postgres'] as const)('runs the ALM lane over %s on the production page', (mode) => {
        const script = rootPackage.scripts[`test:rallar:full-stack:${mode}:alm`];
        expect(script).toContain('RALLAR_BLACK_BOX_PAGE_BUILD=production ');
    });
});
