import { serveTemporaryGame } from '../../api-v1/src/game/serve-temporary-game.ts';
import { localEnvironment } from './local-environment.ts';
import { thresholdGame } from './threshold-game.ts';

const directory = process.env.RALLAR_PGLITE_DATA_DIR;
const key = process.env.RALLAR_AUTH_CREDENTIAL_SECRET;
if (!directory || !key) {
    throw new Error('Run through the Hearts recovery test');
}
Object.assign(
    process.env,
    localEnvironment(),
    { RALLAR_AUTH_CREDENTIAL_SECRET: key, RALLAR_SQL_BACKEND: 'pglite-file' }
);

await serveTemporaryGame(thresholdGame);
