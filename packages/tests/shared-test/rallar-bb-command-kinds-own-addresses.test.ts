import { afterEach, expect, test, vi } from 'vitest';

import type { RallarBlackBoxBrowserRallarRuntime } from '@shared-test/rallar-bb-test/browser/browser-command-contracts.ts';
import { createDefaultRallarBlackBoxBrowserTestRuntime } from '@shared-test/rallar-bb-test/create-rallar-black-box-browser-test-runtime.ts';
import { createCommandAddressCheck } from '@shared-test/rallar-bb-test/own-addresses/create-own-address-check.ts';
import type {
    RallarBlackBoxTestCommand,
    RallarBlackBoxTestCommandKind,
    RallarBlackBoxTestRecord
} from '@shared-test/rallar-bb-test/rallar-black-box-test-contracts.ts';
import { decodeRecord } from '@shared-test/rallar-bb-test/runtime/decode-runtime-result-values.ts';

const PAGE = {
    env: { VITE_RALLAR_API_BASE_URL: 'https://api.own.test', VITE_RALLAR_CONTROL_URL: 'wss://control.own.test/control' },
    hostname: 'page.own.test'
};
const TYPED = { apiBaseUrl: 'https://typed.test', wsBaseUrl: 'wss://typed.test' };
const OTHER = { apiBaseUrl: 'https://other.test', rallar: { apiBaseUrl: 'https://other.test' } };

type SampleOf<Command> = Command extends RallarBlackBoxTestCommand ? Omit<Command, 'kind'> : never;

type CommandSamples = {
    readonly [Kind in RallarBlackBoxTestCommandKind]: SampleOf<CommandOfKind<RallarBlackBoxTestCommand, Kind>>;
};

/** A command type can stand for two kinds. */
type CommandOfKind<Command, Kind> = Command extends { readonly kind: infer Kinds; } ? Kind extends Kinds ? Command : never : never;

const HANDLE = { handle: 'handle' };
const NESTED: readonly RallarBlackBoxTestCommand[] = [{ kind: 'http.request', request: { path: '/x' } }];

/** One command of every kind; a new kind does not compile without one. */
const COMMAND_SAMPLES: CommandSamples = {
    configure: { config: { runId: 'run', agentId: 'agent' } },
    'recipe.load': { recipe: { schemaVersion: 1, recipeId: 'recipe', commands: NESTED } },
    'recipe.run': { recipe: { schemaVersion: 1, recipeId: 'recipe', commands: NESTED } },
    'recipe.cancel': {},
    loop: { count: 1, commands: NESTED },
    parallel: { groups: [{ groupId: 'group', commands: NESTED }] },
    wait: { match: { kind: 'event', topic: 'none' }, timeoutMs: 1 },
    assert: { source: 'config.runId', operator: 'exists' },
    barrier: { barrierId: 'barrier', timeoutMs: 1, deadlineEpochMs: 1 },
    'rtc.connect': {},
    'rtc.send': { send: { data: 'x' } },
    'rtc.stream': { send: { data: 'x' }, count: 1, intervalMs: 1 },
    'messages.send': { carrier: 'ws', typeId: 'type', payload: 'x' },
    'messages.observe': { handleId: 'handle', state: ['accepted'] },
    'messages.cancel': { handleId: 'handle' },
    'messages.received': { typeId: 'type', count: 1, windowMs: 1 },
    'messages.receipts': { handleId: 'handle' },
    'messages.control': { carrier: 'ws', typeId: 'type', msgId: 'a', ackedMsgId: 'b', toPeerId: 'peer' },
    'messages.awaitReply': { handleId: 'handle', timeoutMs: 1 },
    'messages.reply': { typeId: 'type', index: 0, payload: 'x', handleId: 'handle' },
    'messages.subscribe': { subscriptionId: 'subscription' },
    'messages.unsubscribe': { subscriptionId: 'subscription' },
    'messages.subscriptions': {},
    'fault.inject': { faultId: 'fault', carrier: 'product-socket', action: 'close' },
    'storage.counters': {},
    'agent.reload': { readyTimeoutMs: 1 },
    'ws.open': { url: '{config.wsBaseUrl}/api/ws' },
    'ws.send': { data: 'x' },
    'ws.close': {},
    'http.request': { request: { path: '/x' } },
    'clock.offset': {},
    'crdt.open': { name: 'document' },
    'crdt.apply': { ...HANDLE, batch: {} },
    'crdt.read': HANDLE,
    'crdt.sync': HANDLE,
    'crdt.health': HANDLE,
    'crdt.wait': { ...HANDLE, conditions: [] },
    'crdt.undo': { ...HANDLE, targetOperationGroupId: 'group', operations: [] },
    'crdt.redo': { ...HANDLE, targetOperationGroupId: 'group', operations: [] },
    'crdt.close': HANDLE,
    'crdt.destroy': HANDLE,
    'director.appoint': {},
    'director.resign': {},
    'director.status': {},
    'director.relay.start': { ...HANDLE, intentTypeId: 'intent', outputTypeId: 'output' },
    'director.intent': { ...HANDLE, intent: {} },
    'director.sync.request': HANDLE,
    'director.relay.stop': HANDLE,
    'formation.command': { command: 'form' },
    'formation.readiness': {},
    'rooms.leave': {},
    health: {},
    stats: {},
    close: {},
    reset: {}
};

