import { computeDeflatedByteLengths, type DeflateStreamInput } from './compute-deflated-byte-lengths.ts';

const input = await Bun.stdin.json() as DeflateStreamInput;
console.log(JSON.stringify(await computeDeflatedByteLengths(input)));
