import type { Page } from '@playwright/test';

import type { AnswerTimes, PageRecord } from './machine-run.ts';
import { readPeerLinks, watchPeerLinks } from './watch-peer-links.ts';

export interface PageWatch {
    /** The answers from here until play belong to neither, since the page mostly waits. */
    readonly stopGathering: () => void;
    /** Counts the socket closes from here on; before this a page leaves sockets behind as it moves between pages. */
    readonly startPlay: () => void;
    readonly stopPlay: () => void;
    /** Keeps the links of a lost room as they are now, since its pages go on until the window ends. */
    readonly keepPeerLinks: () => Promise<void>;
    readonly readRecord: () => Promise<PageRecord>;
}

/** Counts what a player's page meets from now on. */
export async function watchPage(page: Page): Promise<PageWatch> {
    await watchPeerLinks(page);
    const pageErrors = new Map<string, number>();
    let isPlaying = false;
    let socketCloses = 0;
    let tooManyRequests = 0;
    let serverErrors = 0;
    let unansweredClockRequests = 0;
    let keptPeerLinks: PageRecord['peerLinks'] | undefined;
    const answersWhileGathering = createAnswerTimes();
    const answersWhilePlaying = createAnswerTimes();
    let answers: typeof answersWhileGathering | undefined = answersWhileGathering;
    page.on('pageerror', ({ name }) => pageErrors.set(name, (pageErrors.get(name) ?? 0) + 1));
    page.on('websocket', (socket) => {
        socket.on('close', () => {
            if (isPlaying && isApiAddress(socket.url())) {
                socketCloses++;
            }
        });
    });
    page.on('response', (response) => {
        if (isApiAddress(response.url())) {
            tooManyRequests += Number(response.status() === 429);
            serverErrors += Number(response.status() >= 500);
            answers?.[isClockAddress(response.url()) ? 'clock' : 'other'].push(
                Math.round(response.request().timing().responseStart)
            );
        }
    });
    page.on('requestfailed', (request) => {
        unansweredClockRequests += Number(isClockAddress(request.url()));
    });
    return {
        stopGathering() {
            answers = undefined;
        },
        startPlay() {
            isPlaying = true;
            answers = answersWhilePlaying;
        },
        stopPlay() {
            isPlaying = false;
            answers = undefined;
        },
        async keepPeerLinks() {
            keptPeerLinks = await readPeerLinks(page);
        },
        readRecord: async () => ({
            socketCloses,
            pageErrors: Object.fromEntries(pageErrors),
            tooManyRequests,
            serverErrors,
            unansweredClockRequests,
            answersWhileGathering,
            answersWhilePlaying,
            peerLinks: keptPeerLinks === undefined ? await readPeerLinks(page) : keptPeerLinks
        })
    };
}

function createAnswerTimes(): Record<keyof AnswerTimes, number[]> {
    return { clock: [], other: [] };
}

function isClockAddress(address: string): boolean {
    return new URL(address).pathname === '/api/time';
}

function isApiAddress(address: string): boolean {
    return new URL(address).pathname.startsWith('/api/');
}
