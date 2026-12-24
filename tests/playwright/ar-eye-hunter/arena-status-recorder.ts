import type { Page } from '@playwright/test';

/** One reading of the page's status strip, dated by the page's monotonic clock. */
interface ArenaStatusReading {
    readonly monotonicMs: number;
    readonly match: string;
    readonly health: string;
}

const RESPAWN_LABEL = 'respawn';

/** Reads what the page's status strip shows ten times a second, since a player's time out is over within two. */
export class ArenaStatusRecorder {
    private readonly page: Page;

    private constructor(page: Page) {
        this.page = page;
    }

    /** Must run before the page loads the app. */
    public static async observe(page: Page): Promise<ArenaStatusRecorder> {
        await page.addInitScript(() => {
            const readings: ArenaStatusReading[] = [];
            Object.assign(window, { __arenaStatusReadings: readings });
            const toText = (stat: string) => document.querySelector(`[data-stat="${stat}"] strong`)?.textContent ?? '';
            setInterval(() => {
                readings.push({ monotonicMs: performance.now(), match: toText('Match'), health: toText('Health') });
            }, 100);
        });
        return new ArenaStatusRecorder(page);
    }

    /** The seconds the match has left by this page, or undefined while it shows none. */
    public async readSecondsLeft(): Promise<number | undefined> {
        const label = (await this.readReadings()).at(-1)?.match ?? '';
        const [, minutes, seconds] = /^(\d+):(\d\d)$/.exec(label) ?? [];
        return minutes === undefined ? undefined : Number(minutes) * 60 + Number(seconds);
    }

    public async hasTimedOut(): Promise<boolean> {
        return (await this.readReadings()).some(({ health }) => health === RESPAWN_LABEL);
    }

    /** How long the page showed its player's first time out, once that is over. */
    public async readTimeOutMs(): Promise<number | undefined> {
        const readings = await this.readReadings();
        const start = readings.findIndex(({ health }) => health === RESPAWN_LABEL);
        const end = readings.findIndex(({ health }, index) => index > start && health !== RESPAWN_LABEL);
        return start === -1 || end === -1 ? undefined : readings[end]!.monotonicMs - readings[start]!.monotonicMs;
    }

    private async readReadings(): Promise<readonly ArenaStatusReading[]> {
        return await this.page.evaluate(() =>
            (window as Window & { __arenaStatusReadings?: ArenaStatusReading[]; }).__arenaStatusReadings ?? []
        );
    }
}
