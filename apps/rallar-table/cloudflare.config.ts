import { publicWorker } from '../../scripts/public-apps/public-root.ts';

export default {
    worker: {
        ...publicWorker('rallar-table'),
        compatibilityDate: '2026-11-19',
        compatibilityFlags: ['nodejs_compat'],
        entrypoint: './edge/table-referee.ts',
        env: {
            ASSETS: { type: 'assets' },
            REFEREE: { type: 'durable-object', worker: 'rallar-table', exportName: 'TableReferee' }
        },
        exports: { TableReferee: { type: 'durable-object', storage: 'sqlite' } },
        assets: {
            notFoundHandling: 'single-page-application',
            runWorkerFirst: [
                '/api/*',
                '/table-play',
                '/table-round',
                '/table-display',
                '/table-station',
                '/table-tournament',
                '/table-offers'
            ]
        }
    }
};
