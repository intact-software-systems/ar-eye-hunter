import { launchGithubBrowser } from './launch-github-browser.ts';

interface BrowserProbeTiming {
    readonly launchMs: number;
    readonly rtcMs: number;
    readonly cleanupMs: number;
}

export async function probeBrowser(): Promise<BrowserProbeTiming> {
    const start = performance.now();
    const browser = await launchGithubBrowser('playwright');
    const launched = performance.now();
    let ready: number;
    try {
        const context = await browser.newContext();
        const page = await context.newPage();
        await page.evaluate(() => {
            const peer = new RTCPeerConnection();
            try {
                peer.createDataChannel('probe').close();
            }
            finally {
                peer.close();
            }
        });
        ready = performance.now();
    }
    finally {
        await browser.close();
    }
    return {
        launchMs: Math.round(launched - start),
        rtcMs: Math.round(ready - launched),
        cleanupMs: Math.round(performance.now() - ready)
    };
}

if (import.meta.main) {
    try {
        console.log(JSON.stringify(await probeBrowser()));
    }
    catch {
        console.error('Chromium RTC provisioning probe failed.');
        process.exitCode = 1;
    }
}
