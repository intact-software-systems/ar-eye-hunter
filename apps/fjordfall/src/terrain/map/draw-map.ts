import { GRID_SIZE } from '../../drawing/extrusion.ts';
import { baseLevel, type Terrain } from '../landscapes.ts';
import { terrainCell } from '../voxel-world.ts';

export const colours = {
    Grass: '#81c469',
    Sand: '#f5cb75',
    Snow: '#e0f5ff',
    Rock: '#8392a2',
    Water: '#278abb',
    Air: '#23314d',
    Road: '#a08770',
    Wood: '#79482b',
    Leaves: '#306b56'
};
export function startingRow(world: Terrain) {
    return .5 + 10 / world.size;
}
export function drawMap(ctx: CanvasRenderingContext2D, world: Terrain, cursor: number) {
    const cell = ctx.canvas.width / GRID_SIZE;
    const step = world.size / GRID_SIZE;
    for (let r = 0; r < GRID_SIZE; r++) {
        const z = Math.floor((r + .5) * step - world.size / 2);
        for (let c = 0; c < GRID_SIZE; c++) {
            const x = Math.floor((c + .5) * step - world.size / 2);
            const height = baseLevel(world, x, z);
            const material = height === -256
                ? 'Air'
                : height < 0 && world.landscape !== 'Sky Islands'
                ? 'Water'
                : terrainCell(world, { x, y: height - 1, z });
            ctx.fillStyle = colours[material];
            ctx.fillRect(c * cell, r * cell, cell, cell);
            const shade = Math.max(-.36, Math.min(.25, (height - baseLevel(world, x - step, z - step)) * .055));
            ctx.fillStyle = shade > 0 ? '#ffffff' : '#0c2236';
            ctx.globalAlpha = Math.abs(shade);
            ctx.fillRect(c * cell, r * cell, cell, cell);
            ctx.globalAlpha = 1;
        }
    }
    const mid = ctx.canvas.width / 2;
    ctx.beginPath();
    ctx.arc(mid, startingRow(world) * ctx.canvas.width, Math.max(6, 6 / step * cell), 0, Math.PI * 2);
    ctx.strokeStyle = '#172237';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.stroke();
    if (ctx.canvas.matches(':focus-visible')) {
        ctx.strokeStyle = '#ff9a36';
        ctx.strokeRect(cursor % GRID_SIZE * cell, Math.floor(cursor / GRID_SIZE) * cell, cell, cell);
    }
}
