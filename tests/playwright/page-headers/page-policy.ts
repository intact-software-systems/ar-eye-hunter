import { expect, type Page, type Response } from '@playwright/test';

/** Chromium writes "Permissions policy violation", WebKit "Permission policy 'Camera' check failed". */
export const PAGE_POLICY_REFUSAL = /content[- ]security[- ]policy|permissions?[- ]policy|unsafe-eval/iu;

/** Fails the test with each message or uncaught error in which Chromium or WebKit says that a header of the page refused something, also in its workers. */
export function failOnPagePolicyRefusal(page: Page): void {
    logPageErrors(page);
    page.on('console', (message) => {
        expect.soft(message.text()).not.toMatch(PAGE_POLICY_REFUSAL);
    });
    // Chromium reports refused code from a string only as an error of the page.
    page.on('pageerror', (error) => {
        expect.soft(String(error)).not.toMatch(PAGE_POLICY_REFUSAL);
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

/** For the trial: what the page reports, without the parts of an address that hold an invitation. */
function logPageErrors(page: Page): void {
    const log = (kind: string, text: string) =>
        console.log(
            `[${kind}]`,
            text.split('\n')[0].replaceAll(/((?:https?|wss?|blob):[^\s#?]*)[#?][^\s'"]*/gu, '$1').slice(0, 600)
        );
    page.on('console', (message) => {
        if (['error', 'warning'].includes(message.type())) {
            log(message.type(), message.text());
        }
    });
    page.on('pageerror', (error) => log('pageerror', String(error)));
    page.on('crash', () => log('crash', 'the page crashed'));
}
