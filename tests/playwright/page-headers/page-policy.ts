import { expect, type Page, type Response } from '@playwright/test';

/** Fails the test with each message in which Chromium says that a header of the page refused something, also in its workers. */
export function failOnPagePolicyRefusal(page: Page): void {
    page.on('console', (message) => {
        expect.soft(message.text()).not.toMatch(/content security policy|permissions[- ]policy|unsafe-eval/iu);
    });
}

/** Checks the answer to the page's own address: only this origin runs script, and no page frames the game. */
export async function expectPageHeaders(response: Response | null): Promise<void> {
    const headers = await response?.allHeaders();
    expect(headers).toMatchObject({
        'content-security-policy': expect.stringMatching(
            /^default-src 'none'; script-src 'self'(?!.*(?:'unsafe-inline'|\*)).*; frame-ancestors 'none'$/u
        ),
        'permissions-policy': expect.stringContaining('microphone=()'),
        'referrer-policy': 'no-referrer',
        'strict-transport-security': expect.stringMatching(/^max-age=31536000/u),
        'x-content-type-options': 'nosniff'
    });
}
