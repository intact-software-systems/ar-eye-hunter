import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import { toError } from '@shared/resilience/to-error.ts';

/** What this tab kept under the key before a reload; undefined for nothing, or for what cannot be read. */
export function readTabCopy<T>(key: string, decode: (copy: ApiJsonValue) => T | undefined): T | undefined {
    try {
        return decode(JSON.parse(sessionStorage.getItem(key) ?? 'null'));
    }
    catch {
        return undefined;
    }
}

/** A tab that keeps nothing still works; only a reload of it forgets. */
export function writeTabCopy(key: string, copy: object): void {
    try {
        sessionStorage.setItem(key, JSON.stringify(copy));
    }
    catch (error) {
        console.warn('A reload of this page will forget what was written here:', toError(error).message);
    }
}
