import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { readGuide } from '../../../apps/rallar-platform/read-guide.ts';

const index = readFileSync(new URL('../../../examples/README.md', import.meta.url), 'utf8');

it('publishes the deadline recipe independently and withdraws only its artifacts when unlisted', () => {
    const guide = readGuide(index, [], false);
    const markdown = guide.files.get('/deadline.md');
    expect(markdown).toContain('rallar.compareDeadline');
    expect(markdown).toContain('PollAuthority');
    expect(markdown).toContain('poll-authority.test.ts');
    const deadlineOnly = readGuide(index.replace('room-live-channel/', 'removed/'), [], false);
    expect(deadlineOnly.files.get('/deadline.md')).toBe(markdown);
    expect(deadlineOnly.files.has('/connect.md')).toBe(false);
    expect(readGuide(index.replace('browser-startup-room/', 'removed/'), [], false).files.has('/deadline.md')).toBe(false);
    const withdrawn = readGuide(index.replace('shared-deadline-poll/', 'removed/'), [], false);
    expect(withdrawn.files.get('/connect.md')).toContain('superseded');
    for (const body of withdrawn.files.values()) {
        expect(body).not.toContain('/deadline');
    }
});

it('withdraws the exercise if either reviewed source changes', async () => {
    const { selectDeadlineExample } = await import('../../../apps/rallar-platform/read-deadline-example.ts');
    const browser = readFileSync(new URL('../../../examples/browser-startup-room/README.md', import.meta.url), 'utf8');
    const poll = readFileSync(new URL('../../../examples/shared-deadline-poll/README.md', import.meta.url), 'utf8');
    expect(selectDeadlineExample(browser, poll)?.authority).toContain('PollAuthority');
    expect(selectDeadlineExample(browser.replace('function pollStatus', 'function renamed'), poll)).toBeUndefined();
    expect(selectDeadlineExample(browser, poll.replace('excluding', 'including'))).toBeUndefined();
    expect(selectDeadlineExample(browser, '')).toBeUndefined();
});
