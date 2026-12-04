const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {fakeGitHub} = require('./github-fake.cjs');
const {JSDOM} = require('jsdom');
const {IDBFactory, IDBKeyRange} = require('fake-indexeddb');
const root = path.resolve(__dirname,'..');

function repository() {
  const github = fakeGitHub('test-group/camera',{id:187});
  const note = 'Conference.md';
  github.set(note,'# Conference\n');
  github.set('.obsidian/app.json','{"attachmentFolderPath":"Media"}');
  const controls = {offline:false};
  async function fetch(url, options) {
    if (controls.offline) throw TypeError('Simulated connection loss');
    assert.equal(options.headers.Authorization, 'Bearer github_pat_synthetic_fixture');
    assert.equal(options.credentials,'omit');
    const answer = github.handle(String(url),options);
    if (!answer) throw Error('Unexpected fixture request ' + url);
    return answer;
  }
  return {controls,fetch,note,read:github.read};
}

async function until(check) {
  for (let i=0;i<400;i++) {
    if (await check()) return;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.fail('Timed out waiting for ' + check);
}

function page(t,html,db,repo,stored = {}) {
  const dom=new JSDOM(fs.readFileSync(path.join(root,html),'utf8'),{url:'https://fixture.invalid/'+html, runScripts:'outside-only', pretendToBeVisual:true});
  const w=dom.window;
  t.after(()=>w.close());
  Object.assign(w,{indexedDB:db, IDBKeyRange, structuredClone, Blob, File, TextEncoder, TextDecoder, fetch:repo.fetch});
  Object.defineProperty(w,'crypto',{value:global.crypto});
  w.URL.createObjectURL=URL.createObjectURL;
  w.URL.revokeObjectURL=URL.revokeObjectURL;
  w.Range.prototype.getClientRects=()=>[];
  w.Range.prototype.getBoundingClientRect=()=>new w.DOMRect();
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  for (const [key,value] of Object.entries(stored)) w.localStorage.setItem(key,value);
  const el=id=>w.document.getElementById(id);
  let media;
  for(const script of w.document.querySelectorAll('script[src]')) {
    const name=script.getAttribute('src');
    w.eval(fs.readFileSync(path.join(root,name),'utf8'));
    if(name==='media.js') {
      const create=w.vaultMedia.desktop;
      w.vaultMedia.desktop=args=>(media=create(args));
    }
  }
  return {dom,w,el,refresh:()=>media.refresh()};
}

test('a phone queues offline, forgets access, reconnects and embeds its photo on the laptop through separate GitHub sessions', async t=>{
  const repo=repository(t), cameraDB=new IDBFactory();
  const desktop=page(t,'index.html',new IDBFactory(),repo);
  const phone=page(t,'capture.html',cameraDB,repo);
  const repositoryName='test-group/camera', token='github_pat_synthetic_fixture';
  function signIn(app,phoneSide,remember=false) {
    app.el('repository').value=repositoryName;
    const password=app.el(phoneSide?'token':'githubToken');
    password.value=token;
    app.el(phoneSide?'remember':'rememberGitHub').checked=remember;
    app.el(phoneSide?'connect':'githubForm').dispatchEvent(new app.w.Event('submit',{cancelable:true}));
    assert.equal(password.value,'');
  }
  signIn(desktop,false);
  await until(()=>desktop.el('title').textContent==='Conference');
  await desktop.refresh();
  signIn(phone,true,true);
  await until(()=>!phone.el('camera').hidden);
  const destination=phone.w.localStorage.getItem('spielvault.camera.destination');
  assert.ok(destination.startsWith('github:'));
  repo.controls.offline=true;

  // In jsdom camera hardware and canvas are unavailable. Supply an already
  // encoded synthetic PNG; form, picker event, queue, storage, and editor are real.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ad8AAAAASUVORK5CYII=','base64');
  phone.w.vaultMedia.compress=async f=>new Blob([await f.arrayBuffer()],{type:'image/png'});
  const file=new File([png],'synthetic.png',{type:'image/png'});
  const input=phone.el('nativeCamera');
  Object.defineProperty(input,'files',{value:[file]});
  input.dispatchEvent(new phone.w.Event('change'));
  await until(()=>phone.el('cameraStatus').textContent.includes('on this device.'));
  assert.equal(await phone.w.photoQueue.count(destination),1);
  phone.dom.window.close();

  const reopened=page(t,'capture.html',cameraDB,repo,{'spielvault.camera.destination':destination});
  await until(()=>!reopened.el('camera').hidden);
  reopened.el('forget').click();
  await until(()=>reopened.el('cameraStatus').textContent.includes('Access forgotten.'));
  assert.equal(await reopened.w.photoQueue.count(destination),1);
  await assert.rejects(reopened.w.githubLogin.restore(destination));
  assert.equal(reopened.el('remember').checked,false);
  repo.controls.offline=false;
  signIn(reopened,true);
  await until(()=>reopened.el('cameraStatus').textContent.includes('up to date'));
  assert.equal(await reopened.w.photoQueue.count(destination),0);

  const preferences=Object.fromEntries(['spielvault.camera.destination']
    .map(key=>[key,reopened.w.localStorage.getItem(key)]));
  assert.ok(!JSON.stringify(preferences).includes(token));
  reopened.dom.window.close();
  repo.controls.offline=true;
  const offlineCamera=page(t,'capture.html',cameraDB,repo,preferences);
  await until(()=>offlineCamera.el('change').textContent==='Reconnect for uploads');
  Object.defineProperty(offlineCamera.el('nativeCamera'),'files',{value:[file]});
  offlineCamera.el('nativeCamera').dispatchEvent(new offlineCamera.w.Event('change'));
  await until(()=>offlineCamera.el('cameraStatus').textContent.includes('1 photo on this device.'));
  assert.equal(await offlineCamera.w.photoQueue.count(destination),1);
  offlineCamera.dom.window.close();
  repo.controls.offline=false;

  await desktop.refresh();
  const thumb=desktop.w.document.querySelector('.photoTray button');
  assert.ok(thumb,'new upload must reach the active desktop note');
  const photoPath=thumb.title.slice('Insert '.length);
  assert.match(photoPath,/^Media\/Pasted image \d{14}\.png$/);
  assert.deepEqual(repo.read(photoPath),png);
  assert.equal(repo.read(repo.note).toString(),'# Conference\n');
  thumb.click(); desktop.el('save').click();
  await until(()=>repo.read(repo.note).toString().includes('![[' + path.basename(photoPath) + ']]'));
});

test('with attachments next to the note, the phone files photos with the most recently saved note unless another is chosen', async t=>{
  const github=fakeGitHub('test-group/relative',{id:188});
  github.set('.obsidian/app.json','{"attachmentFolderPath":"./attachments"}');
  github.set('Old/One.md','# One\n');
  github.set('Talks/Two.md','# Two\n','Save Talks/Two.md\n\nTalks/Two.md\n\nSaved-with: SpielVault');
  const repo={fetch:async(url,options)=>github.handle(String(url),options)||assert.fail('Unexpected request '+url)};
  const phone=page(t,'capture.html',new IDBFactory(),repo);
  phone.el('repository').value='test-group/relative';
  phone.el('token').value='github_pat_synthetic_fixture';
  phone.el('connect').dispatchEvent(new phone.w.Event('submit',{cancelable:true}));
  await until(()=>!phone.el('noteChoice').hidden);
  const select=phone.el('note');
  assert.deepEqual([...select.options].map(o=>o.value),['Talks/Two.md','Old/One.md','']);
  assert.equal(select.value,'Talks/Two.md');
  phone.w.vaultMedia.compress=async f=>new Blob([await f.arrayBuffer()],{type:'image/png'});
  const input=phone.el('nativeCamera');
  let files=[new File([Buffer.from('first')],'a.png',{type:'image/png'})];
  Object.defineProperty(input,'files',{get:()=>files});
  input.dispatchEvent(new phone.w.Event('change'));
  await until(()=>[...github.files().keys()].some(p=>p.startsWith('Talks/attachments/')));
  select.value='Old/One.md'; select.dispatchEvent(new phone.w.Event('change'));
  files=[new File([Buffer.from('second')],'b.png',{type:'image/png'})];
  input.dispatchEvent(new phone.w.Event('change'));
  await until(()=>[...github.files().keys()].some(p=>p.startsWith('Old/attachments/')));
});
