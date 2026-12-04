// An in-memory GitHub repository with real commit history, for tests. It answers the
// REST and GraphQL requests SpielVault makes; anything else returns undefined so a
// test can add its own routes or failures around it.
const {createHash} = require('node:crypto');

const reply = (body, status = 200) => ({ok:status < 300, status, headers:{get:() => null}, json:async () => body});
const hash = text => createHash('sha1').update(text).digest('hex');

function fakeGitHub(repo, {id = 1, branch = 'main'} = {}) {
  const base = 'https://api.github.com/repos/' + repo;
  const blobs = new Map(), trees = new Map(), commits = new Map();
  let head = null, isPrivate = true;
  function storeBlob(bytes) {
    bytes = Buffer.from(bytes);
    const sha = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    blobs.set(sha, bytes);
    return sha;
  }
  function storeTree(files) {
    const sha = hash(JSON.stringify([...files].sort()));
    trees.set(sha, new Map(files));
    return sha;
  }
  function storeCommit(files, parents, message) {
    const tree = storeTree(files);
    const sha = hash(tree + parents.join() + message + commits.size);
    commits.set(sha, {tree, parents, message});
    return sha;
  }
  const files = () => head ? trees.get(commits.get(head).tree) : new Map();
  // A commit made outside SpielVault, as Obsidian or the website would make it.
  function set(path, content, message = 'Edit ' + path) {
    const next = new Map(files());
    const sha = storeBlob(content);
    next.set(path, {sha, mode:'100644'});
    head = storeCommit(next, head ? [head] : [], message);
    return sha;
  }
  function remove(path) {
    const next = new Map(files());
    next.delete(path);
    head = storeCommit(next, [head], 'Delete ' + path);
  }
  function log() {
    const out = [];
    for (let sha = head; sha; sha = commits.get(sha).parents[0]) out.push(commits.get(sha).message);
    return out;
  }
  function treeEntries(map) {
    const dirs = new Set();
    for (const path of map.keys()) {
      const parts = path.split('/');
      while (parts.pop() && parts.length) dirs.add(parts.join('/'));
    }
    return [...Array.from(dirs, path => ({type:'tree', mode:'040000', path})),
      ...Array.from(map, ([path, {sha, mode}]) => ({path, sha, mode, type:'blob'}))];
  }
  function handle(url, options = {}) {
    const method = options.method || 'GET';
    const data = options.body ? JSON.parse(options.body) : undefined;
    if (url === 'https://api.github.com/graphql') {
      if (data.query.includes('updateRefs')) {
        const update = data.variables.input.refUpdates[0];
        assertEqual(data.variables.input.repositoryId, 'R_' + id);
        assertEqual(update.name, 'refs/heads/' + branch);
        if (update.beforeOid !== head) return reply({errors:[{message:'Reference has moved'}]});
        head = update.afterOid;
        return reply({data:{updateRefs:{clientMutationId:null}}});
      }
      const repository = {};
      for (const [, alias, sha] of data.query.matchAll(/(b\d+):object\(oid:"([^"]+)"\)/g)) {
        const bytes = blobs.get(sha);
        repository[alias] = {text:bytes.toString('utf8'), byteSize:bytes.length, isBinary:false, isTruncated:false};
      }
      return reply({data:{repository}});
    }
    if (!url.startsWith(base)) return undefined;
    const route = url.slice(base.length);
    if (!route) return reply({id, node_id:'R_' + id, private:isPrivate, default_branch:branch});
    if (route === '/branches/' + branch) {
      if (!head) return reply({message:'Branch not found'}, 404);
      const commit = commits.get(head);
      return reply({commit:{sha:head, commit:{tree:{sha:commit.tree}, message:commit.message},
        parents:commit.parents.map(sha => ({sha}))}});
    }
    if (route === '/commits?per_page=1') return head ? reply([{sha:head}]) : reply({message:'Git Repository is empty.'}, 409);
    if (route === '/commits?sha=' + branch + '&per_page=20') {
      const out = [];
      for (let sha = head; sha && out.length < 20; sha = commits.get(sha).parents[0]) {
        const c = commits.get(sha);
        out.push({sha, commit:{message:c.message, tree:{sha:c.tree}}, parents:c.parents.map(p => ({sha:p}))});
      }
      return reply(out);
    }
    if (method === 'GET' && route.startsWith('/commits/')) {
      const sha = route.slice('/commits/'.length), c = commits.get(sha);
      const before = c.parents[0] ? trees.get(commits.get(c.parents[0]).tree) : new Map(), after = trees.get(c.tree);
      const files = [...new Set([...before.keys(), ...after.keys()])]
        .filter(path => before.get(path)?.sha !== after.get(path)?.sha).map(filename => ({filename}));
      return reply({sha, files});
    }
    if (method === 'GET' && route.startsWith('/git/trees/')) {
      const tree = trees.get(decodeURIComponent(route.slice('/git/trees/'.length).split('?')[0]));
      return reply({truncated:false, tree:treeEntries(tree)});
    }
    if (method === 'GET' && route.startsWith('/git/blobs/')) {
      const bytes = blobs.get(route.split('/').pop());
      return reply({encoding:'base64', content:bytes.toString('base64'), size:bytes.length});
    }
    if (method === 'POST' && route === '/git/blobs') return reply({sha:storeBlob(Buffer.from(data.content, 'base64'))}, 201);
    if (method === 'POST' && route === '/git/trees') {
      const next = new Map(trees.get(data.base_tree));
      for (const entry of data.tree) next.set(entry.path, {sha:entry.sha || storeBlob(Buffer.from(entry.content, 'utf8')), mode:entry.mode});
      return reply({sha:storeTree(next)}, 201);
    }
    if (method === 'POST' && route === '/git/commits') {
      const sha = hash(data.tree + data.parents.join() + data.message + commits.size);
      commits.set(sha, {tree:data.tree, parents:data.parents, message:data.message});
      return reply({sha}, 201);
    }
    // The contents API is used only to start an empty repository.
    if (method === 'PUT' && route.startsWith('/contents/')) {
      const path = decodeURIComponent(route.slice('/contents/'.length));
      if (head) return reply({message:'Use the Git API'}, 422);
      const sha = storeBlob(Buffer.from(data.content, 'base64'));
      head = storeCommit(new Map([[path, {sha, mode:'100644'}]]), [], data.message);
      return reply({content:{sha}}, 201);
    }
    return undefined;
  }
  return {base, handle, set, remove, log, files, head:() => head, setPrivate:value => { isPrivate = value; },
    read:path => blobs.get(files().get(path)?.sha)};
}
function assertEqual(a, b) { if (a !== b) throw new Error('Expected ' + b + ', got ' + a); }

module.exports = {fakeGitHub, reply};
