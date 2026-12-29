import { readFileSync } from 'node:fs';

import hunter from '../../apps/ar-eye-hunter-v1/cloudflare.config.ts';
import dropworks from '../../apps/dropworks/cloudflare.config.ts';
import fjordfall from '../../apps/fjordfall/cloudflare.config.ts';
import town from '../../apps/grumpy-town/cloudflare.config.ts';
import table from '../../apps/rallar-table/cloudflare.config.ts';
import relic from '../../apps/relic-hunters-v1/cloudflare.config.ts';
import { requireRecord, requireString } from '../../packages/shared/api/exact-object-decoding.ts';
import { publicRoot } from './public-root.ts';

export interface PublicApp {
    readonly key: string;
    readonly name: string;
    readonly description: string;
    readonly href: string;
}

interface Description extends Pick<PublicApp, 'name' | 'description'> {
    readonly start?: string;
}

interface Publication {
    readonly worker: string;
    read(key: string): Description;
}

function readDescription(file: URL, key: string): Description {
    const data = requireRecord(JSON.parse(readFileSync(file, 'utf8')), key);
    requireString(data.name, key + ' name');
    requireString(data.description, key + ' description');
    const { name, description } = data;
    if (key === 'rallar-table') {
        requireString(data.start_url, 'rallar-table start_url');
        return { name, description, start: data.start_url };
    }
    return { name, description };
}

function readTable(): Description {
    const file = new URL('../../apps/rallar-table/public/manifest.webmanifest', import.meta.url);
    return readDescription(file, 'rallar-table');
}

function readMetadata(key: string): Description {
    const file = new URL('../../apps/' + key + '/public-description.json', import.meta.url);
    return readDescription(file, key);
}

// Only explicitly reviewed app fields may enter the static directory.
const publications = new Map<string, Publication>([
    ['rallar-table', { worker: table.worker.name, read: readTable }],
    ['relic-hunters-v1', { worker: relic.worker.name, read: readMetadata }],
    ['ar-eye-hunter-v1', { worker: hunter.worker.name, read: readMetadata }],
    ['grumpy-town', { worker: town.worker.name, read: readMetadata }],
    ['fjordfall', { worker: fjordfall.worker.name, read: readMetadata }],
    ['dropworks', { worker: dropworks.worker.name, read: readMetadata }],
    ['rallar-platform', { worker: 'rallar-platform', read: readMetadata }]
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
            const { name, description, start } = owner.read(key);
            apps.push({ key, name, description, href: new URL(start ?? '/', publicRoot(owner.worker)).href });
        }
    }
    verifyPublicApps(apps);
    return apps;
}
