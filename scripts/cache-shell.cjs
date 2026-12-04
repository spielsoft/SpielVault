// Hash every local runtime asset; a changed bundle installs a new, complete offline shell.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const assets = fs.readdirSync(root).filter(name => /\.(?:html|js|css)$/.test(name) && name !== 'sw.js');
function collect(relative) {
  for (const entry of fs.readdirSync(path.join(root,relative),{withFileTypes:true})) {
    const name = relative + '/' + entry.name;
    if (entry.isDirectory()) collect(name);
    else if (/\.(?:js|css|woff2?|wasm|png)$/.test(name)) assets.push(name);
  }
}
collect('vendor');
collect('icons');
assets.sort();
const template = fs.readFileSync(path.join(__dirname,'sw.template'),'utf8');
const hash = crypto.createHash('sha256').update(template);
for (const name of assets) hash.update(name).update(fs.readFileSync(path.join(root,name)));
const version = hash.digest('hex').slice(0,16);
fs.writeFileSync(path.join(root,'sw.js'),template.replace('__VERSION__',version).replace('__ASSETS__',JSON.stringify(assets,null,2)));

if (process.argv.includes('--package')) {
  const { execFileSync } = require('node:child_process');
  const dist = path.join(root, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  const staging = fs.mkdtempSync(path.join(dist, 'package-'));
  try {
    const archive = path.join(staging, 'SpielVault-web.zip');
    const licenses = fs.readdirSync(path.join(root, 'vendor'))
      .filter(name => name.endsWith('.LICENSE.txt')).map(name => 'vendor/' + name);
    execFileSync('zip', ['-q', archive, '-@'], {
      cwd: root, input: [...assets, 'sw.js', 'LICENSE', ...licenses].join('\n') + '\n'
    });
    fs.renameSync(archive, path.join(dist, 'SpielVault-web.zip'));
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}
