import {build} from 'esbuild';
import {copyFile} from 'node:fs/promises';

await build({
  entryPoints: ['src/heic-decoder.js'],
  outfile: 'vendor/heic-decoder.js',
  bundle: true,
  minify: true,
  format: 'iife',
  banner: {js: '/*! heic-to v1.6.7, LGPL-3.0-or-later. See heic-to.LICENSE.txt and https://github.com/hoppergee/heic-to */'}
});
await copyFile('node_modules/heic-to/LICENSE', 'vendor/heic-to.LICENSE.txt');
