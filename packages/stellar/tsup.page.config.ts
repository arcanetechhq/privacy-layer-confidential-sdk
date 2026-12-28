import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { defineConfig } from 'tsup';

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
  onSuccess: writeExitPage,
});
