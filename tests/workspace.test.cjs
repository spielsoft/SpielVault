const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {IDBFactory,IDBKeyRange} = require('fake-indexeddb');

function client(indexedDB) {
  const window = {indexedDB,IDBKeyRange,crypto,structuredClone,TextEncoder,TextDecoder};
  window.window = window; vm.createContext(window);
  for (const file of ['vault-common.js','workspace.js','notebook.js','sample-vault.js']) {
    vm.runInContext(fs.readFileSync(file,'utf8'),window);
  }
  return window;
}
async function open(indexedDB) {
  const w = client(indexedDB), session = await w.sampleVault.open();
  const book = new w.Notebook(session);
  if (!(await book.load())) await book.refresh();
  return {book,session,w};
}

test('closed tab recovers local draft offline, retries and preserves the original comparison version',async()=>{
  const db = new IDBFactory();
  const {book,session} = await open(db);
  const path = 'Quick notes.md', opened = book.get(path);
  await book.edit(path,'pending α',opened.version);
  book.session = {...session,save:async()=>{throw new TypeError('Offline');}};
  await assert.rejects(book.sync(),/Offline/);
  const {book:reopened} = await open(db);
  assert.equal(reopened.get(path).text,'pending α');
  assert.ok(reopened.paths().includes('Projects/Calibration sketch.md'));
  const remote = await session.save({path,version:opened.version,text:'external revision'});
  await reopened.sync();
  assert.equal(reopened.conflicts.get(path).text,remote.text);
  const copy = 'Quick notes (draft).md';
  await reopened.edit(copy,reopened.get(path).text,null);
  await reopened.dismissDraft(path);
  await reopened.sync();
  const final = await session.list();
  assert.equal(final.notes.find(n=>n.path===copy).text,'pending α');
  assert.equal(final.notes.find(n=>n.path===path).text,remote.text);
  assert.equal((await open(db)).book.get(path).text,remote.text);
});

test('new offline folders and notes survive restart and land in their selected destination',async()=>{
  const db = new IDBFactory(), {book} = await open(db);
  await book.createFolder('Workshop/Evening');
  await book.edit('Workshop/Evening/Discussion.md','sample conversation',null);
  const {book:reopened,session} = await open(db);
  assert.ok(reopened.folders.includes('Workshop/Evening'));
  await reopened.sync();
  assert.ok((await session.list()).notes.some(n=>n.text==='sample conversation'));
  assert.equal(reopened.drafts.size,0);
});

test('typing during an in-flight write retains the later text and rebases its disk version',async()=>{
  const db = new IDBFactory(), {book,session} = await open(db);
  let release,started;
  const waiting = new Promise(r=>release=r), entered = new Promise(r=>started=r);
  book.session = {...session,save:async data=>{started();await waiting;return session.save(data);}};
  const path = 'Quick notes.md';
  await book.edit(path,'first',book.get(path).version);
  const sending = book.sync(); await entered;
  await book.edit(path,'second',book.get(path).version);
  release(); await sending;
  const {book:again} = await open(db);
  assert.equal(again.get(path).text,'second');
  await again.sync();
  assert.ok((await session.list()).notes.some(n=>n.text==='second'));
});

test('simultaneous tabs retain divergent offline drafts',async()=>{
  const db=new IDBFactory(), {book:a}=await open(db), {book:b}=await open(db);
  const path='Quick notes.md';
  await a.edit(path,'tablet draft',a.get(path).version);
  await b.edit(path,'laptop draft',b.get(path).version);
  const {book:again}=await open(db);
  assert.deepEqual([...again.drafts.values()].map(d=>d.text).sort(),['laptop draft','tablet draft']);
});

test('a slow refresh cannot undo a save in the reopened offline snapshot',async()=>{
  const db=new IDBFactory(), {book,session}=await open(db);
  let release,started;
  const waiting=new Promise(r=>release=r), entered=new Promise(r=>started=r);
  book.session={...session,list:async()=>{
    const old=await session.list();
    started(); await waiting; return old;
  }};
  const refresh=book.refresh(); await entered;
  const path='Quick notes.md';
  await book.edit(path,'new during refresh',book.get(path).version);
  const save=book.sync();
  release(); await refresh; await save;
  const {book:reopened}=await open(db);
  assert.equal(reopened.get(path).text,'new during refresh');
});

test('a folder name collision cannot block unrelated note saves',async()=>{
  const db=new IDBFactory(),{book,session}=await open(db);
  await book.createFolder('Occupied');
  book.session={...session,createFolder:async()=>{throw Object.assign(new Error('Name taken'),{status:409});}};
  const path='Quick notes.md';
  await book.edit(path,'still saved',book.get(path).version);
  await assert.rejects(book.sync(),/Occupied/);
  assert.equal((await session.list()).notes.find(n=>n.path===path).text,'still saved');
});
