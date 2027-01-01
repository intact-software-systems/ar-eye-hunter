import { publicWorker } from '../../scripts/public-apps/public-root.ts';

export default {
    worker: {
        ...publicWorker('grumpy-town'),
        compatibilityDate: '2026-11-19',
        assets: { notFoundHandling: 'single-page-application' }
    }
};
