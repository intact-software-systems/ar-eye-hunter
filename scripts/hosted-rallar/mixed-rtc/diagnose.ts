import { readFile } from 'node:fs/promises';

import { computeMixedRtcDiagnosis } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-diagnosis.ts';

const [path, ...extra] = process.argv.slice(2);
if (!path || extra.length) {
    console.error('Usage: diagnose.ts <recipe-console-export.json>');
    process.exit(2);
}

try {
    const diagnosis = computeMixedRtcDiagnosis(JSON.parse(await readFile(path, 'utf8')));
    if (diagnosis.right) {
        console.log(JSON.stringify(diagnosis.right));
    }
    else {
        console.error(diagnosis.left);
        process.exitCode = 2;
    }
}
catch {
    console.error('Could not read Recipe Console export');
    process.exitCode = 2;
}
