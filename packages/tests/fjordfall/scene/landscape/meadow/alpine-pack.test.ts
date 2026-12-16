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

it('keeps scenery optional, rejects incorrect downloads, and only reads verified offline bytes until removal', async () => {
    const files = new Map<string, Response>();
    const cache = {
        put: async (url: string, response: Response) => files.set(url, response),
        delete: async (url: string) => files.delete(url)
    };
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('navigator', { locks: { request: async (_: string, action: () => Promise<void>) => action() } });
    vi.stubGlobal('caches', {
        match: async (url: string) => files.get(url)?.clone(),
        open: async () => cache
    });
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

it('keeps the base meadow available when device storage is inaccessible', async () => {
    vi.stubGlobal('caches', undefined);
    vi.stubGlobal('navigator', {});
    expect(await readAlpinePack(pack)).toBeUndefined();
    expect((await writeAlpinePack('download', pack)).left).toBeTruthy();
});
