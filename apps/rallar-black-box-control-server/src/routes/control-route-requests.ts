export function isReadRequest(request: Request): boolean {
    return request.method === 'GET' || request.method === 'HEAD';
}

/** Undefined also when a segment cannot be decoded: it names nothing. */
export function toPathParameters(pathname: string, pattern: RegExp): readonly string[] | undefined {
    const match = pattern.exec(pathname);
    try {
        return match?.slice(1).map((segment) => decodeURIComponent(segment));
    }
    catch {
        return undefined;
    }
}
