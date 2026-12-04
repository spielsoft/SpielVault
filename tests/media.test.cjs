const {test} = require('node:test');
const assert = require('node:assert/strict');
require('fake-indexeddb/auto');
global.window = global;
require('../vault-common.js');
require('../media.js');
require('../photo-queue.js');

test('resolves the Obsidian attachment folder in both capture contexts', () => {
  const resolve = vaultMedia.attachmentFolder;
  assert.equal(resolve(undefined, 'Meetings/Talk.md'), '');
  assert.equal(resolve('/', 'Talk.md'), '');
  assert.equal(resolve('./', 'Meetings/Talk.md'), 'Meetings');
  assert.equal(resolve('./media', 'Meetings/Talk.md'), 'Meetings/media');
  assert.equal(resolve('./media', 'Talk.md'), 'media');
  assert.equal(resolve('./media'), 'Attachments');
  assert.equal(resolve('Research/Assets', 'Meetings/Talk.md'), 'Research/Assets');
  assert.throws(() => resolve('../outside', 'Talk.md'));
  assert.throws(() => resolve('assets/.git'));
});

test('uses an unambiguous Obsidian embed for duplicate filenames', () => {
  assert.equal(vaultMedia.embed('A/Photo.jpg',['A/Photo.jpg']), '![[Photo.jpg]]');
  assert.equal(vaultMedia.embed('A/Photo.jpg',['A/Photo.jpg','B/photo.jpg']), '![[A/Photo.jpg]]');
});

test('resizes a large image once and uses JPEG for a camera photo', async () => {
  let width,height;
  global.Image = class {
    naturalWidth = 4000; naturalHeight = 3000;
    decode() { return Promise.resolve(); }
  };
  global.document = {createElement(tag) {
    assert.equal(tag,'canvas');
    return {getContext:()=>({fillRect(){}, drawImage(img,x,y,w,h){width=w; height=h;}}),
      toBlob(done,type){done(new Blob(['synthetic'],{type}));}};
  }};
  const photo = await vaultMedia.compress(new File(['photo'],'photo.jpg',{type:'image/jpeg'}));
  assert.deepEqual([width,height,photo.type],[1600,1200,'image/jpeg']);
  await assert.rejects(vaultMedia.compress(new File(['<script/>'],'no.svg',{type:'image/svg+xml'})));
});

test('persists offline captures and retries a lost response without duplicating an upload', async () => {
  const id='test:camera', other='test:other', images = new Map();
  const vault = {
    id, attachmentSetting: async () => './',
    async saveImage(path,data) {
      assert.ok(path.startsWith('Attachments/Pasted image '));
      if (images.has(path)) throw Object.assign(new Error('already exists'),{status:409});
      images.set(path,data);
      throw new Error('connection lost after writing');
    },
    readImage:async path => images.get(path)
  };
  const compress = vaultMedia.compress;
  vaultMedia.compress = async input => new Blob([await input.arrayBuffer()],{type:'image/jpeg'});
  try {
    await photoQueue.add(id,new File(['capture-one'],'one.jpg',{type:'image/jpeg'}));
    await photoQueue.add(other,new File(['capture-two'],'two.jpg',{type:'image/jpeg'}));
    assert.equal(await photoQueue.count(id),1);
    assert.equal((await photoQueue.drain(vault)).pending,1);
    assert.equal(images.size,1);
    // Recreate all queue state as after closing the page. Only IndexedDB survives.
    delete require.cache[require.resolve('../photo-queue.js')]; require('../photo-queue.js');
    assert.equal(await photoQueue.count(id),1);
    assert.deepEqual(await photoQueue.drain(vault),{pending:0,error:undefined});
    assert.equal(images.size,1);
    assert.equal(await photoQueue.count(other),1);
  } finally { vaultMedia.compress=compress; }
});

test('timestamp collision preserves the other image and retries at the next second', async () => {
  const time = new Date(2026,11,2,12,0,0).getTime();
  const name = vaultMedia.imageName(time,'jpg');
  const images = new Map([[name,new Blob(['old'])]]);
  const vault = {saveImage:async (path,blob)=>{
    if(images.has(path)) throw Object.assign(new Error('used'),{status:409});
    images.set(path,blob);
  }, readImage:async path=>images.get(path)};
  const offsets=[];
  const saved = await vaultMedia.upload(vault,new Blob(['new'],{type:'image/jpeg'}),'',time,0,async n=>offsets.push(n));
  assert.deepEqual(offsets,[0,1]);
  assert.equal(saved,'Pasted image 20261202120001.jpg');
  assert.equal(await images.get(name).text(),'old');
  assert.equal(await images.get(saved).text(),'new');
});

test('desktop tray offers new photos at the cursor and clears them on note switch', async () => {
  const {JSDOM} = require('jsdom');
  const dom = new JSDOM('<main></main><section></section>');
  const prior = global.document;
  global.document = dom.window.document;
  let path='A.md', paths=['old.jpg'], inserted;
  const vault={listImages:async()=>[...paths],readImage:async()=>new Blob(['photo'],{type:'image/jpeg'})};
  const tray=vaultMedia.desktop({mount:document.querySelector('section'), editorElement:document.querySelector('main'),
    current:()=>({path,vault}), insert:t=>{inserted=t}});
  try {
    await new Promise(resolve=>setImmediate(resolve));
    paths.push('Images/fresh.jpg');
    await tray.refresh();
    const thumbs=document.querySelectorAll('.photoTray button');
    assert.equal(thumbs.length,1); thumbs[0].click();
    assert.equal(inserted,'![[fresh.jpg]]'); assert.equal(document.querySelectorAll('.photoTray button').length,0);
    path='B.md'; tray.noteOpened();
    await new Promise(resolve=>setImmediate(resolve));
    paths.push('Images/newer.jpg');
    await tray.refresh();
    assert.equal(document.querySelectorAll('.photoTray button').length,1);
  } finally { tray.dispose(); global.document=prior; dom.window.close(); }
});

test('phone capture queues selected photos for the explicitly selected vault', async () => {
  const {JSDOM}=require('jsdom');
  const {readFileSync}=require('node:fs');
  const html=readFileSync(require.resolve('../capture.html'),'utf8');
  const dom=new JSDOM(html,{url:'https://example.invalid/capture.html',runScripts:'outside-only'});
  const w=dom.window;
  const vault={id:'sample:v1',name:'Sample vault'};
  const entries=[];
  w.sampleVault={open:async()=>vault};
  w.githubLogin={tokenUrl:()=>'https://github.com/settings/personal-access-tokens/new'};
  w.photoQueue={drain:async()=>({pending:0}),count:async()=>entries.length,add:async (id,file)=>entries.push([id,file])};
  try {
    w.eval(readFileSync(require.resolve('../capture.js'),'utf8'));
    w.document.querySelector('#demo').click();
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(w.document.querySelector('#camera').hidden,false);
    const input=w.document.querySelector('#nativeCamera');
    const photo=new w.File(['synthetic'],'camera.jpg',{type:'image/jpeg'});
    Object.defineProperty(input,'files',{value:[photo]});
    input.dispatchEvent(new w.Event('change'));
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(entries,[[vault.id,photo]]);
    assert.equal(w.localStorage.getItem('spielvault.camera.destination'),vault.id);
  } finally {dom.window.close();}
});
