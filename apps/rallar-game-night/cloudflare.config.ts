import { gameWorker } from '../../scripts/game-worker/game-worker.ts';

const worker = gameWorker('rallar-game-night');

export default {
    worker: {
        ...worker,
        entrypoint: './server/display-worker.ts',
        env: {
            ...worker.env,
            DISPLAY: { type: 'durable-object', worker: worker.name, exportName: 'NightDisplay' }
        },
        exports: { NightDisplay: { type: 'durable-object', storage: 'sqlite' } },
        assets: { ...worker.assets, runWorkerFirst: [...worker.assets.runWorkerFirst, '/night-display'] }
    }
};
