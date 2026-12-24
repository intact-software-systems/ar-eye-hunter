import { keepOlderPageFiles, type OlderPageFilesReport } from './keep-older-page-files.ts';

const MAX_AGE_MS = 7 * 86_400_000;
/** Cloudflare refuses a deployment with more than 20,000 files on its free plan. */
const MAX_SITE_FILES = 19_000;
const DEADLINE_MS = 120_000;
const READ_TIMEOUT_MS = 15_000;
const RETRY_PAUSES_MS = [500, 1_000, 2_000, 4_000, 8_000];

const [siteDirectory, liveOrigin, option] = process.argv.slice(2);
if (!siteDirectory || !liveOrigin || (option !== undefined && option !== '--drop-older-files')) {
    console.error(
        'Usage: node scripts/keep-older-page-files/main.ts <site-directory> <live-origin> [--drop-older-files]'
    );
    process.exit(2);
}

const dropOlderFiles = option !== undefined;
const report = await keepOlderPageFiles({
    siteDirectory,
    liveOrigin,
    dropOlderFiles,
    nowEpochMs: Date.now(),
    maxAgeMs: MAX_AGE_MS,
    maxSiteFiles: MAX_SITE_FILES,
    deadlineMs: DEADLINE_MS,
    readTimeoutMs: READ_TIMEOUT_MS,
    retryPausesMs: RETRY_PAUSES_MS
});
for (const line of toMessages(report)) {
    console.log(line);
}

function toMessages(report: OlderPageFilesReport): readonly string[] {
    if (dropOlderFiles) {
        return [
            '::warning::Deploying without older files, as asked. Pages opened before this deployment may need a reload.'
        ];
    }
    if (!report.listed) {
        return [
            `::warning::${liveOrigin} gave no list of its files. Deploying without older files; keeping starts from this build.`
        ];
    }
    const messages = [
        `Kept ${report.kept} older files (${Math.round(report.keptBytes / 1_000_000)} MB); ` +
        `${report.expired} were replaced more than 7 days ago.`
    ];
    if (report.overLimit > 0) {
        messages.push(
            `::warning::Left out ${report.overLimit} older files: a site holds at most ${MAX_SITE_FILES} files.`
        );
    }
    if (report.unreadable.length > 0) {
        messages.push(
            `::warning::Could not read ${report.unreadable.length} older files back, for example ${
                report.unreadable[0]
            }. ` +
                'They are gone from the site.'
        );
    }
    return messages;
}
