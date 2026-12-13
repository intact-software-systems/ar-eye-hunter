import { prepareGameAssets } from './prepare-game-assets.ts';

const args = process.argv.slice(2);
if (args.length !== 1) {
    console.error('Expected one app name. Run npm run assets:prepare -- ar-eye-hunter-v1');
    process.exitCode = 1;
}
else {
    const result = await prepareGameAssets(process.cwd(), args[0]);
    if (result.right) {
        console.log(JSON.stringify(result.right.index, null, 2));
    }
    else {
        console.error(result.left);
        process.exitCode = 1;
    }
}
