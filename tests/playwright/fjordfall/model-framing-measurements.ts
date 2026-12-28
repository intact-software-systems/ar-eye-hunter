import sharp from 'sharp';

interface ArtworkBounds {
    readonly left: number;
    readonly right: number;
    readonly bottom: number;
    readonly top: number;
    readonly margin: number;
    readonly coverage: number;
}

interface ClearCanvasArea {
    readonly area: number;
    readonly cameraBottom: number;
}

export function readClearCanvasArea(canvas: Element): ClearCanvasArea {
    const box = canvas.getBoundingClientRect();
    let area = box.width * box.height;
    let cameraBottom = 0;
    for (const control of Array.from(document.querySelectorAll('button,input,select,summary'))) {
        const rect = control.getBoundingClientRect();
        if (!rect.width || !rect.height || getComputedStyle(control).visibility === 'hidden') {
            continue;
        }
        const name = control.getAttribute('aria-label') ?? control.textContent;
        if (Math.min(rect.width, rect.height) < 44) {
            throw new Error('Small touch target ' + name + ' ' + rect.width + ' × ' + rect.height);
        }
        if (!control.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))) {
            throw new Error('Obstructed control ' + name);
        }
        const width = Math.min(rect.right, box.right) - Math.max(rect.left, box.left);
        const height = Math.min(rect.bottom, box.bottom) - Math.max(rect.top, box.top);
        if (Math.min(width, height) <= 0) {
            continue;
        }
        if (!['Focus', 'Camera'].includes(name ?? '')) {
            throw new Error('Control overlaps artwork space ' + name);
        }
        area -= width * height;
        cameraBottom = Math.max(cameraBottom, rect.bottom - box.top);
    }
    return { area, cameraBottom };
}

export async function readArtworkBounds(bytes: Buffer): Promise<ArtworkBounds> {
    const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    let left = width, top = height, right = -1, bottom = -1;
    // The marks are red or orange with a near-black trout outline against the blue sky and grid.
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const offset = (y * width + x) * 3;
            const red = data[offset], green = data[offset + 1], blue = data[offset + 2];
            if (red > green + 28 && red > blue + 28 || red < 27 && green < 27 && blue < 36) {
                left = Math.min(left, x);
                right = Math.max(right, x);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
            }
        }
    }
    return {
        left,
        right,
        bottom,
        top,
        margin: Math.min(left, top, width - right - 1, height - bottom - 1),
        coverage: Math.max((right - left + 1) / width, (bottom - top + 1) / height)
    };
}

export function readArtworkObstruction(node: Element, { left, right, top, bottom }: ArtworkBounds) {
    const box = node.getBoundingClientRect();
    for (let y = top; y <= bottom; y++) {
        for (let x = left; x <= right; x++) {
            const target = document.elementFromPoint(box.left + x, box.top + y);
            if (target !== node) {
                return target?.textContent ?? 'Outside canvas';
            }
        }
    }
    return null;
}
