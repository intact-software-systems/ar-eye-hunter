export interface Post {
    readonly owner: number;
    readonly strength: number;
}

export const sites = [
    'Red camp',
    'Blue camp',
    'Green camp',
    'Amber camp',
    'Pine pass',
    'Lake pass',
    'Elk pass',
    'Ash pass',
    'Snow ridge',
    'Sun ridge',
    'Mist ridge'
];
export const ridges = [8, 9, 10];

const routes = [
    toRoutes([[8, 9], [8, 9], [9, 10], [9, 10]], 2),
    toRoutes([[8, 9], [9, 10], [10, 8]], 3),
    toRoutes([[8, 9], [9, 10], [8, 9], [9, 10]], 4)
];

function toRoutes(approaches: readonly (readonly number[])[], count: number) {
    const links = sites.map((): number[] => []);
    function connect(a: number, b: number) {
        links[a].push(b);
        links[b].push(a);
    }
    approaches.forEach((peaks, seat) => {
        connect(seat % count, seat + 4);
        for (const peak of peaks) {
            connect(seat + 4, peak);
        }
    });
    connect(8, 9);
    connect(9, 10);
    if (count === 3) {
        connect(10, 8);
    }
    return links;
}

export function trails(count: number): readonly (readonly number[])[] {
    return routes[count - 2];
}

export function computeSupply(board: readonly Post[], count: number) {
    const links = trails(count);
    const supplied = new Set(Array.from({ length: count }, (_, seat) => seat));
    for (const site of supplied) {
        for (const adjacent of links[site]) {
            if (board[adjacent].owner === board[site].owner) {
                supplied.add(adjacent);
            }
        }
    }
    return supplied;
}

export function computeIncome(board: readonly Post[], count: number) {
    const supplied = computeSupply(board, count);
    const income = Array<number>(count).fill(0);
    for (const peak of ridges) {
        if (supplied.has(peak)) {
            income[board[peak].owner]++;
        }
    }
    return income;
}
