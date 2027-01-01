import { expect, it } from 'vitest';

import { PAGE_POLICY_REFUSAL } from '../../../../tests/playwright/page-headers/page-policy.ts';

it.each([
    // Chromium
    'Loading the script \'https://other.test/a.js\' violates the following Content Security Policy directive: "script-src \'self\'".',
    '[Violation] Permissions policy violation: camera is not allowed in this document.',
    // WebKit
    'Refused to connect to https://other.test/ because it does not appear in the connect-src directive of the Content Security Policy.',
    'Refused to execute a script because \'unsafe-eval\' and \'trusted-types-eval\' does not appear in the script-src directive of the Content Security Policy.',
    'Unrecognized Content-Security-Policy directive \'other-src\'.',
    'Permission policy \'Camera\' check failed for document with origin \'https://game.test\'.'
])('recognises the refusal %s', (message) => {
    expect(message).toMatch(PAGE_POLICY_REFUSAL);
});

it('leaves a message about something else alone', () => {
    expect('WebSocket connection to \'wss://game.test/\' failed: The network connection was lost.').not.toMatch(PAGE_POLICY_REFUSAL);
});
