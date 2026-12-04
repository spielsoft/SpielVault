// Fixes for Codex's check of the review fixes (findings 3, 10, 15, 17-21).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');
const {fakeGitHub} = require('./github-fake.cjs');
const {IDBFactory,IDBKeyRange} = require('fake-indexeddb');
const root = path.resolve(__dirname,'..');

async function wait(check, label = check.toString()) {
  for (let i=0; i<400; i++) {
    if (await check()) return;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.fail('Timed out waiting for ' + label);
}
async function sample(t, notes = [], db = new IDBFactory()) {
  const dom = new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'),
    {url:'https://synthetic.invalid/', runScripts:'outside-only', pretendToBeVisual:true});
  const w = dom.window;
  t.after(()=>w.close());
  Object.assign(w,{indexedDB:db,IDBKeyRange,TextEncoder,TextDecoder,structuredClone,URL});
  Object.defineProperty(w,"crypto",{value:globalThis.crypto}); // jsdom lacks crypto.subtle.
  w.Range.prototype.getClientRects=()=>[];
  w.Range.prototype.getBoundingClientRect=()=>new w.DOMRect();
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  let editor;
  for (const script of w.document.querySelectorAll('script[src]')) {
    w.eval(fs.readFileSync(path.join(root,script.getAttribute('src')),'utf8'));
    if (script.getAttribute('src')==='vendor/editor.js') {
      const create=w.SpielEditor.create;
      w.SpielEditor.create=(...args)=>(editor=create(...args));
    }
  }
  const el = id=>w.document.getElementById(id);
  const session = await w.sampleVault.open();
  for (const note of notes) await session.save({...note,version:null});
  el('sample').click();
  await wait(()=>!el('vaultDialog').open,'sample vault');
  const open = async title => {
    [...el('list').querySelectorAll('.item')].find(item=>item.querySelector('strong').textContent===title).click();
    await wait(()=>el('title').textContent===title,'note '+title);
  };
  const stored = async file => (await session.list()).notes.find(n=>n.path===file)?.text;
  return {w,el,session,open,stored,db,get editor(){return editor;}};
}

test('a copy that cannot be stored on the device leaves the original draft in place', async t => {
  const app = await sample(t,[{path:'Original.md',text:'start\n'}]);
  const {el,w} = app;
  await app.open('Original');
  app.editor.replaceRange(0,0,'precious ');
  await wait(()=>el('status').textContent==='Draft saved on this device');
  const stage = w.VaultJournal.stage;
  w.VaultJournal.stage = (vault,draft,previous) => draft.path.includes('(draft)')
    ? Promise.reject(new Error('Quota exceeded')) : stage(vault,draft,previous);
  el('saveCopy').click(); el('createSubmit').click();
  await wait(()=>/draft was kept/.test(el('createError').textContent),'copy refusal');
  const drafts = await w.VaultJournal.list('sample:v1','draft');
  assert.deepEqual(drafts.map(d=>[d.path,d.text]),[['Original.md','precious start\n']]);
});

test('leaving a vault is refused while a draft exists only in the page', async t => {
  const app = await sample(t,[{path:'Fragile.md',text:'start\n'}]);
  const {el,w,session} = app;
  await app.open('Fragile');
  w.VaultJournal.stage = () => Promise.reject(new Error('Quota exceeded'));
  session.save = async () => { throw new TypeError('offline'); };
  app.editor.replaceRange(0,0,'only here ');
  await wait(()=>/Not saved on this device/.test(el('status').textContent),'storage failure shown');
  el('vaultButton').click();
  el('disconnect').click();
  await wait(()=>/Not yet saved anywhere but this page: Fragile/.test(el('vaultError').textContent),'disconnect refused');
  assert.equal(el('title').textContent,'Fragile');
  el('sample').click();
  await wait(()=>/Not yet saved anywhere/.test(el('vaultError').textContent),'switch refused');
  assert.match(el('editor').value,/^only here /);
});

