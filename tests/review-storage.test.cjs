// Storage fixes from the 2026-12-02 review: GitHub limits, write permission,
// branch renames, offline images, unreadable notes and stable local identity.
const test = require('node:test');
const assert = require('node:assert/strict');
require('./storage-fixture.cjs');
require('../github-mode.js');
require('../file-mode.js');
const {fakeGitHub} = require('./github-fake.cjs');
const vault = window.githubVault;
const ok = data => ({ok:true,status:200,json:async () => data});
const headers = values => ({get:name => values[name] ?? null});

function github(repo, {branch = () => 'main'} = {}) {
  const base = 'https://api.github.com/repos/' + repo;
  const blobs = {'sha-a':Buffer.from('# Good note\n'),'sha-b':Buffer.from([0x23,0x20,0xff,0xfe]),'sha-img':Buffer.from('PNGDATA')};
  const state = {requests:0};
  global.fetch = async (url,options) => {
    state.requests++;
    if (state.offline) throw new TypeError('offline');
    const route = url.slice(base.length);
    if (!route) return ok({id:42,private:true,default_branch:branch()});
    if (route === '/branches/' + branch()) return ok({commit:{commit:{tree:{sha:'tree-1'}}}});
    if (route.startsWith('/git/trees/')) return ok({truncated:false,tree:[
      {path:'Good.md',type:'blob',mode:'100644',sha:'sha-a'},
      {path:'Latin1.md',type:'blob',mode:'100644',sha:'sha-b'},
      {path:'Pasted image 1.png',type:'blob',mode:'100644',sha:'sha-img'}]});
    if (route.startsWith('/git/blobs/')) {
      const bytes = blobs[route.split('/').pop()];
      return ok({encoding:'base64',content:bytes.toString('base64'),size:bytes.length});
    }
    throw Error('Unexpected route ' + route);
  };
  return state;
}

