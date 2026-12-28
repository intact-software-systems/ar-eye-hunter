import { readFileSync } from 'node:fs';

import type { PlainJsonValue } from '../../packages/shared/repository/compare-plain-json.ts';

import table from '../../apps/rallar-table/cloudflare.config.ts';
import relic from '../../apps/relic-hunters-v1/cloudflare.config.ts';
import { publicDescription as relicHunters } from '../../apps/relic-hunters-v1/public-description.ts';

export interface PublicApp {
    readonly key: string;
    readonly name: string;
    readonly description: string;
    readonly href: string;
}

function publicRoot(worker: string): string {
    if (!/^[a-z0-9-]+$/.test(worker)) {
        throw new Error('Invalid Worker name');
    }
    return `https://${worker}.intact-software-systems.workers.dev/`;
}

const tableRoot = publicRoot(table.worker.name);
const relicRoot = publicRoot(relic.worker.name);

// Only the two production Worker roots are approved. No path or query from a visitor is accepted.
export function verifyPublicApps(apps: readonly PublicApp[]): void {
    const destinations = new Map([
        ['rallar-table', tableRoot],
        ['relic-hunters-v1', relicRoot]
    ]);
    for (const app of apps) {
        if (destinations.get(app.key) !== app.href) {
            throw new Error(`Invalid or duplicate public destination for ${app.key}`);
        }
        destinations.delete(app.key);
    }
}

export function readPublicApps(): readonly PublicApp[] {
    const file = new URL('../../apps/rallar-table/public/manifest.webmanifest', import.meta.url);
    const manifest: PlainJsonValue = JSON.parse(readFileSync(file, 'utf8'));
    if (
        !manifest || typeof manifest !== 'object' || !('name' in manifest) || typeof manifest.name !== 'string' ||
        !('description' in manifest) || typeof manifest.description !== 'string' ||
        !('start_url' in manifest) || typeof manifest.start_url !== 'string'
    ) {
        throw new Error('Missing Table landing page metadata');
    }
    const apps = [
        {
            key: 'rallar-table',
            name: manifest.name,
            description: manifest.description,
            href: new URL(manifest.start_url, tableRoot).href
        },
        {
            key: 'relic-hunters-v1',
            name: relicHunters.name,
            description: relicHunters.description,
            href: relicRoot
        }
    ];
    verifyPublicApps(apps);
    return apps;
}