/** The page's globals that open a connection, each of which records its use and opens none. */
function trapNetworkGlobals(): readonly string[] {
    const used: string[] = [];
    for (const name of ['fetch', 'WebSocket', 'WebTransport', 'EventSource', 'XMLHttpRequest', 'Worker', 'SharedWorker', 'Image', 'RTCPeerConnection']) {
        vi.stubGlobal(name, function trap () {
            used.push(name);
            throw new Error(`This test opens no ${name}.`);
        });
    }
    vi.stubGlobal('navigator', { sendBeacon: () => used.push('sendBeacon') > 0 });
    return used;
}

/** A page whose operator typed another server, with each address its commands take to a way out of it. */
async function createTypedPage() {
    const addresses: string[] = [];
    const record = (value: string | URL | Request | RallarBlackBoxTestRecord[string]) => {
        const text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
        addresses.push(...text.match(/[a-z]+\.test\b/g) ?? []);
    };
    const createMethods = (): object =>
        new Proxy({}, {
            get: () => async (...inputs: readonly RallarBlackBoxTestRecord[]) => {
                inputs.forEach(record);
                return {};
            }
        });
    const features = Object.fromEntries(['crdt', 'director', 'formation', 'rooms'].map((name) => [name, createMethods()]));
    const runtime = createDefaultRallarBlackBoxBrowserTestRuntime({
        isOwnAddress: createCommandAddressCheck(PAGE),
        rallarRuntime: new Proxy(features, {
            get: (known, name) => Reflect.get(known, name) ?? Reflect.get(createMethods(), name)
        }) as object as RallarBlackBoxBrowserRallarRuntime,
        readSession: () => undefined,
        sleep: () => new Promise((resolve) => setTimeout(resolve)),
        fetch: Object.assign(async (address: string | URL | Request) => {
            record(String(address));
            return Response.json({});
        }, { preconnect: () => undefined }),
        webSocketFactory: (address) => {
            record(address);
            throw new Error('This test opens no socket.');
        }
    });
    await runtime.run({ kind: 'configure', config: { ...TYPED, rallar: TYPED } });
    return { runtime, addresses };
}

afterEach(() => vi.unstubAllGlobals());

test.each(Object.entries(COMMAND_SAMPLES))('a %s command of the control server takes no address of another server to the network', async (kind, sample) => {
    const used = trapNetworkGlobals();
    const page = await createTypedPage();

    // As the wire can bring them, beside the typed fields.
    const variants = [sample, { ...sample, ...OTHER }, ...('send' in sample ? [{ ...sample, send: { ...decodeRecord(sample.send), ...OTHER } }] : [])];
    for (const variant of variants) {
        await page.runtime.run(JSON.parse(JSON.stringify({ kind, ...variant })), { runId: 'run', agentId: 'agent' });
    }

    expect(page.addresses).toEqual([]);
    expect(used).toEqual([]);
});

test('the same commands of the operator take the typed address to each way out of the page', async () => {
    const used = trapNetworkGlobals();
    const kinds: string[] = [];
    for (const [kind, sample] of Object.entries(COMMAND_SAMPLES)) {
        const page = await createTypedPage();
        await page.runtime.run(JSON.parse(JSON.stringify({ kind, ...sample })));
        if (page.addresses.includes('typed.test')) {
            kinds.push(kind);
        }
    }

    // The other kinds name no server, whoever sends them.
    expect(kinds).toEqual([
        'recipe.run',
        'loop',
        'parallel',
        'rtc.connect',
        'ws.open',
        'http.request',
        'clock.offset',
        'crdt.open',
        'director.appoint',
        'director.resign',
        'director.status',
        'director.relay.start',
        'director.intent',
        'director.sync.request',
        'director.relay.stop',
        'formation.command',
        'formation.readiness'
    ]);
    expect(used).toEqual([]);
});
