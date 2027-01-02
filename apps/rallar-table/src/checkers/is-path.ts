function isSquare(value: unknown): value is string {
    return typeof value === 'string' && /^[a-h][1-8]$/.test(value) &&
        (value.charCodeAt(0) + Number(value[1])) % 2 === 0;
}
export function isPath(value: unknown): value is readonly string[] {
    return Array.isArray(value) && value.length >= 2 && value.length <= 13 && value.every(isSquare);
}
