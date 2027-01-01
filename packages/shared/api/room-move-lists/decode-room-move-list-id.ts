const listIdPattern = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/;

/** The shape a list id and a rules id share: up to 128 characters that need no escaping in a log or a path. */
export function decodeRoomMoveListId(value: unknown, label: string): string {
    if (typeof value !== 'string' || !listIdPattern.test(value)) {
        throw new TypeError(`${label} is invalid`);
    }
    return value;
}
