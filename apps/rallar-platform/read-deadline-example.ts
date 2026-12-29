import { escapeText } from 'entities';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

interface DeadlineExample {
    readonly clock: string;
    readonly countdown: string;
    readonly delivery: string;
    readonly authority: string;
}

const reviewedDigest = '9e559c55e1d82dfeed8e7449efd1f8fe969abf364d34e787b55c38d9a3a590d2';

export function readDeadlineExample(): DeadlineExample | undefined {
    const browser = new URL('../../examples/browser-startup-room/README.md', import.meta.url);
    const poll = new URL('../../examples/shared-deadline-poll/README.md', import.meta.url);
    if (existsSync(browser) && existsSync(poll)) {
        return selectDeadlineExample(readFileSync(browser, 'utf8'), readFileSync(poll, 'utf8'));
    }
}

export function selectDeadlineExample(browser: string, poll: string): DeadlineExample | undefined {
    const source = browser.replaceAll('\r\n', '\n');
    const clock = source.match(/Read the closing instant[\s\S]*?Each comparison is local\./)?.[0];
    const countdown = source.match(/import \{ rallar \} from '[^']+';\n\nfunction pollStatus[\s\S]*?\n}/)?.[0];
    const delivery = source.match(/At the exact cutoff,[\s\S]*?\n\n/)?.[0];
    const authority = poll.replaceAll('\r\n', '\n').match(/\[PollAuthority\][\s\S]*?\n\n/)?.[0];
    if (!clock || !countdown || !delivery || !authority) {
        return;
    }
    if (createHash('sha256').update(clock + countdown + delivery + authority).digest('hex') !== reviewedDigest) {
        return;
    }
    return {
        clock: escapeText(clock),
        countdown: escapeText(countdown),
        delivery: escapeText(delivery.trim()),
        authority: escapeText(authority.trim().replace('[PollAuthority](./poll-authority.ts)', 'PollAuthority'))
    };
}
