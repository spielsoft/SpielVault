// Editor fixes from the 2026-12-02 review, exercised through the assembled page.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
async function launch(t, fetch) {
  const dom = new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'), {
    url:'https://synthetic.invalid/', runScripts:'outside-only', pretendToBeVisual:true
  });
  const w = dom.window;
  t.after(()=>w.close());
  Object.assign(w,{indexedDB:new IDBFactory(),IDBKeyRange,TextEncoder,TextDecoder,structuredClone,fetch,URL});
  Object.defineProperty(w,"crypto",{value:globalThis.crypto}); // jsdom lacks crypto.subtle.
  w.Range.prototype.getClientRects=()=>[];
  w.Range.prototype.getBoundingClientRect=()=>new w.DOMRect();
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  let component;
  for (const script of w.document.querySelectorAll('script[src]')) {
    w.eval(fs.readFileSync(path.join(root,script.getAttribute('src')),'utf8'));
    if (script.getAttribute('src')==='vendor/editor.js') {
      const create=w.SpielEditor.create;
      w.SpielEditor.create=(...args)=>(component=create(...args));
    }
  }
  return {w,el:id=>w.document.getElementById(id),get editor(){return component;}};
}
async function sample(t, notes = []) {
  const app = await launch(t);
  const session = await app.w.sampleVault.open();
  for (const note of notes) await session.save({...note,version:null});
  app.el('sample').click();
  await wait(()=>!app.el('vaultDialog').open,'sample vault');
  const open = async title => {
    [...app.el('list').querySelectorAll('.item')].find(item=>item.querySelector('strong').textContent===title).click();
    await wait(()=>app.el('title').textContent===title,'note '+title);
  };
  return {...app,session,open};
}
const dated = () => {
  const now = new Date();
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
};

test('wikilinks to a heading, a block and a heading in the same note open and reach their target', async t => {
  const target = '# Intro\n\nText\n\n## Results\n\nA finding ^b1\n';
  const app = await sample(t,[
    {path:'Target.md',text:target},
    {path:'Source.md',text:'[[Target#Results]] [[Target#^b1]] [[#Local]]\n\nfiller\n\n## Local\n'}]);
  const {el} = app;
  const click = async index => {
    el('read').click();
    el('preview').querySelectorAll('button.link')[index].click();
  };
  await app.open('Source');
  await click(0);
  await wait(()=>el('title').textContent==='Target','heading link');
  await wait(()=>el('editor').selectionStart===target.indexOf('## Results'),'heading position');
  await app.open('Source');
  await click(1);
  await wait(()=>el('title').textContent==='Target' && el('editor').selectionStart===target.indexOf('A finding'),'block link');
  await app.open('Source');
  await click(2);
  const source = el('editor').value;
  await wait(()=>el('editor').selectionStart===source.indexOf('## Local'),'same-note heading');
});

test('notes changed or added outside the editor appear on refocus without disturbing a clean note', async t => {
  const app = await sample(t,[{path:'Watched.md',text:'first version\n'}]);
  const {el,w,session} = app;
  await app.open('Watched');
  const current = (await session.list()).notes.find(n=>n.path==='Watched.md');
  await session.save({path:'Watched.md',text:'second version\n',version:current.version});
  await session.save({path:'Arrived.md',text:'from another device\n',version:null});
  w.dispatchEvent(new w.Event('focus'));
  await wait(()=>el('editor').value==='second version\n','reloaded text');
  assert.equal(el('title').textContent,'Watched');
  assert.ok([...el('list').querySelectorAll('strong')].some(s=>s.textContent==='Arrived'));
  assert.equal(el('conflict').hidden,true);
  // Local edits are never replaced by a refresh.
  app.editor.replaceRange(0,0,'mine ');
  const latest = (await session.list()).notes.find(n=>n.path==='Watched.md');
  await session.save({path:'Watched.md',text:'third version\n',version:latest.version});
  w.dispatchEvent(new w.Event('focus'));
  await new Promise(resolve=>setTimeout(resolve,50));
  assert.match(el('editor').value,/^mine second version/);
});

test('new notes get a free Untitled name, a date property and portable names only', async t => {
  const app = await sample(t);
  const {el} = app;
  el('newNote').click();
  assert.equal(el('name').value,'Untitled');
  el('createSubmit').click();
  await wait(()=>el('title').textContent==='Untitled');
  assert.equal(el('frontmatter').value,'date: '+dated());
  assert.equal(el('propertiesSummary').textContent,'Properties · '+dated());
  el('newNote').click();
  assert.equal(el('name').value,'Untitled 1');
  el('name').value='Talk: Smith'; el('name').dispatchEvent(new app.w.Event('input'));
  el('createSubmit').click();
  assert.match(el('createError').textContent,/: is not allowed/);
  assert.equal(el('createDialog').open,true);
  el('name').value='UNTITLED'; // same name, so already taken
  el('createSubmit').click();
  await wait(()=>/already used/.test(el('createError').textContent),'collision');
});

