import { readFile } from 'node:fs/promises';

import { computeMixedRtcDiagnosis } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-diagnosis.ts';
import { decodeFleetReceipts } from '../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/send-diagnosis/decode-fleet-receipts.ts';

const receipts = process.argv[2] === '--receipts';
const [path, ...extra] = process.argv.slice(receipts ? 3 : 2);
if (!path || extra.length) {
    console.error('Usage: diagnose.ts <recipe-console-export.json> | diagnose.ts --receipts <receipts.json>');
    process.exit(2);
}

try {
    const artifact = JSON.parse(await readFile(path, 'utf8'));
    const diagnosis = receipts ? decodeFleetReceipts(artifact) : computeMixedRtcDiagnosis(artifact);
    if (diagnosis.right) {
        console.log(JSON.stringify(diagnosis.right));
    }
    else {
        console.error(diagnosis.left);
        process.exitCode = 2;
    }
}
catch {
    console.error(receipts ? 'Could not read fleet receipts' : 'Could not read Recipe Console export');
    process.exitCode = 2;
}
