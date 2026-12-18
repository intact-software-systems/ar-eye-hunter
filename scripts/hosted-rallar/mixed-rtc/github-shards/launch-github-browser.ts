import { chromium, type Browser } from 'playwright';

export function launchGithubBrowser(signalOwner: 'fleet' | 'playwright'): Promise<Browser> {
    const { HOME, PATH } = process.env;
    return chromium.launch({
        env: { HOME, PATH },
        handleSIGINT: signalOwner === 'playwright',
        handleSIGTERM: signalOwner === 'playwright'
    });
}
