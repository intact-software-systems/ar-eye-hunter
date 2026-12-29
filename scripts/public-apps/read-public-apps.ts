import { readFileSync } from 'node:fs';

import hunter from '../../apps/ar-eye-hunter-v1/cloudflare.config.ts';
import { publicDescription as eye } from '../../apps/ar-eye-hunter-v1/public-description.ts';
import dropworks from '../../apps/dropworks/cloudflare.config.ts';
import { publicDescription as drop } from '../../apps/dropworks/public-description.ts';
import fjordfall from '../../apps/fjordfall/cloudflare.config.ts';
import { publicDescription as fjord } from '../../apps/fjordfall/public-description.ts';
import town from '../../apps/grumpy-town/cloudflare.config.ts';
import { publicDescription as grumpy } from '../../apps/grumpy-town/public-description.ts';
import table from '../../apps/rallar-table/cloudflare.config.ts';
import relic from '../../apps/relic-hunters-v1/cloudflare.config.ts';
import { publicDescription as relicHunters } from '../../apps/relic-hunters-v1/public-description.ts';
import { requireRecord, requireString } from '../../packages/shared/api/exact-object-decoding.ts';
import { publicRoot } from './public-root.ts';

export interface PublicApp {
    readonly key: string;
    readonly name: string;
    readonly description: string;
    readonly href: string;
}

interface Publication {
    readonly worker: string;
    read(): { readonly name: string; readonly description: string; readonly start?: string; };
}

function readDescription(file: URL, key: string) {
    const data = requireRecord(JSON.parse(readFileSync(file, 'utf8')), key);
    requireString(data.name, key + ' name');
    requireString(data.description, key + ' description');
    return { name: data.name, description: data.description, start: data.start_url };
}

function readTable() {
    const file = new URL('../../apps/rallar-table/public/manifest.webmanifest', import.meta.url);
    const { name, description, start } = readDescription(file, 'rallar-table');
    requireString(start, 'rallar-table start_url');
    return { name, description, start };
}

function readPlatform() {
    const file = new URL('../../apps/rallar-platform/public-description.json', import.meta.url);
    const { name, description } = readDescription(file, 'rallar-platform');
    return { name, description };
}

// Only explicitly reviewed app fields may enter the static directory.
const publications = new Map<string, Publication>([
    ['rallar-table', { worker: table.worker.name, read: readTable }],
    ['relic-hunters-v1', { worker: relic.worker.name, read: () => relicHunters }],
    ['ar-eye-hunter-v1', { worker: hunter.worker.name, read: () => eye }],
    ['grumpy-town', { worker: town.worker.name, read: () => grumpy }],
    ['fjordfall', { worker: fjordfall.worker.name, read: () => fjord }],
    ['dropworks', { worker: dropworks.worker.name, read: () => drop }],
    ['rallar-platform', { worker: 'rallar-platform', read: readPlatform }]
]);

export function verifyPublicApps(apps: readonly PublicApp[]): void {
    const remaining = new Map(publications);
    for (const app of apps) {
        const owner = remaining.get(app.key);
        if (!owner || publicRoot(owner.worker) !== app.href) {
            throw new Error(`Invalid or duplicate public destination for ${app.key}`);
        }
        remaining.delete(app.key);
    }
}

export function readPublicApps(keys: readonly string[] = ['rallar-table', 'relic-hunters-v1']): readonly PublicApp[] {
    const apps: PublicApp[] = [];
    for (const key of keys) {
        const owner = publications.get(key);
        if (owner) {
            const { name, description, start } = owner.read();
            apps.push({ key, name, description, href: new URL(start ?? '/', publicRoot(owner.worker)).href });
        }
    }
    verifyPublicApps(apps);
    return apps;
}
