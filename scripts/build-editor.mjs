import {build} from 'esbuild';
import {readFile, readdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';

const result = await build({
  entryPoints:['src/editor.js'],
  outfile:'vendor/editor.js',
  bundle:true,
  format:'iife',
  target:['safari16','chrome110'],
  minify:true,
  legalComments:'eof',
  metafile:true
});

// Ship the licenses for exactly the packages included in the offline bundle.
const directories = new Set();
for (const file of Object.keys(result.metafile.inputs)) {
  const match = file.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//);
  if (match) directories.add(match[1]);
}
const notices = [];
for (const dir of [...directories].sort()) {
  const pkg = JSON.parse(await readFile(join(dir,'package.json'),'utf8'));
  const names = (await readdir(dir)).filter(n => /^(licen[sc]e|notice)(?:[.-].*)?$/i.test(n)).sort();
  if (!names.length) throw new Error('Missing license for ' + pkg.name);
  notices.push(pkg.name + ' ' + pkg.version);
  for (const name of names) notices.push((await readFile(join(dir,name),'utf8')).trim());
}
await writeFile('vendor/editor.LICENSE.txt',notices.join('\n\n') + '\n');
