export const ships = [
    { name: 'Carrier', length: 5 },
    { name: 'Flagship', length: 4 },
    { name: 'Cruiser', length: 3 },
    { name: 'Submarine', length: 3 },
    { name: 'Patrol', length: 2 }
] as const;

export const waters = Array.from({ length: 100 }, (_, i) => i);

export function coordinate(cell: number) {
    return String.fromCharCode(65 + Math.floor(cell / 10)) + (cell % 10 + 1);
}

// A bow from 0–99 points right. Adding 100 points it down.
export function shipCells(bow: number, ship: number): number[] {
    if (!Number.isInteger(bow) || bow < 0 || bow >= 200) {
        return [];
    }
    const vertical = bow >= 100;
    const start = bow % 100;
    const length = ships[ship].length;
    const offset = vertical ? Math.floor(start / 10) : start % 10;
    if (offset + length > 10) {
        return [];
    }
    return Array.from({ length }, (_, i) => start + i * (vertical ? 10 : 1));
}

export function canPlace(fleet: readonly number[], ship: number, bow: number) {
    const cells = shipCells(bow, ship);
    return cells.length > 0 &&
        !fleet.some((other, index) => index !== ship && shipCells(other, index).some((cell) => cells.includes(cell)));
}

export function legalFleet(fleet: readonly number[]) {
    return fleet.length === ships.length && ships.every((_, ship) => canPlace(fleet.slice(0, ship), ship, fleet[ship]));
}

const bows = Array.from({ length: 200 }, (_, i) => i);

export function createFleet(random: () => number): number[] {
    const fleet: number[] = [];
    for (const ship of ships.keys()) {
        const legal = bows.filter((bow) => canPlace(fleet, ship, bow));
        fleet.push(legal[Math.floor(random() * legal.length)]);
    }
    return fleet;
}
