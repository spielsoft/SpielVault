const test = require('node:test');
const assert = require('node:assert/strict');
require('fake-indexeddb/auto');
global.window = {};
require('../vault-common.js');
require('../github-mode.js');
require('../github-login.js');
const login = window.githubLogin;
const {records} = window.vaultCommon;
const token = 'github_pat_syntheticfixture';

function endpoint(repo) {
  let requests = 0, status = 200, repoId = 123, visibility = true;
  global.fetch = async (url,options) => {
    requests++;
    const parsed = new URL(url);
    assert.equal(parsed.origin,'https://api.github.com');
    assert.equal(parsed.pathname.startsWith('/repos/' + repo),true);
    assert.equal(parsed.href.includes(token),false);
    assert.equal(options.headers.Authorization,'Bearer ' + token);
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    if (status !== 200) return {ok:false,status};
    let data;
    if (parsed.pathname.endsWith('/branches/main')) data = {commit:{commit:{tree:{sha:'t1'}}}};
    else if (parsed.pathname.endsWith('/git/trees/t1')) data = {tree:[],truncated:false};
    else data = {private:visibility,id:repoId,default_branch:'main'};
    return {ok:true,status:200,json:async()=>data};
  };
  return {count:()=>requests,status:value=>{status=value;},id:value=>{repoId=value;},private:v=>{visibility=v;}};
}

test('token form uses an explicit fine-grained credential and official prefilled creation link',async () => {
  const net = endpoint('samples/write');
  const url = new URL(login.tokenUrl('samples/write'));
  assert.equal(url.origin,'https://github.com');
  assert.equal(url.pathname,'/settings/personal-access-tokens/new');
  assert.equal(url.searchParams.get('target_name'),'samples');
  assert.equal(url.searchParams.get('contents'),'write');
  assert.equal(url.searchParams.get('expires_in'),'30');
  await assert.rejects(login.connect({repository:'samples/write',token:'classic-credential'}),/fine-grained/);
  await assert.rejects(login.connect({repository:'https://example.org',token}),/owner\/repository/);
  assert.equal(net.count(),0);
  net.private(false);
  await assert.rejects(login.connect({repository:'samples/write',token}),/private/);
});

test('remember is opt-in, reconnect remains possible, forget disables pinned sessions and retains cached data',async () => {
  const repo = 'samples/remember';
  const net = endpoint(repo);
  const args = {repository:repo,token};
  const transient = await login.connect(args);
  assert.equal(transient.remembered,false);
  assert.equal((await records.get('sessions',transient.id)).token,undefined);
  await assert.rejects(login.restore(transient.id),{code:'GITHUB_RECONNECT'});
  const retained = await login.connect({...args,remember:true});
  assert.equal(retained.id,transient.id);
  assert.equal(retained.repositoryId,123);
  assert.equal(retained.branch,'main');
  await (await login.restore(retained.id)).list();
  await login.forget(retained.id);
  const count = net.count();
  await assert.rejects(login.restore(retained.id),{code:'GITHUB_RECONNECT'});
  await assert.rejects(retained.list(),{code:'GITHUB_RECONNECT'});
  assert.equal(net.count(),count);
  assert.equal((await records.get('trees',retained.id)).sha,'t1');
  await login.connect({...args,remember:true});
  await login.connect({...args,remember:false});
  await assert.rejects(login.restore(retained.id),{code:'GITHUB_RECONNECT'});
  await assert.rejects(retained.list(),{code:'GITHUB_RECONNECT'});
  net.id(456);
  assert.notEqual((await login.connect(args)).id,transient.id);
});

test('revoked tokens are forgotten; permission errors retain credentials for organization approval',async () => {
  const repo = 'samples/expired';
  const net = endpoint(repo);
  const active = await login.connect({repository:repo,token,remember:true});
  net.status(403);
  await assert.rejects(active.list(),/Contents read and write/);
  assert.equal((await records.get('sessions',active.id)).token,token);
  net.status(401);
  await assert.rejects(active.list(),{code:'GITHUB_RECONNECT'});
  assert.equal((await records.get('sessions',active.id)).token,undefined);
  await assert.rejects(login.restore(active.id),{code:'GITHUB_RECONNECT'});
});

test('genuinely empty private repository can initialize its first note on the default branch',async () => {
  const repo='samples/empty';
  let empty=true, missingBranch=false, first;
  global.fetch=async (url,options)=>{
    const route=url.split('/repos/'+repo)[1];
    const ok=data=>({ok:true,status:200,json:async()=>data});
    if (!route) return ok({private:true,id:987,default_branch:'main'});
    if (route === '/branches/main') return {ok:false,status:404};
    if (route === '/commits?per_page=1') return missingBranch ? ok([{sha:'existing'}]) :
      {ok:false,status:409,json:async()=>({message:'Git Repository is empty.'})};
    if (route === '/contents/First.md' && options.method === 'PUT') {
      first=JSON.parse(options.body); empty=false;
      return ok({content:{sha:'new'}});
    }
    throw Error('Unexpected route ' + route);
  };
  const active=await login.connect({repository:repo,token});
  assert.deepEqual(await active.list(),{notes:[],folders:[],unreadable:[]});
  await active.save({path:'First.md',text:'first',version:null});
  assert.equal(empty,false);
  assert.equal('branch' in first,false);
  missingBranch=true;
  await assert.rejects(active.list(),{status:404});
});
