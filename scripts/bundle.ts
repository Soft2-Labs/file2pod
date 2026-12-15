// Bundle file2pod and its dependencies into one file for the Linux packages: bun scripts/bundle.ts
// Output: build/file2pod.mjs, run by the Node.js runtime shipped inside the .deb/.rpm.
import { define, failOn, noDevtools, version } from './common.ts';

failOn(
  await Bun.build({
    entrypoints: ['src/cli.ts'],
    target: 'node',
    format: 'esm',
    outdir: 'build',
    naming: 'file2pod.mjs',
    minify: true,
    define,
    plugins: [noDevtools],
  }),
);
console.log(`bundled build/file2pod.mjs (file2pod ${version})`);
