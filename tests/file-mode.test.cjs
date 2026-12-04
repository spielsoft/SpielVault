const test = require('node:test');
const assert = require('node:assert/strict');
require('./storage-fixture.cjs');
require('../file-mode.js');

class Directory {
  kind = 'directory';
  entries = new Map();
  constructor(name) { this.name = name; }
  async isSameEntry(other) { return other === this; }
  async requestPermission() { return 'granted'; }
  async *values() { yield* this.entries.values(); }
  async getDirectoryHandle(name,options) { return this.lookup(name,'directory',options); }
  async getFileHandle(name,options) { return this.lookup(name,'file',options); }
  async removeEntry(name) { this.entries.delete(name); }
  lookup(name,kind,{create = false} = {}) {
    if (!this.entries.has(name)) {
      if (!create) throw new DOMException('Missing','NotFoundError');
      this.entries.set(name,kind === 'file' ? new FixtureFile(name) : new Directory(name));
    }
    const entry = this.entries.get(name);
    if (entry.kind !== kind) throw new DOMException('Wrong type','TypeMismatchError');
    return entry;
  }
}

class FixtureFile {
  kind = 'file';
  data = new Blob();
  constructor(name) { this.name = name; }
  async isSameEntry(other) { return other === this; }
  async getFile() { return this.data; }
  async createWritable() {
    let staged;
    return {
      write: bytes => { staged = new Blob([bytes]); },
      close: () => { this.data = staged; },
      abort: async () => { staged = null; }
    };
  }
}

async function fixture() {
  const root = new Directory('Test Vault');
  await root.getFileHandle('.spielvault-test',{create:true});
  window.showDirectoryPicker = async () => root;
  return {root,session:await window.localVault.open()};
}

test('pinned folders, stable identities and Obsidian byte preservation',async () => {
  const {root,session} = await fixture();
  assert.equal((await window.localVault.open()).id,session.id);
  const other = await fixture();
  assert.notEqual(other.session.id,session.id);
  assert.equal(other.session.name,session.name);
  await session.createFolder({path:'Talks'});
  const original = '\uFEFF---\r\ntitle: Ω\r\n---\r\n';
  const saved = await session.save({path:'Talks/Q.md',text:original,version:null});
  const restored = await window.localVault.restore(session.id,{interactive:true});
  assert.deepEqual((await restored.list()).notes.map(({path,text,version}) => ({path,text,version})),[saved]);
  assert.deepEqual((await other.session.list()).notes,[]);
  const talks = await root.getDirectoryHandle('Talks');
  const file = await talks.getFileHandle('Q.md');
  assert.deepEqual(Buffer.from(await file.data.arrayBuffer()),Buffer.from(original));
  file.data = new Blob(['External edit']);
  await assert.rejects(session.save({...saved,text:'stale'}),e => e.status === 409 && e.current.text === 'External edit');
  await talks.removeEntry('Q.md');
  await assert.rejects(session.save(saved),e => e.status === 409 && e.current === null);
  await assert.rejects(session.save({path:'.obsidian/wrong.md',text:'x',version:null}),/hidden files/);
});

test('local attachments follow settings, create nested folders and preserve binary bytes on name collision',async () => {
  const {root,session} = await fixture();
  assert.equal(await session.attachmentSetting(),'');
  const settings = await root.getDirectoryHandle('.obsidian',{create:true});
  (await settings.getFileHandle('app.json',{create:true})).data = new Blob(['{"attachmentFolderPath":"./Images"}']);
  assert.equal(await session.attachmentSetting(),'./Images');
  const path = 'Talks/Images/Pasted image 123.png';
  const bytes = Uint8Array.of(0,4,128,255);
  await session.saveImage(path,new Blob([bytes]));
  assert.deepEqual(await session.listImages(),[path]);
  const before = await session.readImage(path);
  assert.equal(before.type,'image/png');
  await assert.rejects(session.saveImage(path,new Blob(['replacement'])),{status:409});
  assert.deepEqual(new Uint8Array(await (await session.readImage(path)).arrayBuffer()),bytes);
});
