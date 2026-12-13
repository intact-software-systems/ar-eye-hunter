import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { authorGameAsset } from './author-game-asset.ts';

const result = await authorGameAsset({
    root: process.cwd(),
    args: process.argv.slice(2),
    exporter: process.env.RALLAR_BLENDER_EXPORTER
}, async (args) => {
    await promisify(execFile)('blender', args);
});

if (result.right) {
    console.log(JSON.stringify(result.right, null, 2));
}
else {
    console.error(result.left);
    process.exitCode = 1;
}
