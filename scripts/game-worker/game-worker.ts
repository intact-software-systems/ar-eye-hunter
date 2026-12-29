/** Pages without a referee route all game traffic to their configured Rallar API. */
export function gameWorker(name: string) {
    return {
        name,
        compatibilityDate: '2026-11-19',
        compatibilityFlags: ['nodejs_compat'],
        entrypoint: '../../scripts/game-worker/serve-game-page.ts',
        env: { ASSETS: { type: 'assets' } },
        assets: { notFoundHandling: 'single-page-application', runWorkerFirst: ['/api/*'] }
    };
}
