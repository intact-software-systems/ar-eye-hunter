export interface Hole {
    readonly q: number;
    readonly r: number;
    readonly camp: number;
    readonly label: string;
}

export const names = ['Coral', 'Plum', 'Gold', 'Ocean', 'Jade', 'Violet'];
export const holes = computeStar();
const directions = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
export const neighbours = holes.map(({ q, r }) =>
    directions.map(([x, y]) => holes.findIndex((h) => h.q === q + x && h.r === r + y))
);

export function starts(count: number): readonly number[] {
    switch (count) {
        case 2:
            return [0, 3];
        case 3:
            return [0, 2, 4];
        case 4:
            return [0, 1, 3, 4];
        default:
            return [0, 1, 2, 3, 4, 5];
    }
}

export function goal(count: number, seat: number) {
    return (starts(count)[seat] + 3) % 6;
}

function computeStar() {
    const star: Hole[] = [];
    for (let r = -8; r <= 8; r++) {
        let column = 0;
        for (let q = -8; q <= 8; q++) {
            // The central hexagon has all three axial coordinates in range. Each arm extends exactly one.
            const axes = [r, -q, -q - r, -r, q, q + r];
            const arms = axes.filter((value) => value > 4);
            if (arms.length <= 1) {
                const camp = axes.findIndex((value) => value > 4);
                star.push({ q, r, camp, label: String.fromCharCode(73 + r) + (++column) });
            }
        }
    }
    return star;
}

export const centres = holes.map(({ q, r }) => ({ x: q + r / 2, y: r * Math.sqrt(3) / 2 }));
export const enamel = ['#dc432a', '#b1316a', '#f9af14', '#137cc6', '#00865c', '#6a43c7'];
