const appChosenIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/;

/** An id that the app makes up and the server only compares: up to 128 characters that need no escaping in a log or a path. */
export function decodeAppChosenId(value: unknown, label: string): string {
    if (typeof value !== 'string' || !appChosenIdPattern.test(value)) {
        throw new TypeError(`${label} is invalid`);
    }
    return value;
}
