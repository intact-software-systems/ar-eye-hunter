import type { Locator, Page } from '@playwright/test';

/** A point in board units: 16 wide and 9 high, with y rising from the bottom edge. */
export type BoardPoint = readonly [x: number, y: number];

interface BoundingBox {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
}

export async function readBoundingBox(locator: Locator): Promise<BoundingBox> {
    const box = await locator.boundingBox();
    if (box === null) {
        throw new Error('The element is not visible, so it has no bounding box.');
    }
    return box;
}

export async function readTextContent(locator: Locator): Promise<string> {
    const text = await locator.textContent();
    if (text === null) {
        throw new Error('The element has no text content.');
    }
    return text;
}

/** Draws one mouse stroke through board points; `steps` mouse moves lead to each point after the first. */
export async function drawBoardPath(page: Page, path: readonly BoardPoint[], steps: number): Promise<void> {
    const board = await readBoundingBox(page.locator('#drawing'));
    for (const [index, [x, y]] of path.entries()) {
        await page.mouse.move(board.x + x * board.width / 16, board.y + (9 - y) * board.height / 9, {
            steps: index === 0 ? 1 : steps
        });
        if (index === 0) {
            await page.mouse.down();
        }
    }
    await page.mouse.up();
}

/** Whether any pixel of the 2D drawing canvas holds ink. */
export function readCanvasHasInk(canvas: Locator): Promise<boolean> {
    return canvas.evaluate((element: HTMLCanvasElement) => {
        const context = element.getContext('2d');
        if (context === null) {
            throw new Error('The drawing canvas has no 2D context.');
        }
        const pixels = context.getImageData(0, 0, element.width, element.height).data;
        return pixels.some((value, index) => index % 4 === 3 && value > 0);
    });
}
