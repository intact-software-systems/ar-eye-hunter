/** The names of the functions on the way to a random id. The same page code gives the same names in a browser. */
export function toCallPath(stack: string): string {
    // The first line is the error's, the second the function that makes the id.
    return stack.split('\n').slice(2)
        .filter((line) => /^\s+at (?!async )/.test(line))
        .map((line) => (/at (?:new )?(.+?) \(/.exec(line)?.[1] ?? '').replace(/ \[as .*/, '').split('.').at(-1)!)
        .filter((name) => /^[\w$#]+$/.test(name)).slice(0, 5).join('<');
}

/** The part of the path that is the page's own: who called its `enter` differs between the bench and a browser. */
export function toPathWithinPage(callPath: string): string {
    return callPath.replace(/(^|<)enter<.*/, '$1enter');
}
