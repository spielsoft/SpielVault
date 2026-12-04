const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {IDBFactory,IDBKeyRange} = require('fake-indexeddb');
const {fakeGitHub} = require('./github-fake.cjs');
const root = path.resolve(__dirname,'..');

async function wait(check) {
  for (let i=0; i<400; i++) {
    if (await check()) return;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.fail('Timed out waiting for app state: ' + check.toString());
}

async function launch(t, indexedDB, fetch) {
  const dom = new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'), {
    url:'https://synthetic.invalid/', runScripts:'outside-only', pretendToBeVisual:true
  });
  const w=dom.window;
  t.after(()=>w.close());
  Object.assign(w,{indexedDB,IDBKeyRange,TextEncoder,TextDecoder,structuredClone,fetch,URL});
  Object.defineProperty(w,"crypto",{value:globalThis.crypto}); // jsdom lacks crypto.subtle.
  w.Range.prototype.getClientRects=()=>[];
  w.Range.prototype.getBoundingClientRect=()=>new w.DOMRect();
  // jsdom exposes dialog elements without implementing their native modal methods.
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  const el=id=>w.document.getElementById(id);
  let component;
  for (const script of w.document.querySelectorAll('script[src]')) {
    w.eval(fs.readFileSync(path.join(root,script.getAttribute('src')),'utf8'));
    if(script.getAttribute('src')==='vendor/editor.js') {
      const create=w.SpielEditor.create;
      w.SpielEditor.create=(...args)=>(component=create(...args));
    }
  }
  return {w,el,dom,get editor(){return component;}};
}

test('assembled editor creates a note, recovers immediate draft, completes links and resolves a concurrent edit', async t=>{
  const db=new IDBFactory(), app=await launch(t,db), {el}=app;
  el('sample').click();
  await wait(()=>!el('vaultDialog').open);
  el('tree').querySelector('[aria-label="Add under Workshop"]').click(); el('folderChild').click();
  el('name').value='Afternoon'; el('createSubmit').click();
  await wait(()=>!el('createDialog').open);
  el('newNote').click();
  assert.equal(el('parentPath').value,'Workshop/Afternoon');
  assert.equal(el('name').value,'Untitled');
  el('name').value='Talk'; el('createSubmit').click();
  await wait(()=>el('title').textContent==='Talk');
  await wait(()=>el('status').textContent==='Saved in sample vault');
  assert.equal(el('editor').value,'');
  assert.match(el('frontmatter').value,/^date: \d{4}-\d{2}-\d{2}$/);
  app.editor.replaceRange(el('editor').value.length,el('editor').value.length,'See [[Calib');
  assert.ok(el('suggestions').querySelector('button'));
  app.editor.view.contentDOM.dispatchEvent(new app.w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  assert.match(el('editor').value,/\[\[Calibration sketch\]\]/);
  await wait(()=>el('status').textContent==='Draft saved on this device');
  const session=await app.w.sampleVault.open(), notePath='Workshop/Afternoon/Talk.md';
  const old=(await session.list()).notes.find(n=>n.path===notePath);
  await session.save({...old,text:'Changed on disk'});
  app.dom.window.close();
  const next=await launch(t,db), get=next.el;
  await wait(()=>!get('conflict').hidden);
  assert.match(get('otherVersion').textContent,/Changed on disk/);
  assert.match(get('editor').value,/\[\[Calibration sketch\]\]/);
  get('saveCopy').click(); get('createSubmit').click();
  await wait(()=>get('title').textContent==='Talk (draft)');
  await wait(()=>get('status').textContent==='Saved in sample vault');
  get('read').click();
  const link=get('preview').querySelector('button.link'); assert.ok(link); link.click();
  await wait(()=>get('title').textContent==='Calibration sketch');
  get('search').value='Changed on disk'; get('search').dispatchEvent(new next.w.Event('input'));
  assert.equal(get('list').querySelectorAll('.item').length,1);
});

test('desktop credential form connects, saves, reopens offline without a remembered token and resumes syncing',async t=>{
  const db=new IDBFactory(), token='github_pat_SYNTHETIC_ONLY';
  const github=fakeGitHub('unit/vault',{id:330});
  github.set('Meeting.md','From repository');
  const text=()=>github.read('Meeting.md').toString();
  let requests=0;
  const fetch=async(url,options)=>{
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.headers.Authorization,'Bearer '+token);
    requests++;
    const answer=github.handle(url,options);
    if (!answer) throw Error('Unexpected request: '+url);
    return answer;
  };
  async function signIn(app){
    app.el('repository').value='unit/vault';
    app.el('repository').dispatchEvent(new app.w.Event('input'));
    assert.equal(new URL(app.el('createToken').href).origin,'https://github.com');
    app.el('githubToken').value=token;
    assert.equal(app.el('rememberGitHub').checked,false);
    app.el('githubForm').querySelector('button').click();
    assert.equal(app.el('githubToken').value,'');
    await wait(()=>!app.el('vaultDialog').open);
  }
  const first=await launch(t,db,fetch);
  await signIn(first);
  assert.equal(first.el('editor').value,'From repository');
  first.editor.replaceRange(0,first.el('editor').value.length,'Edited in the app');
  first.el('save').click();
  await wait(()=>text()==='Edited in the app' && first.el('status').textContent==='Saved to GitHub');
  first.dom.window.close();
  const reads=requests;
  const next=await launch(t,db,fetch);
  await wait(()=>!next.el('vaultDialog').open);
  assert.equal(next.el('editor').value,text());
  assert.equal(requests,reads);
  next.editor.replaceRange(0,text().length,'Offline follow-up');
  await wait(()=>next.el('save').disabled===false);
  next.el('vaultButton').click();
  await wait(()=>next.el('vaultDialog').open);
  assert.equal(next.el('repository').value,'unit/vault');
  await signIn(next);
  await wait(()=>text()==='Offline follow-up');
  assert.equal(github.log().length,2,'Both sessions\' saves become one commit.');
});
