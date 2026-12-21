// Bundles the extension's TypeScript into extension/dist so Chrome can load the extension folder.
import { build } from 'esbuild';

await build({
  entryPoints: ['background', 'platform', 'popup', 'fill', 'capture'].map((name) => `extension/src/${name}.ts`),
  outdir: 'extension/dist',
  bundle: true,
  format: 'iife',
  target: 'chrome120',
  logLevel: 'info',
});
