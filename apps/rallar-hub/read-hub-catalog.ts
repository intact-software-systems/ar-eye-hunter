import { existsSync, readFileSync } from 'node:fs';

import { publicRoot } from '../../scripts/public-apps/public-root.ts';
import { readPublicApps } from '../../scripts/public-apps/read-public-apps.ts';
import type { WebTarget } from '../../scripts/public-apps/read-web-targets.ts';
import { resolveConnectLesson } from '../../scripts/public-apps/resolve-connect-lesson.ts';

// Hub is already open. The separately hosted console is for operators only.
const excluded = new Set(['rallar-hub', 'rallar-black-box']);

export function readHubCatalog(targets: readonly WebTarget[], withdrawn: readonly string[], tablePublished: boolean) {
    const available = targets.filter(({ app }) => {
        if (app === 'rallar-table' && !tablePublished) {
            return false;
        }
        if (
            app === 'rallar-platform' &&
            !existsSync(new URL('../rallar-platform/public-description.json', import.meta.url))
        ) {
            return false;
        }
        return !excluded.has(app) && !withdrawn.includes(app);
    });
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
    const platform = entries.find(({ key }) => key === 'rallar-platform');
    const lesson = platform &&
        resolveConnectLesson(readFileSync(new URL('../../examples/README.md', import.meta.url), 'utf8'));
    const explanation = platform && lesson ? platform.href + lesson.path + '#' + lesson.tableAnchor : undefined;
    return {
        entries: entries.map((entry) => ({
            ...entry,
            ...(entry.key === 'rallar-table' && explanation ? { howItWorks: explanation } : {}),
            availability: entry.key === 'rallar-platform' ? 'preview' : 'available'
        })),
        unclassified
    };
}
