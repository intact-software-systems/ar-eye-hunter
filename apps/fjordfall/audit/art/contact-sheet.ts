import { existsSync } from 'node:fs';
import sharp from 'sharp';

import { art } from './strokes.ts';

const folder = process.env.FJORDFALL_CAPTURE ?? 'tmp/angles';

async function contactSheet(name: string) {
    const prefix = folder + '/' + name + '-';
    const frames = ['paper', 'first'];
    for (const pass of ['first', 'polish']) {
        if (pass === 'polish' && !existsSync(prefix + 'polish0.jpg')) {
            console.log(name, 'Polish unavailable');
            continue;
        }
        for (let view = 0; view < 8; view++) {
            frames.push(pass + view);
        }
    }
    const tiles = [];
    for (const [i, frame] of frames.entries()) {
        const scale = i < 2 ? 1 : .5;
        const input = await sharp(prefix + frame + '.jpg').resize(390 * scale, 844 * scale).png().toBuffer();
        tiles.push({ input, left: i < 2 ? i * 392 : 784 + ((i - 2) % 8) * 197, top: i < 10 ? 0 : 424 });
    }
    await sharp({ create: { width: 2360, height: 846, channels: 3, background: '#101821' } }).composite(tiles).jpeg({
        quality: 87
    }).toFile(folder + '/' + name + '.jpg');
}

async function main() {
    for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(art)) {
        await contactSheet(name);
    }
}
void main();
