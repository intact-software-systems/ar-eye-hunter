import { bundlePageScript } from './bundle-page-script.ts';

/**
 * The init script content that gives a page `toFrameText` with all it needs, for the functions that run beside it. The page
 * keeps no other name of it.
 */
export async function bundlePageFrameScript(): Promise<string> {
    return `(() => {${await bundlePageScript('tests/playwright/page-frame-entry.ts')}})()`;
}
