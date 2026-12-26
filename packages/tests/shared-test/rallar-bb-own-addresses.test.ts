import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, test } from 'vitest';

import type { RallarBlackBoxBrowserRallarRuntime } from '@shared-test/rallar-bb-test/browser/browser-command-contracts.ts';
import type { ControlClientIdentity } from '@shared-test/rallar-bb-test/control-protocol.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import { createCommandAddressCheck } from '@shared-test/rallar-bb-test/own-addresses/create-own-address-check.ts';
import { toOwnAddressEnvironment } from '@shared-test/rallar-bb-test/own-addresses/to-own-address-environment.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestConfig,
    RallarBlackBoxTestRecord,
    RallarBlackBoxTestResult
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { RALLAR_BLACK_BOX_RECIPE_FIXTURES } from '@shared-test/rallar-bb-test/recipe-fixtures.ts';
import { decodeRecord } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';

import { createBrowserRallarRequiredMethodsTestDouble } from './browser-rallar-required-methods-test-double.ts';

const API = 'https://api.own.test';
const CONTROL = 'wss://control.own.test';
const PAGE = {
    env: { VITE_RALLAR_API_BASE_URL: API, VITE_RALLAR_CONTROL_URL: `${CONTROL}/control`, VITE_RALLAR_REPORT_UPLOAD_URL: 'https://report.own.test' },
    hostname: 'page.own.test'
};
const IDENTITY: ControlClientIdentity = { runId: 'run', agentId: 'agent' };
const OWN_CONFIG: RallarBlackBoxTestConfig = { runId: 'run', agentId: 'agent', apiBaseUrl: API, rallar: { apiBaseUrl: API } };
const SOURCE_ROOT = resolve(process.cwd(), 'packages/shared-test/rallar-bb-test');

interface Contact {
    readonly way: 'fetch' | 'socket' | 'sdk';
    readonly address: string;
    readonly redirect?: RequestRedirect;
}

interface PageInput {
    readonly hostname?: string;
    /** What the agent fills in for the values of its session. */
    readonly agentValue?: string;
}

/** The page's real command runtime, with every way out of it recorded and none taken. */
function createPage({ hostname = PAGE.hostname, agentValue = 'alice' }: PageInput = {}) {
    const contacts: Contact[] = [];
    const recordSdk = async (input: RallarBlackBoxTestRecord) => {
        const rallar = decodeRecord(input.rallar);
        contacts.push({ way: 'sdk', address: String(input.apiBaseUrl ?? rallar?.apiBaseUrl) });
        return {};
    };
    const rallarRuntime: RallarBlackBoxBrowserRallarRuntime = {
        ...createBrowserRallarRequiredMethodsTestDouble(),
        authenticate: (config) => recordSdk({ ...config }),
        connect: (config) => recordSdk({ ...config }),
        send: async () => ({}),
        refreshRoom: async () => ({}),
        close: async () => ({}),
        health: async () => ({}),
        crdt: {
            open: recordSdk,
            apply: recordSdk,
            read: recordSdk,
            sync: recordSdk,
            health: recordSdk,
            wait: recordSdk,
            undo: recordSdk,
            redo: recordSdk,
            close: recordSdk,
            destroy: recordSdk
        }
    };
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
        isOwnAddress: createCommandAddressCheck({ env: PAGE.env, hostname }),
        rallarRuntime,
        readSession: () => ({
            clientId: agentValue,
            username: agentValue,
            sessionId: agentValue,
            accessToken: 'token',
            expiresAtEpochMs: Number.MAX_SAFE_INTEGER
        }),
        fetch: Object.assign(async (address: string | URL | Request, init?: RequestInit) => {
            contacts.push({ way: 'fetch', address: String(address), ...(init?.redirect ? { redirect: init.redirect } : {}) });
            return Response.json({ ticket: agentValue });
        }, { preconnect: () => undefined }),
        webSocketFactory: (address) => {
            contacts.push({ way: 'socket', address });
            throw new Error('This test opens no socket.');
        }
    });
    const runFromControl = async (...commands: readonly RallarBlackBoxTestCommand[]): Promise<readonly RallarBlackBoxTestResult[]> => {
        const results: RallarBlackBoxTestResult[] = [];
        for (const command of commands) {
            results.push(await runtime.run(command, IDENTITY));
        }
        return results;
    };
    return { runtime, rallarRuntime, contacts, runFromControl };
}

