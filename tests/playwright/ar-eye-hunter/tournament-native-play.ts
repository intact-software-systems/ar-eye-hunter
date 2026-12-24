import { expect, type Page, type Request } from '@playwright/test';
import { blocksShot } from '../../../packages/ar-eye-hunter/arena-layout.ts';
import { distance3 } from '../../../packages/ar-eye-hunter/arena-math.ts';
import type { TournamentArena } from '../../../packages/ar-eye-hunter/tournament-arena.ts';
import { SingleFlight } from '../../../packages/shared/resilience/single-flight.ts';
import { toError } from '../../../packages/shared/resilience/to-error.ts';
import { toGroupId } from '../room-player-journey.ts';
import type { TournamentFrameObserver } from './tournament-frame-observer.ts';

/**
 * Observe the public state, then aim and shoot exclusively with real canvas input. The winner's page needs
 * `installAnimationFrameGate`.
 */
export async function playArenaTournament(
    winner: Page,
    opponent: Page,
    observers: ReadonlyMap<Page, TournamentFrameObserver>
): Promise<void> {
    const frames = observers.get(winner);
    const opponentFrames = observers.get(opponent);
    if (!frames || !opponentFrames) {
        throw new Error('Native gameplay needs an observer on both player pages');
    }
    await winner.bringToFront();
    const canvas = winner.getByLabel('AR Eye Hunter gameplay canvas', { exact: true });
    const roomId = toGroupId(await winner.getByLabel('Room link', { exact: true }).inputValue());
    const initial = await frames.playing(roomId);
    await expect(canvas).toHaveAttribute('data-arena-match-id', initial.gameId);
    await opponent.bringToFront();
    await expect(opponent.getByLabel('AR Eye Hunter gameplay canvas', { exact: true })).toHaveAttribute(
        'data-arena-match-id',
        initial.gameId
    );
    const closeOperations = winner.getByRole('button', { name: 'Close Ops', exact: true });
    if (await closeOperations.isVisible()) {
        await closeOperations.click();
    }
    await winner.bringToFront();

    // Babylon makes the canvas focusable on pointer movement. Clicking also fires and locks the pointer.
    await canvas.hover();
    await canvas.focus();
    await expect(canvas).toBeFocused();
    await moveWithKeyboard({ page: winner, roomId, frames, initial });
    await scoreWithTouch(winner, roomId, frames);
    await winner.keyboard.press('Escape');
    const previousConnection = opponentFrames.generation;
    await opponent.reload();
    await expect.poll(() => opponentFrames.generation).toBeGreaterThan(previousConnection);
    await opponentFrames.playing(roomId);
    for (const page of [winner, opponent]) {
        await expect(page.getByRole('dialog', { name: 'Match results', exact: true })).toBeVisible({ timeout: 75000 });
        await expect(page.locator('.match-result-row').first().locator('span').first()).toHaveText(/^[1-9]\d* pts$/);
    }
    await expect(opponent.locator('.match-result-row')).toHaveText(
        await winner.locator('.match-result-row').allTextContents()
    );
    // Results return to the bracket without deleting the owner’s old membership.
    for (const page of [winner, opponent]) {
        await page.getByRole('button', { name: 'Return to tournament bracket', exact: true }).click();
    }
}

interface NativeMovement {
    readonly page: Page;
    readonly roomId: string;
    readonly frames: TournamentFrameObserver;
    readonly initial: TournamentArena;
}

async function moveWithKeyboard({ page, roomId, frames, initial }: NativeMovement): Promise<void> {
    const nativeReads: string[] = [];
    const recordRead = (request: Request) => {
        if (
            request.method() === 'GET' &&
            new URL(request.url()).pathname === `/api/ar-eye/rooms/${encodeURIComponent(roomId)}/tournament`
        ) {
            nativeReads.push(request.method());
        }
    };
    page.on('request', recordRead);
    await page.keyboard.down('w');
    let moved = initial;
    try {
        await expect.poll(async () => {
            moved = await frames.playing(roomId);
            return distance3(initial.players[0].simulation.position, moved.players[0].simulation.position);
        }).toBeGreaterThan(0.1);
    }
    finally {
        await page.keyboard.up('w');
        page.off('request', recordRead);
    }
    expect(nativeReads, 'Native movement must advance by server push without another snapshot GET').toEqual([]);
}

