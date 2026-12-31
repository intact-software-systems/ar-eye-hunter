import { load } from 'js-yaml';
import { readFileSync } from 'node:fs';

import { requireRecord, requireString } from '../../packages/shared/api/exact-object-decoding.ts';

export interface WebTarget {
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
