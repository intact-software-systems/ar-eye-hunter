import { publicWorker } from '../../scripts/public-apps/public-root.ts';

export default {
    worker: {
        ...publicWorker('relic-hunters-v1'),
        compatibilityDate: '2026-10-12',
        assets: { notFoundHandling: 'single-page-application' }
    }
};