test('a heading link skips code examples, and a nested link uses its last heading', async t => {
  const body = '```\n## Results\n```\n\n    ## Results\n\n# Part one\n\n## Results\n\n# Part two\n\n## Results\n';
  const app = await sample(t,[{path:'Doc.md',text:body},
    {path:'Links.md',text:'[[Doc#Results]] [[Doc#Part two#Results]] [[Doc#Part one#Missing]]\n'}]);
  const {el} = app;
  const follow = async index => {
    await app.open('Links');
    el('read').click();
    el('preview').querySelectorAll('button.link')[index].click();
    await wait(()=>el('title').textContent==='Doc');
  };
  await follow(0);
  await wait(()=>el('editor').selectionStart===body.indexOf('# Part one\n\n## Results')+'# Part one\n\n'.length,'first real heading');
  await follow(1);
  await wait(()=>el('editor').selectionStart===body.indexOf('# Part one\n\n## Results')+'# Part one\n\n'.length,'nested form');
  await follow(2);
  await wait(()=>/No heading matches/.test(el('status').textContent),'missing nested heading');
});

test('editing one property keeps the other properties and line endings byte for byte', async t => {
  const text = '﻿---\r\ntitle: one\r\nblock: |+\r\n  kept\r\n\r\n---\r\nBody\r\n';
  const app = await sample(t,[{path:'Props.md',text}]);
  const {el,w} = app;
  await app.open('Props');
  el('frontmatter').value = el('frontmatter').value.replace('title: one','title: two');
  el('frontmatter').dispatchEvent(new w.Event('input'));
  el('save').click();
  await wait(async()=>await app.stored('Props.md')===text.replace('title: one','title: two'),'byte-exact properties');
  el('frontmatter').value = 'title: [broken';
  el('frontmatter').dispatchEvent(new w.Event('input'));
  await wait(()=>/Kept on this device until the properties are fixed/.test(el('status').textContent),'invalid YAML held');
  el('save').click();
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(await app.stored('Props.md'),text.replace('title: one','title: two'));
  el('frontmatter').value = 'title: fixed';
  el('frontmatter').dispatchEvent(new w.Event('input'));
  el('save').click();
  await wait(async()=>(await app.stored('Props.md')).startsWith('﻿---\r\ntitle: fixed\r\n---\r\nBody'),'fixed YAML saved');
});

test('an external refresh keeps the cursor and undo history in unchanged text', async t => {
  const dom = new JSDOM('<textarea></textarea>',{runScripts:'outside-only',pretendToBeVisual:true,url:'https://example.invalid/'});
  t.after(()=>dom.window.close());
  const w = dom.window;
  w.Range.prototype.getClientRects=()=>[];
  w.Range.prototype.getBoundingClientRect=()=>new w.DOMRect();
  w.eval(fs.readFileSync(path.join(root,'vendor/editor.js'),'utf8'));
  const editor = w.SpielEditor.create(w.document.querySelector('textarea'));
  t.after(()=>editor.view.destroy());
  editor.setText('top\nmiddle\nbottom');
  editor.replaceRange(4,4,'my ');            // local edit, recorded for undo
  const cursor = editor.view.state.selection.main.head;
  editor.replaceText('NEW top\nmy middle\nbottom END');
  assert.equal(editor.view.state.selection.main.head,cursor + 4);
  editor.view.contentDOM.dispatchEvent(new w.KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}));
  assert.equal(editor.view.state.doc.toString(),'NEW top\nmiddle\nbottom END');
});

function storage(t) {
  const w = {indexedDB:new IDBFactory(),IDBKeyRange,crypto,structuredClone,TextEncoder,TextDecoder};
  w.window = w; vm.createContext(w);
  for (const file of ['vault-common.js','workspace.js','notebook.js','sample-vault.js']) vm.runInContext(fs.readFileSync(file,'utf8'),w);
  return w;
}

test('a draft that reaches the vault no longer counts as unstored', async () => {
  const w = storage();
  const session = await w.sampleVault.open();
  const book = new w.Notebook(session);
  await book.refresh();
  book.journal = {...book.journal, stage:() => Promise.reject(new Error('Quota exceeded'))};
  const note = 'Quick notes.md';
  await assert.rejects(book.edit(note,'edited',book.get(note).version));
  assert.equal(book.persistenceFailed,true);
  await book.sync();
  assert.equal(book.drafts.has(note),false);
  assert.equal(book.persistenceFailed,false);
});

