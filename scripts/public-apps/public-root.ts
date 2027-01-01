/** The only owner of the public host names, by Worker. A changed name also needs the CORS defaults of the controller. */
const publicHosts: ReadonlyMap<string, string> = new Map([
    ['rallar-arena', 'rallar.app'],
    ['ar-eye-hunter', 'areye.rallar.app'],
    ['dropworks', 'dropworks.rallar.app'],
    ['fjordfall', 'fjordfall.rallar.app'],
    ['grumpy-town', 'grumpytown.rallar.app'],
    ['rallar-cards', 'cards.rallar.app'],
    ['rallar-game-night', 'gamenight.rallar.app'],
    ['rallar-party', 'party.rallar.app'],
    ['rallar-table', 'table.rallar.app'],
    ['relic-hunters-v1', 'relic.rallar.app']
]);

/** The part of a `cloudflare.config.ts` that names the Worker and its addresses. */
export function publicWorker(name: string) {
    // Cloudflare turns the workers.dev address off for a Worker with domains unless it is stated.
    return { name, domains: [publicHost(name)], workersDev: true };
}

/** Every origin a player's page can have: the public one first, then the workers.dev one that still answers. */
export function publicOrigins(worker: string): readonly [string, string] {
    return [`https://${publicHost(worker)}`, `https://${worker}.intact-software-systems.workers.dev`];
}

export function publicRoot(worker: string): string {
    return `https://${publicHost(worker)}/`;
}

function publicHost(worker: string): string {
    const host = publicHosts.get(worker);
    if (host === undefined) {
        throw new Error(`No public address for the Worker ${worker}`);
    }
    return host;
}
