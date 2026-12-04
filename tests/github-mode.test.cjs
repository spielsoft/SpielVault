const test = require('node:test');
const assert = require('node:assert/strict');
require('./storage-fixture.cjs');
require('../github-mode.js');
const {fakeGitHub} = require('./github-fake.cjs');
const vault = window.githubVault;

function mockRepository() {
  const github = fakeGitHub('sandbox/example',{id:123});
  let offline = false, race = false;
  const requests = [];
  global.fetch = async (url,options) => {
    if (offline) throw new TypeError('offline');
    assert.equal(options.headers.Authorization,'Bearer synthetic-token');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    requests.push(url.slice(github.base.length));
    // Count each note text downloaded, whether one by one or in a batch.
    for (const _ of (options.body || '').matchAll(/object\(oid:/g)) requests.push('/git/blobs (batched)');
    // Another device commits just before this save moves the branch.
    if (race && /updateRefs/.test(options.body || '')) { race = false; github.set('Elsewhere.md','other device'); }
    const answer = github.handle(url,options);
    if (!answer) throw Error('Unexpected API route ' + url);
    return answer;
  };
  const options = {repository:'sandbox/example',token:'synthetic-token',remember:true};
  return {set:github.set,files:{get:path => github.files().get(path)?.sha,has:path => github.files().has(path)},
    github,options,requests,setPrivate:github.setPrivate,setOffline:v=>{offline=v;},
    raceBranch:()=>{race=true;},remove:github.remove};
}

test('private repository sessions cache notes, persist offline identity and return both versions on conflict', async () => {
  const mock = mockRepository();
  const path = 'Notes/Café.md';
  const raw = '\uFEFF---\r\ntags: []\r\n---\r\nΔt = 2\r\n';
  mock.set(path,raw);
  mock.set('.spielvault-test','Synthetic repository fixture');
  mock.set('Other.md','other');
  const session = await vault.open(mock.options);
  assert.equal(session.kind,'github');
  assert.equal(session.name,'sandbox/example');
  const first = await session.list();
  const note = first.notes.find(n=>n.path === path);
  assert.equal(note.text,raw);
  assert.deepEqual(first.folders,['Notes']);
  const count = () => mock.requests.filter(s=>s.startsWith('/git/blobs')).length;
  assert.equal(count(),2);
  const second = await session.list(first); // The notebook passes its last listing.
  assert.equal(count(),2);
  mock.set('Other.md','another');
  await session.list(second);
  assert.equal(count(),3);
  mock.raceBranch();
  const saved = await session.save({...note,text:'Updated Ω'});
  assert.notEqual(saved.version,note.version);
  await assert.rejects(session.save({...note,text:'stale'}),e=>e.status===409 && e.current.text==='Updated Ω');
  await assert.rejects(session.save({...note,version:null}),e=>e.status===409 && e.current.version===saved.version);
  mock.remove(path);
  await assert.rejects(session.save(saved),e=>e.status===409 && e.current===null);

  mock.setOffline(true);
  const restored = await vault.restore(session.id);
  assert.equal(restored.id,session.id);
  await assert.rejects(restored.list(),/offline/);
  mock.setOffline(false);
  mock.setPrivate(false);
  await assert.rejects(session.save({...note,version:null}),/private/);
  await assert.rejects(vault.open(mock.options),/private/);
});

test('Obsidian image setting, binary image integrity, offline reads and immutable attachments', async () => {
  const mock = mockRepository();
  mock.set('.spielvault-test','Synthetic repository fixture');
  mock.set('.obsidian/app.json','{"attachmentFolderPath":"./Media"}');
  const session = await vault.open(mock.options);
  await session.list();
  assert.equal(await session.attachmentSetting(),'./Media');
  const bytes = Uint8Array.from([0,255,80,10,0,128]);
  const path = 'Space Ω/Media/Slide 1.png';
  const saved = await session.saveImage(path,new Blob([bytes]));
  assert.deepEqual(await session.listImages(),[path]);
  assert.deepEqual(new Uint8Array(await (await session.readImage(path)).arrayBuffer()),bytes);
  await assert.rejects(session.saveImage(path,new Blob(['replace me'])),{status:409});
  assert.equal(mock.files.get(path),saved.version);
  mock.setOffline(true);
  const restored = await vault.restore(session.id);
  assert.equal(await restored.attachmentSetting(),'./Media');
  assert.deepEqual(new Uint8Array(await (await restored.readImage(path)).arrayBuffer()),bytes);
});

test('folder creation and rejection of invalid paths and repository names',async () => {
  const mock = mockRepository();
  const session = await vault.open(mock.options);
  await session.createFolder({path:'New folder'});
  assert.ok(mock.files.has('New folder/.gitkeep'));
  await assert.rejects(session.createFolder({path:'New folder'}),{status:409});
  await assert.rejects(session.save({path:'../note.md',version:null,text:'x'}),/Markdown/);
  await assert.rejects(vault.open({repository:'owner/repo?spoof',token:'fake'}),/owner\/repository/);
});

test('saves in a row become one commit until a commit from elsewhere ends the run', async () => {
  const mock = mockRepository();
  mock.set('Talk.md','start','Imported by Obsidian Git');
  const session = await vault.open(mock.options);
  let note = (await session.list()).notes[0];
  for (const text of ['one','one two','one two three']) note = {...note,...await session.save({...note,text})};
  await session.saveImage('Attachments/Slide.png',new Blob([Uint8Array.from([137,80,78,71,0,255])]));
  assert.deepEqual(mock.github.log(),['Save 2 files\n\nTalk.md\nAttachments/Slide.png\n\nSaved-with: SpielVault','Imported by Obsidian Git']);
  assert.equal(mock.files.get('Talk.md'),note.version,'The version SpielVault computes is the blob GitHub stores.');
  mock.set('Other.md','edited in Obsidian','vault backup');
  note = {...note,...await session.save({...note,text:'after the break'})};
  assert.deepEqual(mock.github.log().map(m => m.split('\n')[0]),['Save Talk.md','vault backup','Save 2 files','Imported by Obsidian Git']);
  mock.raceBranch();
  await session.save({...note,text:'raced'});
  assert.deepEqual(mock.github.log().map(m => m.split('\n')[0]).slice(0,2),['Save Talk.md','Edit Elsewhere.md'],
    'A commit that lands mid-save is kept, and the save goes on top of it.');
});
