import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { computePageHeaders, toHeadersFile, type PageHeadersInput } from '../../../../scripts/page-headers/compute-page-headers.ts';

const page: PageHeadersInput = {
    needs: { camera: false, compilesSchemas: false, unpacksTextures: false },
    html: '<!doctype html><script type="module" src="/assets/game.js"></script>',
    apiBaseUrl: undefined
};

describe('the headers of a game page', () => {
    it('allows script, style and traffic from the page\'s own origin alone', () => {
        const policy = readPolicy(page);

        expect(policy.get('default-src')).toBe('\'none\'');
        expect(policy.get('script-src')).toBe('\'self\'');
        expect(policy.get('style-src')).toBe('\'self\'');
        expect(policy.get('connect-src')).toBe('\'self\'');
        expect(policy.get('frame-ancestors')).toBe('\'none\'');
    });

    it('allows the API of the build over HTTP and WebSocket, and no path of it', () => {
        expect(readPolicy({ ...page, apiBaseUrl: 'https://api.example.test/v1' }).get('connect-src'))
            .toBe('\'self\' https://api.example.test wss://api.example.test');
        expect(readPolicy({ ...page, apiBaseUrl: 'http://localhost:18084' }).get('connect-src'))
            .toBe('\'self\' http://localhost:18084 ws://localhost:18084');
    });

    it.each(['localhost:8080', 'https://*.example.test', 'ftp://api.example.test'])('stops the build on the API address %s', (apiBaseUrl) => {
        expect(() => computePageHeaders({ ...page, apiBaseUrl })).toThrow('VITE_RALLAR_API_BASE_URL');
    });

    it('keeps the page on HTTPS for its own address alone', () => {
        expect(computePageHeaders(page)['Strict-Transport-Security']).toBe('max-age=31536000');
    });

    it('allows exactly the inline scripts and styles that the finished page holds', () => {
        const script = 'start();\nplay();';
        const style = 'body{margin:0}';
        const policy = readPolicy({
            ...page,
            html: `${page.html}<style>${style}</style><script type="module">${script}</script>`
        });

        expect(policy.get('script-src')).toBe(`'self' '${toSha256(script)}'`);
        expect(policy.get('style-src')).toBe(`'self' '${toSha256(style)}'`);
    });

    it('gives a page only what it needs more', () => {
        const needs = { camera: true, compilesSchemas: true, unpacksTextures: true };
        const policy = readPolicy({ ...page, needs });

        expect(policy.get('script-src')).toBe('\'self\' \'unsafe-eval\'');
        expect(policy.get('connect-src')).toBe('\'self\' blob:');
        expect(computePageHeaders({ ...page, needs })['Permissions-Policy']).toContain('camera=(self)');
        expect(computePageHeaders(page)['Permissions-Policy']).toContain('camera=()');
    });

    it('writes one rule for every address, with lines that Cloudflare accepts', () => {
        const lines = toHeadersFile(computePageHeaders(page)).trimEnd().split('\n');

        expect(lines[0]).toBe('/*');
        expect(lines).toContain('  X-Content-Type-Options: nosniff');
        // Cloudflare ignores a longer line.
        expect(lines.every((line) => line.length <= 2_000)).toBe(true);
    });
});

function readPolicy(input: PageHeadersInput): ReadonlyMap<string, string> {
    const directives = computePageHeaders(input)['Content-Security-Policy'].split('; ');
    return new Map(directives.map((directive) => {
        const [name, ...sources] = directive.split(' ');
        return [name, sources.join(' ')];
    }));
}

function toSha256(content: string): string {
    return `sha256-${createHash('sha256').update(content).digest('base64')}`;
}
