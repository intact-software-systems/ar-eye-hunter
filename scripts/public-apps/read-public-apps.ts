import { readFileSync } from 'node:fs';

import hunter from '../../apps/ar-eye-hunter-v1/cloudflare.config.ts';
import dropworks from '../../apps/dropworks/cloudflare.config.ts';
import fjordfall from '../../apps/fjordfall/cloudflare.config.ts';
import town from '../../apps/grumpy-town/cloudflare.config.ts';
import table from '../../apps/rallar-table/cloudflare.config.ts';
import relic from '../../apps/relic-hunters-v1/cloudflare.config.ts';
import { requireRecord, requireString } from '../../packages/shared/api/exact-object-decoding.ts';

import { publicRoot } from './public-root.ts';
import { readPublicTable } from './read-public-table.ts';

export interface PublicApp {
    readonly key: string;
    readonly name: string;
    readonly description: string;
    readonly href: string;
    readonly image?: string;
}

// Only explicitly reviewed app fields may enter the static directory.
const publications = new Map<string, string>([
    ['rallar-table', table.worker.name],
    ['relic-hunters-v1', relic.worker.name],
    ['ar-eye-hunter-v1', hunter.worker.name],
    ['grumpy-town', town.worker.name],
    ['fjordfall', fjordfall.worker.name],
    ['dropworks', dropworks.worker.name]
]);

export function verifyPublicApps(apps: readonly PublicApp[]): void {
    const remaining = new Map(publications);
    for (const app of apps) {
        const owner = remaining.get(app.key);
        if (!owner || publicRoot(owner) !== app.href) {
            throw new Error(`Invalid or duplicate public destination for ${app.key}`);
        }
        remaining.delete(app.key);
    }
}

export function readPublicApps(
    keys: readonly string[] = ['rallar-table', 'relic-hunters-v1'],
    tableDirectory?: URL
): readonly PublicApp[] {
    const apps: PublicApp[] = [];
    for (const key of keys) {
        const worker = publications.get(key);
        if (key === 'rallar-table') {
            const publication = readPublicTable(tableDirectory);
            if (publication) {
                apps.push({ key, ...publication });
            }
        }
        else if (worker) {
            const file = new URL('../../apps/' + key + '/public-description.json', import.meta.url);
            const { name, description, image } = requireRecord(JSON.parse(readFileSync(file, 'utf8')), key);
            requireString(name, key + ' name');
            requireString(description, key + ' description');
            const artwork = key === 'relic-hunters-v1' && typeof image === 'string' ? { image } : {};
            apps.push({ key, name, description, href: publicRoot(worker), ...artwork });
        }
    }
    verifyPublicApps(apps);
    return apps;
}
