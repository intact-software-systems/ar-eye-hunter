/**
 * The packages a page build replaces, by name, with the file it takes instead (D1364). Every app's Vite config, the
 * bundle measurement and the bundle tests read it here, so the size measured is the size shipped. Servers keep the
 * packages. The path comes from `URL` because this package is type-checked without Node.
 */
export const pageBundleAlias: Readonly<Record<string, string>> = {
    jsbi: decodeURIComponent(new URL('./native-big-int-jsbi.ts', import.meta.url).pathname)
};
