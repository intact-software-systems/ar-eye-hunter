import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { readLivenessCapture } from './read-liveness-capture.ts';

interface AgentPage {
    url(): string;
    evaluate<T>(read: () => T): Promise<T>;
}

/** Writes what the page observed of its sockets, where this run asked for it. */
export async function writeBrowserObservation(
    page: AgentPage,
    agentId: string,
    closeEvidenceDirectory: string
): Promise<void> {
    if (!/^controller-\d+$/.test(agentId) || new URL(page.url()).hostname !== '127.0.0.1') {
        throw new Error('Expected a local fleet controller');
    }
    const storage = dirname(closeEvidenceDirectory);
    if (readLivenessCapture(process.env)) {
        const sockets = await page.evaluate(() => window.__readBrowserSockets?.());
        // The fleet report refuses a run whose page observed no socket.
        await writeFile(join(storage, 'browser-ws-' + agentId + '.json'), JSON.stringify(sockets ?? []), {
            flag: 'wx',
            mode: 0o600
        });
    }
}