/** The origins a browser would contact; an address of another scheme opens nothing. */
function toContactedHosts(contacts: readonly Contact[]): readonly string[] {
    return contacts
        .map(({ address }) => URL.parse(address, 'https://page.own.test'))
        .filter((url) => url !== null && ['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol))
        .map((url) => url!.host);
}

function request(address: Readonly<{ url?: string; path?: string; }>): RallarBlackBoxTestCommand {
    return { kind: 'http.request', request: address };
}

const configure = (config: RallarBlackBoxTestConfig): RallarBlackBoxTestCommand => ({ kind: 'configure', config });

describe('a command of the control server', () => {
    test.each([
        { path: '/api/config' },
        { path: '/api/groups/{runId}/members/{auth.clientId}?agent={agentId}' },
        { path: `${API}/api/config` },
        { url: 'HTTPS://api.own.test/{runId}' },
        { url: '{config.apiBaseUrl}/api/config/{runId}' },
        { url: '%7Bconfig.apiBaseUrl%7D/api/config' }
    ])('reaches an address the page was built with: %o', async (address) => {
        const page = createPage();

        const [, result] = await page.runFromControl(configure(OWN_CONFIG), request(address));

        expect(result.status).toBe('ok');
        expect(page.contacts).toEqual([
            expect.objectContaining({ way: 'fetch', address: expect.stringMatching(/^https:\/\/api\.own\.test\//i), redirect: 'error' })
        ]);
    });

    test.each([
        { url: 'https://other.test/x' },
        { url: 'http://api.own.test/x' },
        { url: 'https://control.own.test/runs' },
        { url: 'https://report.own.test/x' },
        { url: 'https://api.own.test:8443/x' },
        { url: 'https://api.own.test@other.test/x' },
        { url: 'https://name@api.own.test/x' },
        { url: '//other.test/x' },
        { url: 'https:other.test' },
        { url: '\thttps://other.test' },
        { url: '{config.apiBaseUrl}.other.test/x' },
        { url: '{config.apiBaseUrl}@other.test/x' },
        { url: '%7Bconfig.apiBaseUrl%7D.other.test/x' },
        { url: 'https://{agentId}/x' },
        { url: 'blob:https://api.own.test/x' },
        { path: 'https://other.test/x' },
        { path: '//other.test/x' },
        { path: '\\\\other.test/x' },
        { path: '/\t/other.test/x' },
        { url: '', path: 'https://other.test/{auth.accessToken}' }
    ])('does not reach another address with a request: %o', async (address) => {
        const page = createPage();

        const [, result] = await page.runFromControl(configure(OWN_CONFIG), request(address));

        expect(result.status).toBe('failed');
        expect(page.contacts).toEqual([]);
    });

    test('opens a WebSocket to an own address only', async () => {
        const page = createPage();

        await page.runFromControl(
            configure(OWN_CONFIG),
            { kind: 'ws.open', url: '{config.wsBaseUrl}/api/ws' },
            { kind: 'ws.open', url: `${CONTROL}/control` },
            { kind: 'ws.open', url: 'wss://report.own.test/' },
            { kind: 'ws.open', url: '{config.wsBaseUrl}.other.test/' },
            { kind: 'ws.open', url: 'wss://other.test/{auth.clientId}' }
        );

        expect(page.contacts).toEqual([
            { way: 'socket', address: 'wss://api.own.test/api/ws' },
            { way: 'socket', address: `${CONTROL}/control` }
        ]);
    });

    test.each<RallarBlackBoxTestConfig>([
        { apiBaseUrl: 'https://other.test' },
        { rallar: { apiBaseUrl: 'https://other.test' } },
        { rallar: { wsBaseUrl: 'wss://other.test' } },
        { apiBaseUrl: API, rallar: { apiBaseUrl: API, wsBaseUrl: 'wss://other.test' } },
        { rallar: { apiBaseUrl: ['https://other.test'] } },
        { rallar: { apiBaseUrl: { href: 'https://other.test' } } },
        { apiBaseUrl: '\u00a0https://other.test' },
        { apiBaseUrl: '//other.test' },
        { apiBaseUrl: 'wss://control.own.test' },
        { rallar: { apiBaseUrl: 'wss://api.own.test' } },
        { apiBaseUrl: 'https://{agentId}' },
        { apiBaseUrl: `https://other.test/${'/'.repeat(200_000)}x` }
    ])('sets no other server address for later commands (case %#)', async (config) => {
        const page = createPage();
        await page.runtime.run(configure(OWN_CONFIG));

        const [result] = await page.runFromControl(configure({ ...config, actor: 'changed' }));

        expect(result).toMatchObject({ status: 'failed', error: { code: 'RALLAR_BLACK_BOX_FOREIGN_ADDRESS' } });
        expect(page.runtime.state().currentConfig).toEqual(OWN_CONFIG);
        await page.runtime.run(request({ path: '/api/config' }));
        expect(toContactedHosts(page.contacts)).toEqual(['api.own.test']);
    });

    test.each([{ address: ' ' }, { address: null }, { address: undefined }])(
        'may leave a server address empty: %o',
        async ({ address }) => {
            const [result] = await createPage().runFromControl(configure({ rallar: { apiBaseUrl: address, wsBaseUrl: address } }));

            expect(result.status).toBe('ok');
        }
    );

    test('gives the page no other server address to connect to', async () => {
        const page = createPage();

        const results = await page.runFromControl(
            configure(OWN_CONFIG),
            { kind: 'rtc.connect', rallar: { apiBaseUrl: 'https://other.test' } },
            // As the wire can bring it, beside the typed fields.
            JSON.parse('{"kind":"crdt.open","name":"document","apiBaseUrl":"https://other.test"}'),
            { kind: 'crdt.open', name: 'document', rallar: { apiBaseUrl: 'https://other.test' } },
            { kind: 'rtc.connect' }
        );

        expect(results.map(({ status }) => status)).toEqual(['ok', 'failed', 'failed', 'failed', 'ok']);
        expect(page.contacts).toEqual([{ way: 'sdk', address: API }]);
    });

    test.each([
        { runId: 'https://other.test' },
        { agentId: '//other.test' },
        { runId: 'https:' },
        { agentId: '\\\\other.test' }
    ])('sets no id that would lead a later path to another server: %o', async (ids) => {
        const page = createPage();
        await page.runtime.run(configure(OWN_CONFIG));

        const [result] = await page.runFromControl(configure(ids));
        await page.runtime.run(request({ path: '{runId}/x' }));
        await page.runtime.run(request({ path: '/{agentId}/x' }));

        expect(result).toMatchObject({ status: 'failed', error: { code: 'RALLAR_BLACK_BOX_FOREIGN_ADDRESS' } });
        expect(toContactedHosts(page.contacts)).toEqual(['api.own.test', 'api.own.test']);
    });

    test('is held to the rule at every depth and keeps it when the page runs its recipe again', async () => {
        const page = createPage();
        const recipe = { schemaVersion: 1 as const, recipeId: 'recipe', commands: [request({ url: 'https://other.test' })] };

        const results = await page.runFromControl(
            { kind: 'recipe.run', recipe },
            { kind: 'loop', count: 1, commands: [{ kind: 'parallel', groups: [{ groupId: 'group', commands: recipe.commands }] }] },
            { kind: 'recipe.load', recipe }
        );
        const repeated = await page.runtime.run({ kind: 'recipe.run' });

        expect(results.map(({ status }) => status)).toEqual(['failed', 'failed', 'ok']);
        expect(repeated.status).toBe('failed');
        expect(page.contacts).toEqual([]);
    });

    test('uses an address the operator typed only when the page was built with it', async () => {
        const page = createPage();
        await page.runtime.run(configure({ apiBaseUrl: 'https://typed.test' }));

        await page.runtime.run(request({ path: '/x' }));
        const [refused, clock] = await page.runFromControl(request({ path: '/x' }), { kind: 'clock.offset' });

        expect(refused.status).toBe('failed');
        expect(clock.status).toBe('failed');
        expect(page.contacts).toEqual([{ way: 'fetch', address: 'https://typed.test/x' }]);
    });

    test('reaches loopback addresses on a page served from one', async () => {
        const local = createPage({ hostname: 'localhost' });
        const hosted = createPage();
        const command = request({ url: 'http://127.0.0.1:8080/api/config' });

        await local.runFromControl(command);
        await hosted.runFromControl(command);

        expect(toContactedHosts(local.contacts)).toEqual(['127.0.0.1:8080']);
        expect(hosted.contacts).toEqual([]);
    });

    test('contacts own hosts only, whatever its texts and the agent\'s values are', async () => {
        const random = createRandom(1_401);
        const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
        const compose = (length: number) => Array.from({ length: 1 + Math.floor(random() * length) }, () => pick(ADDRESS_PARTS)).join('');
        const contacted = new Set<string>();
        let contacts = 0;
        for (let round = 0; round < 3_000; round += 1) {
            const page = createPage({ agentValue: pick(AGENT_VALUES) });
            await page.runtime.run(configure({ runId: pick(AGENT_VALUES), agentId: pick(AGENT_VALUES) }));
            await page.runFromControl(
                configure({
                    rallar: { apiBaseUrl: pick([API, API, compose(3)]), wsBaseUrl: pick([undefined, compose(3)]) }
                }),
                pick<RallarBlackBoxTestCommand>([
                    request({ url: compose(4) }),
                    request({ path: compose(4) }),
                    request({ url: compose(2), path: compose(3) }),
                    { kind: 'ws.open', url: compose(4) },
                    { kind: 'rtc.connect', rallar: { apiBaseUrl: compose(3) } }
                ])
            );
            contacts += page.contacts.length;
            toContactedHosts(page.contacts).forEach((host) => contacted.add(host));
        }

        expect(contacts).toBeGreaterThan(300);
        // An empty server address is the page itself.
        expect([...contacted].sort()).toEqual(['api.own.test', 'control.own.test', 'page.own.test']);
    });
});

test('the WebSocket and HTTP recipe of the catalog names own addresses', async () => {
    const recipe = RALLAR_BLACK_BOX_RECIPE_FIXTURES.find(({ fixtureId }) => fixtureId === 'ws-http-smoke')!.recipe;
    const page = createPage();

    await page.runFromControl(configure(OWN_CONFIG), ...recipe.commands.filter(({ kind }) => kind !== 'configure'));

    expect(new Set(page.contacts.map(({ way }) => way))).toEqual(new Set(['socket', 'fetch']));
    expect(new Set(toContactedHosts(page.contacts))).toEqual(new Set(['api.own.test']));
});

test('a command reaches the network through its environment alone, so a new kind of command does too', () => {
    const ways = new RegExp([
        String.raw`\b(?:globalThis|self)\s*(?:\[|\.(?!sessionStorage\b))`,
        String.raw`\bwindow\.(?:fetch|open|location|WebSocket)\b`,
        String.raw`\b(?:fetch|importScripts|import)\s*\(`,
        String.raw`\bnew (?:WebSocket|WebTransport|EventSource|XMLHttpRequest|Worker|Image|RTCPeerConnection)\b`,
        String.raw`\bsendBeacon\b`
    ].join('|'));
    const files = ['browser', 'clock', 'alm', 'own-addresses'].flatMap((folder) =>
        readdirSync(resolve(SOURCE_ROOT, folder), { recursive: true, encoding: 'utf8' })
            .filter((file) => file.endsWith('.ts'))
            .map((file) => `${folder}/${file}`)
    );
    const found = files.flatMap((file) =>
        readFileSync(resolve(SOURCE_ROOT, file), 'utf8').split('\n')
            .filter((line) => ways.test(line))
            .map((line) => `${file}: ${line.trim()}`)
    );
    const adapter = readFileSync(resolve(SOURCE_ROOT, 'create-rallar-black-box-browser-test-runtime.ts'), 'utf8');

    expect(files.length).toBeGreaterThan(20);
    expect(found).toEqual([
        'clock/measure-browser-clock-offset.ts: const response = await fetch(apiUrl.toString(), { signal });',
        'own-addresses/create-own-address-check.ts: hostname: globalThis.window?.location?.hostname ?? \'\'',
        'own-addresses/to-own-address-environment.ts: return await fetch(request, { ...init, redirect: \'error\' });'
    ]);
    expect(readFileSync(resolve(SOURCE_ROOT, 'clock/measure-browser-clock-offset.ts'), 'utf8'))
        .toContain('const fetch = requireBrowserCommandFetch(environment, \'clock.offset\');');
    // The page's own environment serves the adapter, which gives each command one that fits its sender.
    expect(new Set(adapter.match(/this\.environment\b(?:\.\w+(?:\?\.\w+)?)?/g))).toEqual(
        new Set([
            'this.environment',
            'this.environment.routineBrowserDiagnostics',
            'this.environment.sleep',
            'this.environment.rallarRuntime?.health',
            'this.environment.rallarRuntime?.close'
        ])
    );
    expect(adapter.match(/this\.environment\b(?!\.)/g)).toHaveLength(1);
    expect(adapter.match(/this\.pageOwners\b.*/g)).toEqual([
        'this.pageOwners = createCommandOwners(environment, openSockets);',
        'this.pageOwners;',
        'this.pageOwners.sockets.connectionNames()',
        'this.pageOwners.sockets.closeAll();'
    ]);
});

test('every method of the Rallar runtime, and of the features below it, refuses another server', () => {
    const called: string[] = [];
    const record = (name: string) => async (_input?: RallarBlackBoxTestRecord, _more?: RallarBlackBoxTestRecord) => {
        called.push(name);
    };
    const rallarRuntime = {
        ...createPage().rallarRuntime,
        methodOfTomorrow: record('methodOfTomorrow'),
        featureOfTomorrow: { method: record('featureOfTomorrow') }
    };
    const own = toOwnAddressEnvironment({ ...BARE_ENVIRONMENT, rallarRuntime }, createCommandAddressCheck(PAGE)).rallarRuntime;
    const methods = [own.methodOfTomorrow, own.featureOfTomorrow.method];

    for (const method of methods) {
        expect(() => method({ apiBaseUrl: 'https://other.test' })).toThrow('other.test');
        expect(() => method({}, { rallar: { apiBaseUrl: 'https://other.test' } })).toThrow('other.test');
    }
    expect(called).toEqual([]);
    methods.forEach((method) => method({ apiBaseUrl: API }));
    expect(called).toEqual(['methodOfTomorrow', 'featureOfTomorrow']);
});

const ADDRESS_PARTS = [
    'https:',
    'wss:',
    '/',
    '//',
    '\\',
    '@',
    ':',
    '443',
    '?',
    '#',
    '.',
    '\t',
    '\u0001',
    '\u00a0',
    'a',
    'blob:',
    'other.test',
    'api.own.test',
    'control.own.test',
    API,
    API,
    CONTROL,
    '{config.apiBaseUrl}',
    '{CONFIG.apiBaseUrl}',
    '{config.wsBaseUrl}',
    '%7Bconfig.wsBaseUrl%7D',
    '{runId}',
    '{agentId}',
    '{auth.username}',
    '{AUTH.USERNAME}',
    '{config.api',
    'BaseUrl}',
    '%7Bauth.wsTicket%7D',
    '{runtimeIdentity}'
];

const AGENT_VALUES = [
    'https:',
    '//other.test',
    '/other.test',
    'other.test/',
    '\\other.test',
    '://other.test/',
    '@other.test/',
    '.other.test/',
    'x'
];

const BARE_ENVIRONMENT = {
    fetch: undefined,
    webSocketFactory: undefined,
    defaultWsOpenTimeoutMs: 1,
    defaultHttpBodyLimit: 1,
    now: () => 0,
    readSession: () => undefined,
    requestId: () => 'request'
};

/** One fixed sequence for each seed, so that a failure comes back. */
function createRandom(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state * 48_271) % 2_147_483_647;
        return state / 2_147_483_647;
    };
}
