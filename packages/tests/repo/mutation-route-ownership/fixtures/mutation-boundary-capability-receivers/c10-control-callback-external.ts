export function passArbitraryValueToExternal(
    external: (value: object) => void
): void {
    external({ value: 'ordinary' });
}
