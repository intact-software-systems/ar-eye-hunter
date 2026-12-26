export class StrokePath {
    readonly points: number[];
    readonly pressures?: number[];

    constructor(cell: number, pressure?: number) {
        this.points = [cell];
        if (pressure !== undefined) {
            this.pressures = [pressure];
        }
    }

    append(cell: number, pressure: number) {
        const { points, pressures } = this;
        const last = points.length - 1;
        if (points[last] === cell) {
            if (!pressures || pressures[last] === pressure) {
                return false;
            }
            // A stationary pen only needs arrival, peak and departure samples.
            if (points[last - 1] === cell && points[last - 2] === cell) {
                pressures[last - 1] = Math.max(pressures[last - 1], pressures[last]);
                pressures[last] = pressure;
                return true;
            }
        }
        points.push(cell);
        pressures?.push(pressure);
        return true;
    }
}
