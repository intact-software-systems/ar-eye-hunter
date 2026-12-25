import { writeAlmSevereSummary } from './write-alm-severe-summary.ts';

const written = await writeAlmSevereSummary(process.argv.slice(2));

if (written.right === undefined) {
    console.error(`No summary: ${(written.left ?? []).join('\n')}`);
    process.exitCode = 1;
}
else {
    written.right.forEach((filePath) => console.log(filePath));
}
