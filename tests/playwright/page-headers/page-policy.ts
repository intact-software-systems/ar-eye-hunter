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
    void page.addInitScript(() => {
        const stamp = () => Math.round(performance.now());
        document.addEventListener('securitypolicyviolation', (event) => {
            const at = event.target instanceof Element ? event.target.outerHTML.slice(0, 200) : String(event.target);
            console.warn(`violation ${stamp()} ${event.violatedDirective} blocked=${event.blockedURI} source=${event.sourceFile}:${event.lineNumber}:${event.columnNumber} sample=${event.sample} at=${at}`);
        }, true);
        for (const name of ['setAttribute', 'appendChild', 'insertBefore', 'append'] as const) {
            const owner = (name === 'setAttribute' || name === 'append' ? Element : Node).prototype as unknown as Record<string, (...rest: unknown[]) => unknown>;
            const original = owner[name];
            owner[name] = function(this: Element, ...rest: unknown[]) {
                if ((name === 'setAttribute' && rest[0] === 'style') || (rest[0] instanceof Element && rest[0].matches('style'))) {
                    console.warn(`style ${stamp()} ${name} on ${this.nodeName} ${new Error().stack?.replaceAll('\n', ' < ').slice(0, 400)}`);
                }
                return original.apply(this, rest);
            };
        }
        new MutationObserver((records) => {
            for (const record of records) {
                for (const node of record.addedNodes) {
                    if (node instanceof Element && (node.matches('style,[style]') || node.querySelector('style'))) {
                        console.warn(`added ${stamp()} ${node.outerHTML.slice(0, 160)}`);
                    }
                }
            }
        }).observe(document, { childList: true, subtree: true });
    });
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