test('a GitHub wait is never cleared early, and new tokens start unconfirmed', async () => {
  require('./storage-fixture.cjs');
  require('../github-mode.js');
  const github = fakeGitHub('wait/vault',{id:7});
  github.set('Seed.md','seed');
  let release, requests = 0, mode = 'ok';
  global.fetch = async (url,options = {}) => {
    requests++;
    if (url.endsWith('/branches/main') && mode === 'hang') return new Promise(resolve => { release = () => resolve(github.handle(url,options)); });
    if ((options.method || 'GET') !== 'GET' && mode === 'limit') return {ok:false,status:429,headers:{get:n => n === 'retry-after' ? '120' : null},json:async () => ({})};
    return github.handle(url,options) ?? Promise.reject(Error('Unexpected ' + url));
  };
  const first = await window.githubVault.open({repository:'wait/vault',token:'one'});
  await first.save({path:'A.md',text:'a',version:null});
  assert.equal(first.writeConfirmed,true);
  // A read is in flight when a write is limited; its later success must not end the wait.
  mode = 'hang';
  const slow = first.list().catch(error => error);
  await new Promise(resolve => setTimeout(resolve,10));
  mode = 'limit';
  await assert.rejects(first.save({path:'B.md',text:'b',version:null}),{status:429});
  release();
  assert.equal((await slow).status,429);
  const before = requests;
  await assert.rejects(first.save({path:'C.md',text:'c',version:null}),{status:429});
  assert.equal(requests,before,'An earlier success must not clear the wait.');
  // Another page has its own wait. Once it can write, a new token starts unconfirmed.
  delete require.cache[require.resolve('../github-mode.js')];
  require('../github-mode.js');
  const other = window.githubVault;
  mode = 'ok';
  const fresh = await other.open({repository:'wait/vault',token:'two'});
  assert.equal(fresh.writeConfirmed,false);
});

test('a reopened draft with invalid properties stays held after a body edit', async t => {
  const text = '---\ntitle: fine\n---\nBody\n';
  const first = await sample(t,[{path:'Held.md',text}]);
  await first.open('Held');
  first.el('frontmatter').value = 'title: [broken';
  first.el('frontmatter').dispatchEvent(new first.w.Event('input'));
  await wait(()=>/Kept on this device/.test(first.el('status').textContent),'held');
  first.w.close();
  const again = await sample(t,[],first.db);
  await wait(()=>again.el('title').textContent==='Held','reopened note');
  again.editor.replaceRange(again.el('editor').value.length,again.el('editor').value.length,'more\n');
  await wait(()=>/Kept on this device/.test(again.el('status').textContent),'still held');
  again.el('save').click();
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(await again.stored('Held.md'),text);
});

test('saving retries a device write that failed earlier', async () => {
  const w = storage();
  const book = new w.Notebook(await w.sampleVault.open());
  await book.refresh();
  const journal = book.journal;
  book.journal = {...journal, stage:() => Promise.reject(new Error('Quota exceeded'))};
  book.session = {...book.session, save:async () => { throw new TypeError('offline'); }};
  await assert.rejects(book.edit('Quick notes.md','kept',book.get('Quick notes.md').version));
  assert.equal(book.persistenceFailed,true);
  book.journal = journal;
  await assert.rejects(book.sync(),/offline/);
  assert.equal(book.persistenceFailed,false);
});

test('an external append to the current line keeps the cursor and undo', async t => {
  const dom = new JSDOM('<textarea></textarea>',{runScripts:'outside-only',pretendToBeVisual:true,url:'https://example.invalid/'});
  t.after(()=>dom.window.close());
  const w = dom.window;
  w.Range.prototype.getClientRects=()=>[];
  w.Range.prototype.getBoundingClientRect=()=>new w.DOMRect();
  w.eval(fs.readFileSync(path.join(root,'vendor/editor.js'),'utf8'));
  const editor = w.SpielEditor.create(w.document.querySelector('textarea'));
  t.after(()=>editor.view.destroy());
  editor.setText('Hello world');
  editor.replaceRange(6,6,'big ');
  editor.replaceText('Hello big world. More.');
  assert.equal(editor.view.state.selection.main.head,10);
  editor.view.contentDOM.dispatchEvent(new w.KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}));
  assert.equal(editor.view.state.doc.toString(),'Hello world. More.');
});