async function scoreWithTouch(page: Page, roomId: string, frames: TournamentFrameObserver): Promise<void> {
    const viewport = page.viewportSize();
    if (!viewport) {
        throw new Error('The gameplay journey needs a viewport for touch aiming.');
    }
    // The server judges a shot against its own present eyes. A page busy with software drawing aims at eyes that are
    // seconds old and misses the same one again and again; paused drawing keeps its state and its touch input current.
    const isUnpaused = await page.evaluate(() =>
        window.dispatchEvent(new Event('test-pause-animation-frames', { cancelable: true }))
    );
    if (isUnpaused) {
        throw new Error('The page still draws: it needs installAnimationFrameGate before it loads.');
    }
    try {
        await observeArenaScore({
            observe: () => frames.playing(roomId),
            tap: (state, isActive) => tapVisibleTarget({ page, state, viewport, isActive })
        });
    }
    finally {
        await page.evaluate(() => window.dispatchEvent(new Event('test-resume-animation-frames')));
    }
}

export interface ArenaScoreInput {
    readonly observe: () => Promise<TournamentArena>;
    readonly tap: (state: TournamentArena, isActive: () => boolean) => Promise<void>;
}

/** Observe score independently of input completion, then close and drain the issued input. */
export async function observeArenaScore(input: ArenaScoreInput): Promise<void> {
    let observing = true;
    const taps = new SingleFlight<'tap', void>();
    let inputFailure: Error | undefined;
    let observationFailure: Error | undefined;
    try {
        await expect.poll(async () => {
            const state = await input.observe();
            const score = state.players[0].simulation.combat.score;
            if (observing && score === 0 && !taps.isInFlight('tap') && inputFailure === undefined) {
                void taps.run('tap', () => input.tap(state, () => observing))
                    .catch((cause) => {
                        inputFailure = toError(cause);
                    });
            }
            return score;
        }, { timeout: 15000, intervals: [500] }).toBeGreaterThan(0);
    }
    catch (cause) {
        observationFailure = toError(cause);
    }
    finally {
        observing = false;
        await Promise.all(taps.completions());
    }
    const failures = [observationFailure, inputFailure].filter((failure): failure is Error => failure !== undefined);
    if (failures.length === 1) {
        throw failures[0];
    }
    if (failures.length > 1) {
        throw new AggregateError(failures, 'Native score observation and canvas input failed.');
    }
}

interface NativeTouchInput {
    readonly page: Page;
    readonly state: TournamentArena;
    readonly viewport: NonNullable<ReturnType<Page['viewportSize']>>;
    readonly isActive: () => boolean;
}

export async function tapVisibleTarget(input: NativeTouchInput): Promise<void> {
    const { page, state, viewport } = input;
    // The fresh camera faces +Z. Project public targets into its 0.94-radian vertical field of view.
    const origin = state.players[0].simulation.position;
    const focalLength = viewport.height / (2 * Math.tan(0.94 / 2));
    // Prefer a nearby clear target; storage order can repeatedly choose the same distant moving eye.
    const targets = state.arena.targets.toSorted((left, right) =>
        distance3(origin, left.position) - distance3(origin, right.position)
    );
    for (const target of targets) {
        if (!input.isActive()) {
            return;
        }
        const [x, y, z] = target.position.map((value, index) => value - origin[index]);
        const screenX = viewport.width / 2 + x * focalLength / z;
        const screenY = viewport.height / 2 - y * focalLength / z;
        if (
            z > 0 && screenX > 30 && screenX < viewport.width - 30 &&
            screenY > 160 && screenY < viewport.height - 120 &&
            !blocksShot(state.arena.layout, origin, target.position) &&
            await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.tagName === 'CANVAS', {
                x: screenX,
                y: screenY
            })
        ) {
            if (input.isActive()) {
                await page.touchscreen.tap(screenX, screenY);
            }
            return;
        }
    }
}
