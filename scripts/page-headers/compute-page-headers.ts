import { createHash } from 'node:crypto';

/** What one game's page uses beyond the policy that every game page shares. */
export interface PageNeeds {
    /** Scanning an invitation's QR code. */
    readonly camera: boolean;
    /** Ajv turns each JSON Schema into a function in the page, which needs `'unsafe-eval'`. */
    readonly compilesSchemas: boolean;
    /** A model file holds its textures, and the loader reads each one back by a `blob:` address. */
    readonly unpacksTextures: boolean;
}

export interface PageHeadersInput {
    readonly needs: PageNeeds;
    /** The finished `index.html`. Its inline scripts and styles are allowed by their hash. */
    readonly html: string;
    /** Undefined when the page reaches the API through its own origin. */
    readonly apiBaseUrl: string | undefined;
}

export type PageHeaders = Readonly<Record<string, string>>;

const DENIED_FEATURES = [
    'accelerometer',
    'camera',
    'display-capture',
    'geolocation',
    'gyroscope',
    'hid',
    'idle-detection',
    'local-fonts',
    'magnetometer',
    'microphone',
    'midi',
    'payment',
    'publickey-credentials-get',
    'screen-wake-lock',
    'serial',
    'usb',
    'window-management',
    'xr-spatial-tracking'
];

export function computePageHeaders({ needs, html, apiBaseUrl }: PageHeadersInput): PageHeaders {
    return {
        'Content-Security-Policy': toContentSecurityPolicy({ needs, html, apiBaseUrl }),
        'Permissions-Policy': DENIED_FEATURES
            .map((feature) => `${feature}=${feature === 'camera' && needs.camera ? '(self)' : '()'}`)
            .join(', '),
        'Referrer-Policy': 'no-referrer',
        'Strict-Transport-Security': 'max-age=31536000',
        'X-Content-Type-Options': 'nosniff'
    };
}

/** What the page's host reads from the root of the published files: one rule for every address. */
export function toHeadersFile(headers: PageHeaders): string {
    return ['/*', ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`), ''].join('\n');
}

function toContentSecurityPolicy({ needs, html, apiBaseUrl }: PageHeadersInput): string {
    const directives = {
        'default-src': ['\'none\''],
        'script-src': [
            '\'self\'',
            ...toInlineHashes(html, 'script'),
            ...(needs.compilesSchemas ? ['\'unsafe-eval\''] : [])
        ],
        'style-src': ['\'self\'', ...toInlineHashes(html, 'style')],
        'img-src': ['\'self\'', 'blob:', 'data:'],
        'connect-src': ['\'self\'', ...toApiOrigins(apiBaseUrl), ...(needs.unpacksTextures ? ['blob:'] : [])],
        'manifest-src': ['\'self\''],
        'worker-src': ['\'self\''],
        'base-uri': ['\'none\''],
        'form-action': ['\'none\''],
        'frame-ancestors': ['\'none\'']
    };
    return Object.entries(directives).map(([name, sources]) => [name, ...sources].join(' ')).join('; ');
}

function toInlineHashes(html: string, tag: 'script' | 'style'): readonly string[] {
    const elements = html.matchAll(new RegExp(`<${tag}(?![^>]*\\ssrc=)[^>]*>([\\s\\S]*?)</${tag}>`, 'giu'));
    return [...elements].map(([, content]) => `'sha256-${createHash('sha256').update(content).digest('base64')}'`);
}

/** A page calls one API over HTTP and WebSocket on the same host. */
function toApiOrigins(apiBaseUrl: string | undefined): readonly string[] {
    if (!apiBaseUrl) {
        return [];
    }
    const { host, origin, protocol } = new URL(apiBaseUrl);
    if (!['http:', 'https:'].includes(protocol) || host.includes('*')) {
        throw new Error(`VITE_RALLAR_API_BASE_URL must name one host over http or https, not ${apiBaseUrl}`);
    }
    return [origin, origin.replace(/^http/u, 'ws')];
}