test('editing properties changes only the frontmatter and keeps untouched bytes', async t => {
  const text = '---\r\ncreated: 2026-01-01\r\n# kept comment\r\n---\r\nBody line\r\n';
  const app = await sample(t,[{path:'Props.md',text}]);
  const {el,w} = app;
  await app.open('Props');
  assert.equal(el('frontmatter').value,'created: 2026-01-01\n# kept comment');
  app.editor.replaceRange(el('editor').value.length,el('editor').value.length,'More\n');
  await wait(()=>app.w.document.getElementById('save').disabled===false);
  el('save').click();
  await wait(async()=>(await app.session.list()).notes.find(n=>n.path==='Props.md').text===text+'More\r\n','byte-exact save');
  el('frontmatter').value='created: 2025-06-30\n# kept comment';
  el('frontmatter').dispatchEvent(new w.Event('input'));
  el('save').click();
  await wait(async()=>(await app.session.list()).notes.find(n=>n.path==='Props.md').text===
    '---\r\ncreated: 2025-06-30\r\n# kept comment\r\n---\r\nBody line\r\nMore\r\n','edited properties');
});

test('GitHub mode does not commit on a short pause; it commits on an explicit save', async t => {
  const github = fakeGitHub('unit/vault',{id:330});
  github.set('Meeting.md','From repository');
  const commits = () => github.log().length - 1;
  const fetch = async (url,options) => github.handle(url,options) ?? Promise.reject(Error('Unexpected request: ' + url));
  const app = await launch(t,fetch), {el} = app;
  el('repository').value='unit/vault'; el('githubToken').value='github_pat_SYNTHETIC_ONLY';
  el('githubForm').querySelector('button').click();
  await wait(()=>!el('vaultDialog').open);
  assert.match(el('destination').textContent,/saving not yet confirmed/);
  app.editor.replaceRange(0,0,'Typed. ');
  await new Promise(resolve=>setTimeout(resolve,1600));
  assert.equal(commits(),0,'A 1.6 s pause must not create a commit in GitHub mode.');
  assert.equal(el('status').textContent,'Draft saved on this device');
  el('save').click();
  await wait(()=>commits()===1 && el('status').textContent==='Saved to GitHub');
  assert.doesNotMatch(el('destination').textContent,/not yet confirmed/);
});

test('a Markdown image path with encoded spaces loads the literal vault file', async t => {
  const requested = [];
  const dom = new JSDOM('<textarea></textarea><article></article>',{runScripts:'outside-only',pretendToBeVisual:true,url:'https://example.invalid/'});
  t.after(()=>dom.window.close());
  const w = dom.window;
  w.Range.prototype.getClientRects=()=>[];
  w.Range.prototype.getBoundingClientRect=()=>new w.DOMRect();
  w.eval(fs.readFileSync(path.join(root,'vendor/editor.js'),'utf8'));
  const editor = w.SpielEditor.create(w.document.querySelector('textarea'),{loadImage:async name=>{requested.push(name);return null;}});
  t.after(()=>editor.view.destroy());
  editor.renderRead(w.document.querySelector('article'),
    '![](Pasted%20image%201.png) ![](<Pasted image 2.png>) ![](100%25.png) ![[Literal%20name.png]]');
  await wait(()=>requested.length===4);
  assert.deepEqual(requested.sort(),['100%.png','Literal%20name.png','Pasted image 1.png','Pasted image 2.png']);
});

test('a new note can start from a template in the Obsidian templates folder', async t => {
  const app = await sample(t,[{path:'Templates/Seminar.md',text:'---\ndate: {{date}}\nformat: {{date:YYYY_MM_DD}}\n---\n# {{title}} at {{time}}\n'}]);
  const {el} = app;
  await wait(() => { el('newNote').click(); const ready = !el('templateLabel').hidden; if (!ready) el('createDialog').close(); return ready; },'template choices');
  assert.deepEqual([...el('template').options].map(o => o.textContent),['None','Meeting','Seminar']);
  el('template').value = 'Templates/Seminar.md';
  el('createSubmit').click();
  await wait(()=>el('title').textContent==='Untitled');
  assert.equal(el('frontmatter').value,'date: ' + dated() + '\nformat: ' + dated().replaceAll('-','_'));
  assert.match(el('editor').value,/^# Untitled at \d{2}:\d{2}\n$/);
  assert.equal(el('editor').selectionStart,el('editor').value.length,'Writing continues after the template.');
  el('newNote').click();
  assert.equal(el('template').value,'','Each new note starts without a template, as in Obsidian.');
});
