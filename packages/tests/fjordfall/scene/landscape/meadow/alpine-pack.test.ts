import { createHash } from 'node:crypto';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import {
    readAlpinePack,
    subscribeAlpinePack,
    writeAlpinePack
} from '../../../../../../apps/fjordfall/src/scene/landscape/meadow/alpine-pack.ts';

const bytes = new Uint8Array([11, 25, 41]);
const hash = createHash('sha256').update(bytes).digest('hex');
const pack = { file: 'assets/fjord-alpine.' + hash + '.glb', bytes: bytes.byteLength };

afterEach(() => {
    vi.unstubAllGlobals();
});

function createPackStorage() {
    const files = new Map<string, Response>();
    const cache = {
        put: async (url: string, response: Response) => files.set(url, response),
        keys: async () => Array.from(files.keys(), (key) => new Request(new URL(key, 'https://example.org'))),
        delete: async (key: string | Request) => files.delete(typeof key === 'string' ? key : new URL(key.url).pathname)
    };
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('navigator', { locks: { request: async (_: string, action: () => Promise<void>) => action() } });
    vi.stubGlobal('caches', {
        match: async (url: string) => files.get(url)?.clone(),
        open: async () => cache,
        delete: async () => {
            files.clear();
            return true;
        }
    });
    return files;
}

it('keeps scenery optional, rejects incorrect downloads, and only reads verified offline bytes until removal', async () => {
    const files = createPackStorage();
    let downloaded = new Uint8Array([11, 25, 42]);
    let network = false;
    vi.stubGlobal('fetch', async () => {
        network = true;
        return new Response(downloaded);
    });
    let changed = false;
    const stop = subscribeAlpinePack(() => {
        changed = true;
    });
    expect(await readAlpinePack(pack)).toBeUndefined();
    expect(network).toBe(false);
    expect((await writeAlpinePack('download', pack)).left).toBeTruthy();
    expect(files.size).toBe(0);
    expect(changed).toBe(false);

    downloaded = bytes;
    expect((await writeAlpinePack('download', pack)).right).toBe(true);
    expect(changed).toBe(true);
    network = false;
    stop();
    changed = false;
    const saved = await readAlpinePack(pack);
    expect(new Uint8Array(await saved!.arrayBuffer())).toEqual(bytes);
    expect(await readAlpinePack({ ...pack, bytes: 4 })).toBeUndefined();
    for (const url of files.keys()) {
        files.set(url, new Response('bad'));
    }
    expect(await readAlpinePack(pack)).toBeUndefined();
    expect((await writeAlpinePack('remove', pack)).right).toBe(false);
    expect(files.size).toBe(0);
    expect(changed).toBe(false);
    expect(network).toBe(false);
});

it('keeps the old version through a failed download and removes it after a verified replacement', async () => {
    const files = createPackStorage();
    const replacement = new Uint8Array([11, 25, 42]);
    const digest = createHash('sha256').update(replacement).digest('hex');
    const next = { file: 'assets/fjord-alpine.' + digest + '.glb', bytes: replacement.byteLength };
    vi.stubGlobal('fetch', async () => new Response(bytes));
    expect((await writeAlpinePack('download', pack)).right).toBe(true);
    expect((await writeAlpinePack('download', next)).left).toBeTruthy();
    expect(await readAlpinePack(pack)).toBeDefined();

    vi.stubGlobal('fetch', async () => new Response(replacement));
    vi.spyOn(files, 'set').mockImplementationOnce(() => {
        throw new DOMException('Full', 'QuotaExceededError');
    });
    expect((await writeAlpinePack('download', next)).left).toBeTruthy();
    expect(await readAlpinePack(pack)).toBeDefined();
    expect(await readAlpinePack(next)).toBeUndefined();

    expect((await writeAlpinePack('download', next)).right).toBe(true);
    expect(await readAlpinePack(next)).toBeDefined();
    expect(await readAlpinePack(pack)).toBeUndefined();
    expect(files.size).toBe(1);
});

it('removes earlier cached revisions as well as the selected pack', async () => {
    const files = createPackStorage();
    vi.stubGlobal('fetch', async () => new Response(bytes));
    expect((await writeAlpinePack('download', pack)).right).toBe(true);
    files.set('/assets/fjord-alpine.old.glb', new Response('previous'));
    expect((await writeAlpinePack('remove', pack)).right).toBe(false);
    expect(files.size).toBe(0);
});

it('keeps the base meadow available when device storage is inaccessible', async () => {
    vi.stubGlobal('caches', undefined);
    vi.stubGlobal('navigator', {});
    expect(await readAlpinePack(pack)).toBeUndefined();
    expect((await writeAlpinePack('download', pack)).left).toBeTruthy();
});
