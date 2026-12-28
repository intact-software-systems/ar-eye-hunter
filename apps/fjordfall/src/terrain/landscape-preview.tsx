import { useEffect, useRef } from 'react';
import { baseLevel, type Terrain, type TerrainMaterial } from './landscapes.ts';
import { groundLevel, terrainCell } from './voxel-world.ts';

const colours: Record<TerrainMaterial, string> = {
    Grass: '#86c95c',
    Rock: '#75859b',
    Sand: '#f1d298',
    Snow: '#f3faff',
    Road: '#627481',
    Water: '#19adbb',
    Wood: '#925a3a',
    Leaves: '#277963',
    Air: 'transparent'
};

function pine(ctx: CanvasRenderingContext2D, { x, y, snow }: { x: number; y: number; snow: boolean; }) {
    ctx.fillStyle = '#563b35';
    ctx.fillRect(x, y - 6, 2, 7);
    for (let i = 0; i < 3; i++) {
        ctx.fillStyle = '#174956';
        ctx.fillRect(x - 3 + i, y - 6 - i * 3, 8 - i * 2, 4);
        ctx.fillStyle = snow ? '#c7efff' : '#32996a';
        ctx.fillRect(x - 3 + i, y - 7 - i * 3, 5 - i, 3);
    }
}

function paintColumn(ctx: CanvasRenderingContext2D, terrain: Terrain, { row, col }: { row: number; col: number; }) {
    const z = row * 3 - 76;
    const x = (col - 36) * 2;
    const height = groundLevel(terrain, { x, z });
    if (height <= -256) {
        return;
    }
    const surface = terrainCell(terrain, { x, y: height - 1, z });
    const noise = Math.abs((x * 43 + z * 71 + terrain.seed) % 97);
    const top = 34 + row - Math.round(Math.min(height, 27) * 1.12);
    const left = col * 2;
    ctx.fillStyle = height > 17 ? '#90a9bf' : '#456172';
    ctx.fillRect(left, top, 2, terrain.landscape === 'Sky Islands' ? 7 : 72);
    ctx.fillStyle = colours[surface];
    if (surface === 'Water') {
        ctx.fillStyle = baseLevel(terrain, x, z) < -5 ? '#117aa7' : '#18b6c6';
        if (noise < 7) {
            ctx.fillStyle = '#8be8ec';
        }
    }
    else if (surface === 'Grass' && terrain.landscape !== 'Blank world') {
        ctx.fillStyle = height > 7 ? '#71a766' : '#a4d964';
    }
    ctx.fillRect(left, top, 2, 2);
    if (noise % 3 === 0) {
        ctx.fillStyle = '#0c424a23';
        ctx.fillRect(left, top, 2, 2);
    }
    if (
        noise < 3 && row > 5 && terrain.landscape !== 'Blank world' &&
        (surface === 'Grass' || surface === 'Snow')
    ) {
        pine(ctx, { x: left, y: top, snow: surface === 'Snow' });
    }
}

// Paint stepped rows from the far shore towards the viewer. Sample the actual
// terrain columns so the same seed and edits produce the same view.
function paint(ctx: CanvasRenderingContext2D, terrain: Terrain) {
    const sky = ctx.createLinearGradient(0, 0, 0, 52);
    sky.addColorStop(0, terrain.night ? '#11254a' : '#489be6');
    sky.addColorStop(1, terrain.night ? '#675d9f' : '#bdeffd');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, 144, 72);
    ctx.fillStyle = terrain.night ? '#e2f3fd' : '#fff2bc';
    ctx.fillRect(105, 9, 11, 11);
    ctx.fillStyle = '#ffffff91';
    for (const [x, y] of [[12, 13], [63, 6], [119, 17]]) {
        ctx.fillRect(x, y, 21, 3);
        ctx.fillRect(x + 5, y - 3, 10, 3);
    }
    for (let row = 0; row < 68; row++) {
        for (let col = 0; col < 72; col++) {
            paintColumn(ctx, terrain, { row, col });
        }
        if (row < 22 && row % 6 === 0) {
            ctx.fillStyle = '#b7dfff2b';
            ctx.fillRect(0, 0, 144, 72);
        }
    }
    if (terrain.night) {
        ctx.fillStyle = '#12174977';
        ctx.fillRect(0, 0, 144, 72);
    }
}

export function LandscapePreview({ terrain }: { terrain: Terrain; }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const ctx = canvas.current?.getContext('2d');
        if (ctx) {
            paint(ctx, terrain);
        }
    }, [terrain]);
    return <canvas role="img" aria-label={terrain.landscape + ' landscape'} ref={canvas} width={144} height={72} />;
}
