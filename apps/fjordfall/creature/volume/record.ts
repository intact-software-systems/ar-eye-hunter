import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

export function validSolidPoint(value: ApiJsonValue | undefined, limit: number): boolean {
    return isApiJsonObject(value) &&
        [value.x, value.y, value.z].every((n) => typeof n === 'number' && Math.abs(n) <= limit);
}

export function validSolidStrokes(
    value: ApiJsonValue | undefined,
    limits: { strokes: number; coordinate: number; },
    outlineLength: number
): boolean {
    return value === undefined ||
        outlineLength >= 3 && Array.isArray(value) && value.length <= limits.strokes &&
            Array.from(value).every((stroke) =>
                isApiJsonObject(stroke) && typeof stroke.cut === 'boolean' && typeof stroke.radius === 'number' &&
                stroke.radius > 0 &&
                stroke.radius <= 1 && validSolidPoint(stroke.from, limits.coordinate) &&
                validSolidPoint(stroke.to, limits.coordinate)
            );
}
