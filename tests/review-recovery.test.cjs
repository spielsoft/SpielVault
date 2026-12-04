// Recovery fixes from the 2026-12-02 review: per-note journal failures, a photo
// that GitHub rejects, and the offline shell for a bookmarked root with a query.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {IDBFactory,IDBKeyRange} = require('fake-indexeddb');

function client(indexedDB) {
  const w = {indexedDB,IDBKeyRange,crypto,structuredClone,TextEncoder,TextDecoder};
  w.window = w; vm.createContext(w);
  for (const file of ['vault-common.js','workspace.js','notebook.js','sample-vault.js']) vm.runInContext(fs.readFileSync(file,'utf8'),w);
  return w;
}
async function open(indexedDB) {
  const w = client(indexedDB), session = await w.sampleVault.open();
  const book = new w.Notebook(session);
  if (!(await book.load())) await book.refresh();
  return book;
}

test('a later successful draft write cannot hide an earlier failed one', async () => {
  const db = new IDBFactory();
  const book = await open(db);
  const a = 'Quick notes.md', b = 'Projects/Calibration sketch.md';
  let failures = 1;
  const journal = book.journal;
  book.journal = {...journal, stage:(...args) => failures-- > 0
    ? Promise.reject(new Error('Quota exceeded')) : journal.stage(...args)};
  await assert.rejects(book.edit(a,'edit to A',book.get(a).version),/Quota/);
  assert.equal(book.persistenceFailed,true);
  await book.edit(b,'edit to B',book.get(b).version);
  assert.equal(book.persistenceFailed,false);
  const reopened = await open(db);
  assert.equal(reopened.get(a).text,'edit to A','The failed write must be retried, not dropped.');
  assert.equal(reopened.get(b).text,'edit to B');

  // A write that keeps failing stays reported after other notes succeed.
  book.journal = {...journal, stage:(vault,draft,previous) => draft.path === a
    ? Promise.reject(new Error('Quota exceeded')) : journal.stage(vault,draft,previous)};
  await assert.rejects(book.edit(a,'second edit to A',book.get(a).version));
  await assert.rejects(book.edit(b,'second edit to B',book.get(b).version));
  assert.equal(book.persistenceFailed,true);
  assert.ok(book.failed.has(a));
  assert.ok(!book.failed.has(b));
});

test('a photo GitHub rejects stays queued without blocking the photos after it', async () => {
  global.indexedDB = new IDBFactory(); global.IDBKeyRange = IDBKeyRange;
  global.window = global;
  require('../vault-common.js'); require('../media.js'); require('../photo-queue.js');
  const id = 'test:camera', saved = [];
  let calls = 0;
  const vault = {id, attachmentSetting:async () => '',
    async saveImage(path,data) {
      calls++;
      if ((await data.text()) === 'bad') throw Object.assign(new Error('GitHub rejected this change.'),{status:422});
      saved.push(path);
    },
    readImage:async () => { throw new Error('not reached'); }};
  const compress = vaultMedia.compress;
  vaultMedia.compress = async input => new Blob([await input.arrayBuffer()],{type:'image/jpeg'});
  try {
    await photoQueue.add(id,new File(['bad'],'one.jpg',{type:'image/jpeg'}));
    await new Promise(resolve => setTimeout(resolve,2));
    await photoQueue.add(id,new File(['good'],'two.jpg',{type:'image/jpeg'}));
    const result = await photoQueue.drain(vault);
    assert.equal(saved.length,1,'The second photo must upload even though the first was rejected.');
    assert.equal(result.pending,1);
    assert.equal(result.error.status,422);
    // A destination-wide failure still stops the pass.
    calls = 0;
    vault.saveImage = async () => { calls++; throw new TypeError('offline'); };
    await photoQueue.add(id,new File(['third'],'three.jpg',{type:'image/jpeg'}));
    await photoQueue.drain(vault);
    assert.equal(calls,1);
  } finally { vaultMedia.compress = compress; }
});

test('the offline shell serves the editor for the site root with a query string', async () => {
  const handlers = {}, scope = 'https://example.invalid/spielvault/';
  const entries = new Map();
  const cache = {async addAll(reqs) { for (const r of reqs) entries.set(r.url,fs.readFileSync(r.url.slice(scope.length))); },
    match:url => entries.get(url)};
  const ctx = {self:{registration:{scope},addEventListener:(type,cb) => handlers[type] = cb,clients:{claim:async () => {}},skipWaiting:async () => {}},
    caches:{open:async () => cache,keys:async () => []},URL,Request,fetch:() => { throw Error('Must work offline'); }};
  vm.runInNewContext(fs.readFileSync('sw.js','utf8'),ctx);
  let task; handlers.install({waitUntil:p => task = p}); await task;
  for (const url of [scope, scope + '?source=bookmark', scope + 'index.html?source=bookmark']) {
    let result; handlers.fetch({request:new Request(url),respondWith:p => result = p});
    assert.ok(result,'Not served offline: ' + url);
    assert.ok((await result).equals(entries.get(scope + 'index.html')));
  }
});
