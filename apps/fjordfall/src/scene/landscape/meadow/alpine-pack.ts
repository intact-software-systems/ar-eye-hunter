import { Either } from '@shared/resilience/Either.ts';
import type { ModelLevel } from '../../../../../../packages/game-assets/model-quality.ts';

import { modelSource } from '../../model-source.ts';

export type AlpinePackStatus = 'empty' | 'unavailable' | 'unverified' | 'unusable' | 'installed';

export const alpinePack: Pick<ModelLevel, 'file' | 'bytes'> | undefined = modelSource.files['fjord-alpine']?.[0];

const cacheName = 'fjordfall-alpine';
const changed = 'fjordfall-alpine-changed';
const downloadFailure = 'Download failed. Check your connection and available space, then try again.';

export function subscribeAlpinePack(refresh: () => void): () => void {
    globalThis.window?.addEventListener(changed, refresh);
    return () => globalThis.window?.removeEventListener(changed, refresh);
}

export async function readAlpinePack(pack = alpinePack): Promise<Response | undefined> {
    try {
        return await readVerifiedAlpinePack(pack);
    }
    catch {
        // Storage and Web Crypto can be unavailable even when the base meadow is usable.
        return;
    }
}

export async function readAlpinePackStatus(): Promise<AlpinePackStatus> {
    let verificationFailed = false;
    try {
        if (await readVerifiedAlpinePack(alpinePack)) {
            return 'installed';
        }
    }
    catch {
        verificationFailed = true;
    }

    try {
        if (await caches.has(cacheName)) {
            const cache = await caches.open(cacheName);
            if ((await cache.keys()).length) {
                return verificationFailed ? 'unverified' : 'unusable';
            }
        }
        return verificationFailed ? 'unavailable' : 'empty';
    }
    catch {
        return 'unavailable';
    }
}

export async function writeAlpinePack(
    action: 'download' | 'remove',
    pack = alpinePack
): Promise<Either<string, boolean>> {
    if (!pack) {
        return Either.ofLeft('Alpine Flowers is unavailable.');
    }
    try {
        const url = modelSource.baseUrl + pack.file;
        const installed = await navigator.locks.request(cacheName, () => updateAlpineCache(action, url, pack));
        if (installed === undefined) {
            return Either.ofLeft(downloadFailure);
        }
        window.dispatchEvent(new Event(changed));
        return Either.ofRight(installed);
    }
    catch {
        return Either.ofLeft(
            action === 'remove'
                ? 'Removal failed. Check browser storage and try again.'
                : downloadFailure
        );
    }
}

async function readVerifiedAlpinePack(pack: Pick<ModelLevel, 'file' | 'bytes'> | undefined) {
    if (!pack) {
        return;
    }
    const saved = await caches.match(modelSource.baseUrl + pack.file, { cacheName });
    return saved && verifyAlpinePack(saved, pack);
}

async function updateAlpineCache(action: 'download' | 'remove', url: string, pack: Pick<ModelLevel, 'file' | 'bytes'>) {
    if (action === 'remove') {
        await caches.delete(cacheName);
        return false;
    }
    const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
    const verified = await verifyAlpinePack(response, pack);
    if (!verified) {
        return;
    }
    const cache = await caches.open(cacheName);
    const previous = await cache.keys();
    await cache.put(url, verified);
    for (const entry of previous) {
        if (!entry.url.endsWith('/' + pack.file)) {
            await cache.delete(entry);
        }
    }
    return true;
}

async function verifyAlpinePack(response: Response, pack: Pick<ModelLevel, 'file' | 'bytes'>) {
    if (!response.ok) {
        return;
    }
    const bytes = await response.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength !== pack.bytes) {
        return;
    }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (pack.file.endsWith('/fjord-alpine.' + hash + '.glb')) {
        return new Response(bytes, { headers: { 'Content-Type': 'model/gltf-binary' } });
    }
}