// Writing during a talk: leaving a note briefly and coming back (Codex's review, 2026-12-03).
test('Back returns to the cursor and undo history where you left a note', async t => {
  const app = await sample(t);
  const {el,w} = app;
  await app.open('Quick notes');
  app.editor.replaceRange(4,4,'TYPED ');
  const cursor = app.editor.view.state.selection.main.head;
  await app.open('Calibration sketch');
  assert.equal(el('back').disabled,false);
  el('back').click();
  await wait(()=>el('title').textContent==='Quick notes','back');
  assert.equal(app.editor.view.state.selection.main.head,cursor,'The cursor is where it was.');
  assert.equal(el('forward').disabled,false);
  app.editor.view.contentDOM.dispatchEvent(new w.KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}));
  assert.doesNotMatch(el('editor').value,/TYPED/,'Undo still reaches the earlier typing.');
  el('forward').click();
  await wait(()=>el('title').textContent==='Calibration sketch','forward');
});

test('search shows the matching line and opens the note at the match', async t => {
  const app = await sample(t);
  const {el,w} = app;
  el('search').value = 'Reference measurement'; el('search').dispatchEvent(new w.Event('input'));
  const item = el('list').querySelector('.item');
  assert.equal(item.querySelector('.snippet').textContent,'- [ ] Repeat the reference measurement');
  assert.equal(item.querySelector('mark').textContent,'reference measurement');
  item.click();
  await wait(()=>el('title').textContent==='Morning session','opened');
  const {from,to} = app.editor.view.state.selection.main;
  assert.equal(el('editor').value.slice(from,to),'reference measurement');
});

test('following a link to a missing note offers to create it, and Back returns', async t => {
  const app = await sample(t);
  const {el} = app;
  await app.open('Quick notes');
  app.editor.replaceRange(0,0,'[[Detector calibration]] ');
  el('read').click();
  [...el('preview').querySelectorAll('button.link')].find(b=>b.textContent==='Detector calibration').click();
  await wait(()=>el('createDialog').open,'create dialog');
  assert.equal(el('name').value,'Detector calibration');
  assert.equal(el('parentPath').value,'','New notes go to the vault folder by default, as in Obsidian.');
  el('createSubmit').click();
  await wait(()=>el('title').textContent==='Detector calibration','created');
  el('back').click();
  await wait(()=>el('title').textContent==='Quick notes','back');
});

test('a pasted image is embedded at once and uploads when the vault accepts it', async t => {
  const app = await sample(t);
  const {el,w,session} = app;
  await app.open('Quick notes');
  w.vaultMedia.compress = async file => new w.Blob([await file.arrayBuffer()],{type:'image/png'});
  const saveImage = session.saveImage;
  session.saveImage = async () => { throw new TypeError('offline'); };
  const input = el('media').querySelector('input[type=file]');
  Object.defineProperty(input,'files',{value:[new w.File([Uint8Array.from([137,80,78,71])],'shot.png',{type:'image/png'})],configurable:true});
  input.dispatchEvent(new w.Event('change'));
  await wait(()=>/!\[\[Pasted image \d{14}\.png\]\]/.test(el('editor').value),'embed inserted');
  const name = /Pasted image \d{14}\.png/.exec(el('editor').value)[0];
  await wait(()=>/will upload when the vault is reachable/.test(el('status').textContent),'queued');
  assert.deepEqual(await w.photoQueue.paths(session.id),['Attachments/' + name]);
  session.saveImage = saveImage;
  await app.open('Calibration sketch');
  await wait(async()=>(await session.listImages()).includes('Attachments/' + name),'uploaded');
  assert.deepEqual(await w.photoQueue.paths(session.id),[]);
});
