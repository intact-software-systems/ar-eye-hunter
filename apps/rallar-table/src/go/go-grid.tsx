import type { GoGrid } from './stones.ts';

export function Grid({ grid: { size, points } }: { readonly grid: GoGrid; }) {
    const span = (size - 1) * 100;
    const near = size === 9 ? 2 : 3;
    const middle = (size - 1) / 2;
    const far = size - 1 - near;
    const stars = [near * size + near, near * size + far, middle * size + middle, far * size + near, far * size + far];
    if (size === 19) {
        stars.push(near * size + middle, far * size + middle, middle * size + near, middle * size + far);
    }

    return (
        <svg viewBox={[0, 0, size * 100, size * 100].join(' ')} aria-hidden="true">
            {points.slice(0, size).map((line) => {
                const p = 50 + 100 * line;
                return <path key={line} d={`M50 ${p}h${span} M${p} 50v${span}`} stroke="#4a2915" strokeWidth="2.6" />;
            })}
            {stars.map((point) => (
                <circle
                    key={point}
                    cx={50 + 100 * (point % size)}
                    cy={50 + 100 * Math.floor(point / size)}
                    r="9"
                    fill="#392419"
                />
            ))}
        </svg>
    );
}

export async function loadScene({ size, points }: GoGrid) {
    const { MorrisScene } = await import('../morris/morris-scene.ts');
    // MorrisScene uses an eight-unit viewport and indexes ivory before onyx.
    const centres = points.map((point) => ({
        x: (point % size + .5) * 8 / size,
        y: (Math.floor(point / size) + .5) * 8 / size
    }));
    return (canvas: HTMLCanvasElement) => new MorrisScene(canvas, centres, 9 / size);
}