// A fake repository whose writes (anything but reads) are answered by refuse() while it returns a response.
function writable(repo, refuse) {
  const github = fakeGitHub(repo,{id:42});
  github.set('Seed.md','seed');
  const state = {requests:0};
  global.fetch = async (url,options = {}) => {
    state.requests++;
    const write = (options.method || 'GET') !== 'GET' && !/^\{"query":"query/.test(options.body || '');
    return (write && await refuse()) || github.handle(url,options) || Promise.reject(Error('Unexpected ' + url));
  };
  return state;
}

test('a secondary rate limit pauses every request until GitHub says to retry', async () => {
  const state = writable('limit/vault',async () => ({ok:false,status:403,headers:headers({'retry-after':'120'}),
    json:async () => ({message:'You have exceeded a secondary rate limit.'})}));
  const session = await vault.open({repository:'limit/vault',token:'synthetic'});
  const error = await session.save({path:'New.md',text:'x',version:null}).catch(e => e);
  assert.equal(error.status,429);
  assert.match(error.message,/limiting requests/);
  assert.ok(error.retryAt > Date.now() + 100000 && error.retryAt <= Date.now() + 121000);
  const before = state.requests;
  await assert.rejects(session.list(),{status:429});
  assert.equal(state.requests,before,'A limited repository must not be contacted again before the retry time.');
});

test('a token without write access is reported as such, and the first save confirms writing', async () => {
  let allow = false;
  writable('perm/vault',async () => !allow &&
    {ok:false,status:403,headers:headers({}),json:async () => ({message:'Resource not accessible by personal access token'})});
  const session = await vault.open({repository:'perm/vault',token:'synthetic',remember:true});
  assert.equal(session.writeConfirmed,false);
  const error = await session.save({path:'New.md',text:'x',version:null}).catch(e => e);
  assert.equal(error.code,'GITHUB_WRITE_DENIED');
  assert.match(error.message,/refused this save.*Resource not accessible/);
  allow = true;
  await session.save({path:'New.md',text:'x',version:null});
  assert.equal(session.writeConfirmed,true);
  assert.equal((await vault.restore(session.id)).writeConfirmed,true);
});

test('a connection follows a renamed default branch and keeps its identity', async () => {
  let name = 'master';
  github('rename/vault',{branch:() => name});
  const first = await vault.open({repository:'rename/vault',token:'synthetic',remember:true});
  assert.equal(first.id,'github:rename/vault#42');
  name = 'main';
  const restored = await vault.restore(first.id);
  assert.deepEqual((await restored.list()).notes.map(n => n.path),['Good.md']);
  const second = await vault.open({repository:'rename/vault',token:'synthetic'});
  assert.equal(second.id,first.id);
  assert.equal(second.branch,'main');
});

test('a note that is not UTF-8 is listed as unreadable without blocking the vault', async () => {
  github('bytes/vault');
  const session = await vault.open({repository:'bytes/vault',token:'synthetic'});
  const listing = await session.list();
  assert.deepEqual(listing.notes.map(n => n.path),['Good.md']);
  assert.deepEqual(listing.unreadable,['Latin1.md']);
});

test('without a token, images already downloaded remain readable from the device', async () => {
  const state = github('offline/vault');
  const session = await vault.open({repository:'offline/vault',token:'synthetic'});
  await session.list();
  const live = await session.readImage('Pasted image 1.png');
  state.offline = true;
  const cached = await vault.cached(session.id);
  assert.deepEqual(await cached.listImages(),['Pasted image 1.png']);
  const blob = await cached.readImage('Pasted image 1.png');
  assert.equal(Buffer.from(await blob.arrayBuffer()).toString(),Buffer.from(await live.arrayBuffer()).toString());
  await assert.rejects(cached.list(),{code:'GITHUB_RECONNECT'});
});

class Directory {
  kind = 'directory'; entries = new Map();
  constructor(name) { this.name = name; }
  async isSameEntry(other) { return other === this; }
  async requestPermission() { return 'granted'; }
  async *values() { yield* this.entries.values(); }
  async getDirectoryHandle(name) {
    const entry = this.entries.get(name);
    if (entry?.kind !== 'directory') throw new DOMException('Missing','NotFoundError');
    return entry;
  }
  async getFileHandle(name) {
    const entry = this.entries.get(name);
    if (entry?.kind !== 'file') throw new DOMException('Missing','NotFoundError');
    return entry;
  }
}
const file = (name,bytes) => ({kind:'file',name,getFile:async () => new Blob([bytes])});

test('a local folder keeps its identity across disconnect and lists unreadable notes separately', async () => {
  const root = new Directory('Vault');
  root.entries.set('Good.md',file('Good.md',Buffer.from('text')));
  root.entries.set('Latin1.md',file('Latin1.md',Buffer.from([0xff,0xfe])));
  window.showDirectoryPicker = async () => root;
  const first = await window.localVault.open();
  const listing = await first.list();
  assert.deepEqual(listing.notes.map(n => n.path),['Good.md']);
  assert.deepEqual(listing.unreadable,['Latin1.md']);
  await window.localVault.forget(first.id);
  const again = await window.localVault.open();
  assert.equal(again.id,first.id,'Reopening the same folder must find drafts stored under its earlier identity.');
});

test('note and folder names that Obsidian or Windows would reject are refused', () => {
  const problem = window.vaultCommon.nameProblem;
  for (const name of ['Talk: Smith','Why?','a*b','"quoted"','a<b','a>b','a|b','a#b','a^b','[x]','.hidden','CON','lpt1.notes']) {
    assert.ok(problem(name),name + ' should be refused');
  }
  assert.ok(problem('Ending.',true));
  assert.equal(problem('2026-12-02 Seminar - cold atoms'),'');
});

test('a local folder that needs permission again says how to grant it', async () => {
  const root = new Directory('Locked');
  root.values = async function* () { throw new DOMException('The request is not allowed by the user agent.','NotAllowedError'); };
  window.showDirectoryPicker = async () => root;
  const session = await window.localVault.open();
  await assert.rejects(session.list(),{status:403,message:/permission to edit this folder again.*Open folder as vault/});
});

test('a first GitHub listing fetches notes in one batch and checks each text against its size', async () => {
  const blobs = {'sha-a':Buffer.from('﻿---\r\ndate: 2026-12-03\r\n---\r\nCafé\r\n'),'sha-b':Buffer.from([0x23,0x20,0xe9])};
  const requests = [];
  global.fetch = async (url,options = {}) => {
    const route = url.replace('https://api.github.com/repos/batch/vault','');
    requests.push(url === 'https://api.github.com/graphql' ? 'graphql' : route);
    if (url === 'https://api.github.com/graphql') {
      const query = JSON.parse(options.body).query;
      const repository = {};
      for (const [,alias,sha] of query.matchAll(/(b\d+):object\(oid:"([^"]+)"\)/g)) {
        // GitHub converts text that is not UTF-8, as this mock does with Latin-1.
        const bytes = blobs[sha], utf8 = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
        let text; try { text = utf8.decode(bytes); } catch { text = bytes.toString('latin1'); }
        repository[alias] = {text,byteSize:bytes.length,isBinary:false,isTruncated:false};
      }
      return ok({data:{repository}});
    }
    if (!route) return ok({id:7,private:true,default_branch:'main'});
    if (route === '/branches/main') return ok({commit:{commit:{tree:{sha:'tree-b'}}}});
    if (route.startsWith('/git/trees/')) return ok({truncated:false,tree:[
      {path:'Exact.md',type:'blob',mode:'100644',sha:'sha-a'},{path:'Latin1.md',type:'blob',mode:'100644',sha:'sha-b'}]});
    if (route.startsWith('/git/blobs/')) {
      const bytes = blobs[route.split('/').pop()];
      return ok({encoding:'base64',content:bytes.toString('base64'),size:bytes.length});
    }
    throw Error('Unexpected route ' + route);
  };
  const session = await vault.open({repository:'batch/vault',token:'synthetic'});
  const listing = await session.list();
  assert.equal(listing.notes[0].text,blobs['sha-a'].toString(),'BOM and line endings must survive byte for byte.');
  assert.deepEqual(listing.unreadable,['Latin1.md']);
  assert.deepEqual(requests.filter(r => r === 'graphql' || r.startsWith('/git/blobs/')),['graphql','/git/blobs/sha-b']);
  const count = requests.length;
  assert.equal(await session.list(listing),listing,'An unchanged repository returns the previous listing.');
  assert.equal(requests.length,count + 1,'Only the branch is checked again.');
});

test('a local refresh reads only notes whose size or modification time changed', async () => {
  const root = new Directory('Timed');
  let reads = 0;
  const timed = (name,text,time) => ({kind:'file',name,getFile:async () => {
    const file = new File([text],name,{lastModified:time});
    return Object.assign(file,{arrayBuffer:async () => { reads++; return Buffer.from(text); }});
  }});
  root.entries.set('A.md',timed('A.md','alpha',1000));
  root.entries.set('B.md',timed('B.md','beta',1000));
  window.showDirectoryPicker = async () => root;
  const session = await window.localVault.open();
  const first = await session.list();
  assert.equal(reads,2);
  assert.equal(await session.list(first),first,'An unchanged folder returns the previous listing.');
  assert.equal(reads,2);
  root.entries.set('B.md',timed('B.md','beta, edited',2000));
  const second = await session.list(first);
  assert.equal(reads,3,'Only the changed note is read.');
  assert.equal(second.notes.find(n => n.path === 'B.md').text,'beta, edited');
});
