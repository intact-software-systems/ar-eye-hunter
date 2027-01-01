type WireValue = string | number | boolean | null | readonly WireValue[] | WireObject;

interface WireObject {
    readonly [field: string]: WireValue;
}

/**
 * The frame with the levels of JSON text the platform adds carried as values: `payload.resource`, and the snapshot
 * inside a snapshot page that is whole. The app's own levels stay (RW5). A slim frame stays as it is: its payload is no
 * JSON text inside JSON (RW30), and the snapshot inside a page it carries stays text and counts as such.
 */
export function toPlatformUnnestedText(text: string): string {
    const message = parseWireObject(text);
    const payload = toWireObject(message?.payload);
    if (message === undefined || typeof payload.resource !== 'string') {
        return text;
    }
    const resource = parseNestedText(payload.resource);
    const page = toWireObject(resource);
    const value = page.kind === 'state-snapshot-page' && page.count === 1
        ? { ...page, chunk: parseNestedText(String(page.chunk)) }
        : resource;
    return JSON.stringify({ ...message, payload: { ...payload, resource: value } });
}

/** The frame with every level of JSON text carried as a value, the app's own included. A slim frame stays as it is here too. */
export function toFullyUnnestedText(text: string): string {
    const message = parseWireObject(text);
    return message === undefined ? text : JSON.stringify(toUnnestedValue(message));
}

/** Undefined for a frame that is no JSON object and so no AL message, such as a clock reply. */
function parseWireObject(text: string): WireObject | undefined {
    const value = parseNestedText(text);
    return isWireObject(value) ? value : undefined;
}

export function toWireObject(value: WireValue | undefined): WireObject {
    return isWireObject(value) ? value : {};
}

function toUnnestedValue(value: WireValue): WireValue {
    if (typeof value === 'string') {
        return toUnnestedString(value);
    }
    if (Array.isArray(value)) {
        return value.map(toUnnestedValue);
    }
    return isWireObject(value)
        ? Object.fromEntries(Object.entries(value).map(([field, item]) => [field, toUnnestedValue(item)]))
        : value;
}

/** Text that only looks like JSON stays text. A bare number stays text too: an app may mean the string. */
function toUnnestedString(text: string): WireValue {
    const value = /^["{[]/.test(text) ? parseNestedText(text) : text;
    return value === text ? text : toUnnestedValue(value);
}

function parseNestedText(text: string): WireValue {
    try {
        return JSON.parse(text) as WireValue;
    }
    catch {
        return text;
    }
}

function isWireObject(value: WireValue | undefined): value is WireObject {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
