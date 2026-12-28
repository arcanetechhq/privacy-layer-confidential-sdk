import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { defineConfig, type Options } from 'tsup';

const ONLY_NEEDED = `
export { default as buildBabyjub } from 'circomlibjs/src/babyjub.js';
export { default as buildMimc7 } from 'circomlibjs/src/mimc7.js';
export { buildPoseidon } from 'circomlibjs/src/poseidon_wasm.js';
`;

/** The page needs three functions of `circomlibjs`, and its main file brings a whole Ethereum client. */
const browserOnly: NonNullable<Options['esbuildPlugins']>[number] = {
  name: 'browser-only',
  setup(build) {
    build.onResolve({ filter: /^circomlibjs$/ }, ({ resolveDir }) => ({
      path: 'circomlibjs',
      namespace: 'only-needed',
      pluginData: resolveDir,
    }));
    build.onLoad({ filter: /.*/, namespace: 'only-needed' }, ({ pluginData }) => ({
      contents: ONLY_NEEDED,
      resolveDir: pluginData as string,
    }));
    build.onResolve({ filter: /^circomlibjs\/src\// }, ({ path, resolveDir }) => ({
      path: createRequire(`${resolveDir}/`)
        .resolve('circomlibjs')
        .replace(/circomlibjs\/.*$/u, path),
    }));
    // Named by code for Node.js that the page never reaches.
    build.onResolve(
      { filter: /^(?:fs|path|os|crypto|readline|constants)$/ },
      ({ path }) => ({
        path,
        namespace: 'absent',
      }),
    );
    build.onLoad({ filter: /.*/, namespace: 'absent' }, () => ({ contents: '' }));
  },
};

/** One file that works without a site: the code is inside, and the browser refuses any other. */
async function writeExitPage(): Promise<void> {
  const built = 'dist/exit/main.global.js';
  const code = await readFile(built, 'utf8');
  const script = code.replaceAll('</script', String.raw`<\/script`).trim();
  const digest = createHash('sha256').update(script).digest('base64');
  const page = await readFile('src/exit/page/page.html', 'utf8');
  const html = page
    .replace('%SCRIPT_HASH%', () => `sha256-${digest}`)
    .replace(/<script>\s*%SCRIPT%\s*<\/script>/u, () => `<script>${script}</script>`);
  await writeFile('dist/exit/shared-account-exit.html', html);
  await rm(built);
}

export default defineConfig({
  outDir: 'dist/exit',
  format: ['iife'],
  minify: true,
  target: 'es2022',
  platform: 'browser',
  noExternal: [/.*/u],
  define: { global: 'globalThis' },
  esbuildPlugins: [browserOnly],
  onSuccess: writeExitPage,
});
