import { publicRoot } from '../../scripts/public-apps/public-root.ts';
import { readPublicApps, type PublicApp } from '../../scripts/public-apps/read-public-apps.ts';
import type { WebTarget } from '../../scripts/public-apps/read-web-targets.ts';

// Arena is already open. The separately hosted console is for operators only.
// The game Workers have deployment targets but no approved public navigation yet.
const excluded = new Set([
    'rallar-black-box',
    'rallar-game-night',
    'rallar-cards',
    'rallar-party',
    'rallar-arena'
]);

interface AppCatalog {
    readonly entries: readonly PublicApp[];
    readonly unclassified: readonly string[];
}

export function readAppCatalog(
    targets: readonly WebTarget[],
    withdrawn: readonly string[],
    tableDirectory?: URL
): AppCatalog {
    const available = targets.filter(({ app }) => !excluded.has(app) && !withdrawn.includes(app));
    const entries = readPublicApps(available.map(({ app }) => app), tableDirectory);
    const unclassified: string[] = [];
    for (const { app, worker } of available) {
        const entry = entries.find(({ key }) => key === app);
        if (!entry) {
            if (app !== 'rallar-table') {
                unclassified.push(app);
            }
        }
        else if (entry.href !== publicRoot(worker)) {
            throw new Error('Deployment changed for ' + app);
        }
    }
    return { entries, unclassified };
}
