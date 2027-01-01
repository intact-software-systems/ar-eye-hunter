import { publicWorker } from '../../scripts/public-apps/public-root.ts';

export default {
    worker: {
        ...publicWorker('dropworks'),
        compatibilityDate: '2026-12-09',
        assets: { notFoundHandling: 'single-page-application' }
    }
};
