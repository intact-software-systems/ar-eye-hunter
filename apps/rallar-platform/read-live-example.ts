import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Review the selected lines before publishing changed examples. Never include login fixtures.
const reviewedDigest = '92bb92a95c3c3e7a8cd8bc94d4fced400192e697f5488d23aeb8d8166e796fef';

export function selectLiveExample(markdown: string): string {
    const source = markdown.replaceAll('\r\n', '\n');
    const start = source.indexOf('interface Pose {');
    const end = source.indexOf('const unsubscribe', start);
    const code = source.slice(start, end).trim();
    if (start < 0 || end < 0 || createHash('sha256').update(code).digest('hex') !== reviewedDigest) {
        throw new Error('Review the live channel example before publishing a different excerpt.');
    }
    return code.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function readLiveExample(): string {
    const recipe = new URL('../../examples/room-live-channel/README.md', import.meta.url);
    return selectLiveExample(readFileSync(recipe, 'utf8'));
}
