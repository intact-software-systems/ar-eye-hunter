import { load } from 'js-yaml';
import { readFileSync } from 'node:fs';

import { requireRecord, requireString } from '../../packages/shared/api/exact-object-decoding.ts';
import { publicRoot } from '../../scripts/public-apps/public-root.ts';
import { readPublicApps } from '../../scripts/public-apps/read-public-apps.ts';

interface WebTarget {
    readonly app: string;
    readonly worker: string;
}

export function readWebTargets(): WebTarget[] {
    const path = new URL('../../.github/workflows/deploy.yml', import.meta.url);
    const workflow = requireRecord(load(readFileSync(path, 'utf8')), 'Deploy workflow');
    const jobs = requireRecord(workflow.jobs, 'Jobs');
    const web = requireRecord(jobs['cloudflare-web'], 'Cloudflare web');
    const strategy = requireRecord(web.strategy, 'Strategy');
    const matrix = requireRecord(strategy.matrix, 'Matrix');
    if (!Array.isArray(matrix.include)) {
        throw new Error('Missing web deployment inventory');
    }
    return matrix.include.map((target) => {
        const { app, worker } = requireRecord(target, 'Deployment');
        requireString(app, 'App');
        requireString(worker, app + ' Worker');
        return { app, worker };
    });
}

// Hub is already open. The separately hosted console is for operators only.
const excluded = new Set(['rallar-hub', 'rallar-black-box']);

export function readHubCatalog(targets: readonly WebTarget[], withdrawn: readonly string[]) {
    const available = targets.filter(({ app }) => !excluded.has(app) && !withdrawn.includes(app));
    const entries = readPublicApps(available.map(({ app }) => app));
    const unclassified: string[] = [];
    for (const { app, worker } of available) {
        const entry = entries.find(({ key }) => key === app);
        if (!entry) {
            unclassified.push(app);
        }
        else if (entry.href !== publicRoot(worker)) {
            throw new Error('Deployment changed for ' + app);
        }
    }
    return {
        entries: entries.map((entry) => ({
            ...entry,
            availability: entry.key === 'rallar-platform' ? 'preview' : 'available'
        })),
        unclassified
    };
}
