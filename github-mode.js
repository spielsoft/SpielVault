// GitHub vault access. Only this module sends the browser-held token to the API.
window.githubVault = (() => {
  const {encoder,decoder,mime,safePath,fail,stale,records,withLock} = window.vaultCommon;
  const encodePath = path => path.split('/').map(encodeURIComponent).join('/');
  const regular = entry => entry?.type === 'blob' && ['100644','100755'].includes(entry.mode);
  const reconnect = message => Object.assign(fail(message,401), {code:'GITHUB_RECONNECT'});
  const authLock = id => 'GitHub credentials ' + id;
  const graphql = 'https://api.github.com/graphql';
  // The only Obsidian settings SpielVault reads.
  const obsidianFiles = ['.obsidian/app.json','.obsidian/templates.json'];

  // GitHub limits writes per account. Every request in this page waits out a
  // limit together, and a deadline is never shortened or cleared early.
  const limits = new Map();
  function limited(repository) {
    const until = limits.get(repository)?.until || 0;
    if (until <= Date.now()) return null;
    const time = new Date(until).toLocaleTimeString([], {hour:'numeric', minute:'2-digit'});
    return Object.assign(fail('GitHub is limiting requests. Your work is kept on this device; saving resumes after ' + time + '.',429),
      {retryAt:until});
  }
  function rateLimit(repository, response, detail) {
    const header = name => response.headers?.get?.(name);
    const retryAfter = Number(header('retry-after'));
    const exhausted = header('x-ratelimit-remaining') === '0';
    if (response.status !== 429 && !retryAfter && !exhausted && !/rate limit/i.test(detail?.message || '')) return null;
    const strikes = (limits.get(repository)?.strikes || 0) + 1;
    let until;
    if (retryAfter > 0) until = Date.now() + retryAfter * 1000;
    else if (exhausted && Number(header('x-ratelimit-reset'))) until = Number(header('x-ratelimit-reset')) * 1000;
    else until = Date.now() + Math.min(15, 2 ** (strikes - 1)) * 60000;
    until = Math.max(until, limits.get(repository)?.until || 0);
    limits.set(repository, {until, strikes});
    return limited(repository);
  }

  function client(repository, token) {
    return async (endpoint, method = 'GET', data) => {
      const waiting = limited(repository);
      if (waiting) throw waiting;
      let response;
      try {
        const url = endpoint === graphql ? graphql : 'https://api.github.com/repos/' + repository + endpoint;
        response = await fetch(url, {
          method, redirect:'error', credentials:'omit', cache:'no-store',
          headers:{Authorization:'Bearer ' + token,Accept:'application/vnd.github+json'},
          body:data === undefined ? undefined : JSON.stringify(data)
        });
      } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        // Still a TypeError, which callers treat as a lost connection.
        throw new TypeError('Could not reach GitHub. You may be offline. Your work is kept on this device.');
      }
      if (!response.ok) {
        const detail = await response.json?.().catch(() => null);
        if (response.status === 409 && method === 'GET' && endpoint === '/commits?per_page=1') {
          if (/^git repository is empty\.?$/i.test(detail?.message || '')) return [];
        }
        if (response.status === 401) {
          throw reconnect('GitHub rejected this token. It may have expired or been revoked. Reconnect with a new fine-grained token.');
        }
        if (response.status === 403 || response.status === 429) {
          const limit = rateLimit(repository, response, detail);
          if (limit) throw limit;
        }
        if (response.status === 403 && method !== 'GET' && endpoint !== graphql) {
          throw Object.assign(fail('GitHub refused this save. The token may lack Contents read and write access, ' +
            'or a repository rule may block the change. Your work is kept on this device.' +
            (detail?.message ? ' GitHub said: ' + detail.message : ''),403), {code:'GITHUB_WRITE_DENIED'});
        }
        const messages = {
          403:'GitHub denied access. Check that the token grants Contents read and write for this repository and has any required organization approval.',
          404:'GitHub could not find this repository or file. Check the repository name, and that the token was given access to this repository.',
          422:'GitHub rejected this change. A rule set on the repository may block it, or GitHub may not accept the file name.'
        };
        throw fail(messages[response.status] || 'GitHub could not complete the request (error ' + response.status + '). This is usually temporary. Your work is kept on this device.',response.status);
      }
      // A success after the deadline ends the backoff. One that was already in
      // flight when the limit arrived does not.
      const limit = limits.get(repository);
      if (limit && limit.until <= Date.now()) limits.delete(repository);
      return response.json();
    };
  }
  function validateRepository(repository) {
    if (typeof repository !== 'string' || !/^[a-z\d-]+\/[a-z\d_.-]+$/i.test(repository) ||
        /\/\.{1,2}$/.test(repository)) {
      throw new Error('Enter a GitHub repository as owner/repository.');
    }
  }
  async function privateMeta(request) {
    const meta = await request('');
    if (meta.private !== true) throw new Error('This repository is public. SpielVault opens only private repositories, so your notes stay private.');
    return meta;
  }
  // One connection per repository, identified by GitHub's numeric ID. It always
  // works on the repository's current default branch.
  const connectionId = (repository, repositoryId) => 'github:' + repository + '#' + repositoryId;
  async function open({repository,token,remember = false}) {
    repository = typeof repository === 'string' ? repository.trim().toLowerCase() : '';
    validateRepository(repository);
    if (typeof token !== 'string' || !token.trim() || /\s/.test(token.trim())) throw new Error('Enter a valid GitHub access token.');
    token = token.trim();
    const meta = await privateMeta(client(repository,token));
    const branch = meta.default_branch;
    if (!Number.isSafeInteger(meta.id) || !branch) throw new Error('GitHub sent an incomplete answer. Try again in a moment.');
    const id = connectionId(repository, meta.id);
    return withLock(authLock(id), async () => {
      const previous = await records.get('sessions',id);
      const record = {id,kind:'github',repository,branch,repositoryId:meta.id,
        generation:previous?.generation || crypto.randomUUID(),remembered:remember === true,
        writeConfirmed:false}; // A new token proves it can write only by writing.
      await records.put('sessions',id,record.remembered ? {...record,token} : record);
      return session(record,token,true);
    });
  }
  async function restore(id) {
    const record = await records.get('sessions',id);
    if (record?.kind !== 'github' || record.remembered !== true || !record.token) {
      throw reconnect('Reconnect this vault with its fine-grained token.');
    }
    validateRepository(record.repository);
    return session(record,record.token,false);
  }
  // Read-only access to what this device already downloaded, for use without a token.
  // Anything that needs GitHub asks to reconnect.
  async function cached(id) {
    const record = await records.get('sessions',id);
    if (record?.kind !== 'github') throw reconnect('Reconnect this vault with its fine-grained token.');
    return {...session(record,null,false),offline:true};
  }

  function session({id,repository,branch,repositoryId,generation,remembered,writeConfirmed},token,verified) {
    async function request(endpoint,method,data) {
      // A forget action in either surface also stops future requests from open tabs.
      const stored = await records.get('sessions',id);
      if (!token || !stored || stored.generation !== generation) {
        token = null;
        throw reconnect('Reconnect this vault to access GitHub.');
      }
      try {
        return await client(repository,token)(endpoint,method,data);
      } catch (error) {
        if (error.code === 'GITHUB_RECONNECT') {
          const expired = token;
          token = null;
          await withLock(authLock(id), async () => {
            const latest = await records.get('sessions',id);
            if (latest?.generation === generation && latest.token === expired) {
              delete latest.token;
              await records.put('sessions',id,{...latest,remembered:false});
            }
          });
        }
        throw error;
      }
    }
    let storedTree, tree, head, nodeId, emptyBranch = false;
    async function cachedTree() {
      if (!storedTree) storedTree = records.get('trees',id).catch(() => undefined);
      return tree || await storedTree;
    }
    async function verify() {
      const meta = await privateMeta(request);
      if (repositoryId != null && meta.id !== repositoryId) throw new Error('The repository at this address is no longer the one you connected. It may have been deleted and recreated. Disconnect and connect the repository again.');
      branch = meta.default_branch; // Follow a renamed default branch.
      nodeId = meta.node_id;
      verified = true;
    }
    async function readTree(sha) {
      const result = await request('/git/trees/' + encodeURIComponent(sha) + '?recursive=1');
      // GitHub truncates listings beyond 100,000 entries, far more than a notes vault holds.
      if (result.truncated) throw new Error('This repository has too many files for SpielVault to list.');
      return result.tree;
    }
    async function index(refresh) {
      const cached = await cachedTree();
      if (cached && !refresh) return cached.entries;
      if (!verified) await verify();
      let ref;
      try {
        ref = await request('/branches/' + encodeURIComponent(branch));
      } catch (error) {
        if (![404,409].includes(error.status)) throw error;
        // The contents API can initialize the default branch. Never recreate a missing
        // branch in a repository that already has commits on a different branch.
        const commits = await request('/commits?per_page=1');
        if (!Array.isArray(commits) || commits.length) throw error;
        emptyBranch = true;
        tree = {sha:null,entries:[]};
        await records.put('trees',id,tree).catch(() => {});
        return tree.entries;
      }
      emptyBranch = false;
      head = ref.commit;
      const sha = ref.commit.commit.tree.sha;
      if (cached?.sha === sha) { tree = cached; return cached.entries; }
      const entries = (await readTree(sha)).filter(e => safePath(e.path) || obsidianFiles.includes(e.path));
      tree = {sha,entries};
      // The index speeds up later sessions. A failed cache write cannot invalidate the live read.
      await records.put('trees',id,tree).catch(() => {});
      return entries;
    }
    async function bytesAt(sha) {
      const blob = await request('/git/blobs/' + encodeURIComponent(sha));
      if (blob.encoding !== 'base64' || typeof blob.content !== 'string') throw new Error('GitHub sent a file in an unexpected form. Try again in a moment.');
      const bytes = Uint8Array.from(atob(blob.content), char => char.charCodeAt(0));
      if (typeof blob.size === 'number' && blob.size !== bytes.length) throw new Error('GitHub sent an incomplete file. Try again in a moment.');
      return bytes;
    }
    async function list(prior) {
      const entries = await index(true);
      if (prior && tree?.sha && prior.tree === tree.sha) return prior; // Nothing changed.
      const folders = entries.filter(e => e.type === 'tree').map(e => e.path);
      const files = entries.filter(e => regular(e) && /\.md$/i.test(e.path));
      const cached = new Map((prior?.notes || []).map(note => [note.version,note.text]));
      for (const [sha,text] of await texts(files.map(file => file.sha).filter(sha => !cached.has(sha)))) cached.set(sha,text);
      const notes = new Array(files.length), unreadable = [];
      // Notes the batch could not supply are downloaded one by one, six at a time.
      let next = 0;
      async function download() {
        while (next < files.length) {
          const i = next++, file = files[i];
          if (cached.has(file.sha)) { notes[i] = {path:file.path,text:cached.get(file.sha),version:file.sha}; continue; }
          const bytes = await bytesAt(file.sha);
          // A note that is not UTF-8 stays hidden and untouched rather than blocking the vault.
          try { notes[i] = {path:file.path,text:decoder.decode(bytes),version:file.sha}; }
          catch { unreadable.push(file.path); }
        }
      }
      await Promise.all(Array.from({length:6},download));
      return {notes:notes.filter(Boolean),folders,unreadable,...(tree?.sha ? {tree:tree.sha} : {})};
    }
    // Fetch note texts 100 at a time through GitHub's GraphQL API: one request
    // instead of a hundred. GitHub converts text that is not UTF-8, so a text is
    // used only when its UTF-8 length matches the file's size; anything else is
    // left for the one-by-one download, which reads the exact bytes.
    async function texts(shas) {
      const found = new Map();
      const [owner,name] = repository.split('/');
      for (let i = 0; i < shas.length; i += 100) {
        const batch = shas.slice(i,i + 100);
        const fields = batch.map((sha,n) => 'b' + n + ':object(oid:"' + sha + '"){...on Blob{text byteSize isBinary isTruncated}}').join(' ');
        let result;
        try {
          result = await request(graphql,'POST',{query:'query{repository(owner:' + JSON.stringify(owner) +
            ',name:' + JSON.stringify(name) + '){' + fields + '}}'});
        } catch (error) {
          // Lost connection, expired token and rate limits stop the listing as usual.
          if (error instanceof TypeError || [401,429].includes(error.status)) throw error;
          return found;
        }
        batch.forEach((sha,n) => {
          const blob = result?.data?.repository?.['b' + n];
          if (blob && !blob.isBinary && !blob.isTruncated && typeof blob.text === 'string' &&
              encoder.encode(blob.text).length === blob.byteSize) found.set(sha,blob.text);
        });
      }
      return found;
    }
    async function obsidianFile(name) {
      const entry = (await index(false)).find(e => e.path === '.obsidian/' + name && regular(e));
      return entry ? cachedBytes(entry) : null;
    }
    const attachmentSetting = async () => window.vaultCommon.attachmentSetting(await obsidianFile('app.json'));
    const templateSettings = async () => window.vaultCommon.templateSettings(await obsidianFile('templates.json'));
    const newNoteSetting = async () => window.vaultCommon.newNoteSetting(await obsidianFile('app.json'));
    const strictLineBreaks = async () => window.vaultCommon.strictLineBreaks(await obsidianFile('app.json'));
    async function listImages({cached = false} = {}) {
      // Without a token, the device's copy of the index is all there is.
      const entries = cached || !token ? (await cachedTree())?.entries : await index(true);
      if (!entries) throw new Error('Images are not available offline until this vault has been opened once while online.');
      return entries.filter(e => regular(e) && mime(e.path)).map(e => e.path);
    }
    // Notes saved most recently, newest first, for the phone's choice of note. SpielVault
    // commits list their notes; for other commits GitHub is asked, a few at most.
    async function recentNotes(limit = 8) {
      const notes = new Set((await index(true)).filter(e => regular(e) && /\.md$/i.test(e.path)).map(e => e.path));
      if (emptyBranch) return [];
      const found = [];
      let lookups = 0;
      for (const commit of await request('/commits?sha=' + encodeURIComponent(branch) + '&per_page=20')) {
        let paths;
        if (ours(commit)) paths = savedPaths(commit).reverse();
        else if (lookups++ < 5) paths = ((await request('/commits/' + commit.sha)).files || []).map(f => f.filename);
        else continue;
        for (const path of paths) if (notes.has(path) && !found.includes(path)) found.push(path);
        if (found.length >= limit) break;
      }
      return found.slice(0,limit);
    }
    async function cachedBytes(entry) {
      const key = [id,entry.sha];
      const bytes = await records.get('images',key).catch(() => undefined);
      if (bytes) return bytes;
      const fetched = await bytesAt(entry.sha);
      await records.put('images',key,fetched).catch(() => {});
      return fetched;
    }
    async function readImage(path) {
      if (!safePath(path) || !mime(path)) throw new Error('This file is not an image SpielVault can show.');
      let entry = (await index(false)).find(e => e.path === path);
      if (!entry) entry = (await index(true)).find(e => e.path === path);
      if (!regular(entry)) throw fail('This image is no longer in the vault.',404);
      return new Blob([await cachedBytes(entry)],{type:mime(path)});
    }

    // Remember whether this token has proved it can write, for the header's caveat.
    async function confirmWrite(value) {
      if (writeConfirmed === value) return;
      writeConfirmed = value;
      await withLock(authLock(id), async () => {
        const latest = await records.get('sessions',id);
        if (latest?.generation === generation) await records.put('sessions',id,{...latest,writeConfirmed:value});
      }).catch(() => {});
    }
    // Saves made in a row by SpielVault become one commit: each save replaces the
    // previous SpielVault commit at the tip of the branch, so a talk's notes and
    // pasted images usually arrive as a single commit. A commit from anywhere else
    // (Obsidian, git, the GitHub website) ends the run, and is never rewritten.
    const trailer = 'Saved-with: SpielVault';
    const ours = commit => commit?.commit?.message?.split('\n').includes(trailer) && commit.parents.length <= 1;
    function message(paths) {
      return 'Save ' + (paths.length === 1 ? paths[0] : paths.length + ' files') + '\n\n' + paths.join('\n') + '\n\n' + trailer;
    }
    function savedPaths(commit) {
      const lines = commit.commit.message.split('\n');
      const start = lines.indexOf('') + 1, end = lines.lastIndexOf('');
      return start > 0 && end > start ? lines.slice(start,end) : [];
    }
    // Git names a file's content by this hash, so a note's version is known without asking GitHub.
    async function blobSha(bytes) {
      const header = encoder.encode('blob ' + bytes.length + '\0');
      const whole = new Uint8Array(header.length + bytes.length);
      whole.set(header); whole.set(bytes,header.length);
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1',whole)),b => b.toString(16).padStart(2,'0')).join('');
    }
    const base64 = bytes => {
      let binary = '';
      for (let i=0; i<bytes.length; i+=8192) binary += String.fromCharCode(...bytes.subarray(i,i+8192));
      return btoa(binary);
    };
    async function firstCommit(path,bytes) {
      // An empty repository has no branch to build on. The contents API creates it.
      const result = await request('/contents/' + encodePath(path),'PUT',{message:message([path]),content:base64(bytes)});
      emptyBranch = false;
      return result.content.sha;
    }
    async function put(path,bytes,version) {
      await verify(); // A repository may have become public since it was opened.
      let moved;
      for (let attempt=0; ; attempt++) {
        const before = head?.sha;
        const entries = await index(true);
        // A refusal that is not a race would repeat forever.
        if (moved && head?.sha === before) throw fail('GitHub could not save this note. Your work is kept on this device. GitHub said: ' + moved.detail,409);
        const live = entries.find(e => e.path === path);
        if ((live?.sha ?? null) !== version) {
          let current = null;
          if (regular(live) && /\.md$/i.test(path)) current = {path,text:decoder.decode(await bytesAt(live.sha)),version:live.sha};
          throw stale('The repository copy changed. Your draft has been kept.',current);
        }
        try {
          let sha;
          if (emptyBranch) sha = await firstCommit(path,bytes);
          else sha = await commit(path,bytes,live);
          await confirmWrite(true);
          // One branch fetch on the next refresh updates the directory index.
          return {path,version:sha};
        } catch (error) {
          if (error.code === 'GITHUB_WRITE_DENIED') await confirmWrite(false);
          // Another save moved the branch first: look again, at most twice.
          if (error.code !== 'MOVED' || attempt === 2) throw error;
          moved = error;
        }
      }
    }
    async function commit(path,bytes,live) {
      const replace = ours(head);
      let entry;
      try { entry = {path,mode:live?.mode || '100644',type:'blob',content:decoder.decode(bytes)}; }
      catch { entry = {path,mode:'100644',type:'blob',sha:(await request('/git/blobs','POST',{content:base64(bytes),encoding:'base64'})).sha}; }
      const sha = entry.sha || await blobSha(bytes);
      const newTree = await request('/git/trees','POST',{base_tree:head.commit.tree.sha,tree:[entry]});
      // The note saved last is listed last, so the phone can find it.
      const paths = [...(replace ? savedPaths(head).filter(p => p !== path) : []),path];
      const created = await request('/git/commits','POST',{message:message(paths),tree:newTree.sha,
        parents:replace ? head.parents.map(p => p.sha) : [head.sha]});
      // Move the branch only if no one else moved it since it was read.
      const result = await request(graphql,'POST',{
        query:'mutation($input:UpdateRefsInput!){updateRefs(input:$input){clientMutationId}}',
        variables:{input:{repositoryId:nodeId,refUpdates:[{name:'refs/heads/' + branch,afterOid:created.sha,beforeOid:head.sha,force:true}]}}});
      if (result?.errors?.length) {
        const detail = result.errors.map(e => e.message).join(' ');
        if (/not accessible|permission|forbidden/i.test(detail)) throw Object.assign(fail('GitHub refused this save. The token may lack Contents read and write access. Your work is kept on this device. GitHub said: ' + detail,403),{code:'GITHUB_WRITE_DENIED'});
        throw Object.assign(fail('The vault changed on GitHub while saving. Try again in a moment.',409),{code:'MOVED',detail});
      }
      return sha;
    }
    async function save({path,text,version}) {
      if (!safePath(path) || !/\.md$/i.test(path) || typeof text !== 'string' ||
          (version !== null && typeof version !== 'string')) throw new Error('SpielVault can only save Markdown (.md) notes.');
      const result = await withLock(id + ' writes',() => put(path,encoder.encode(text),version));
      return {...result,text};
    }
    async function createFolder({path}) {
      if (!safePath(path)) throw new Error('Folder names cannot start with a dot.');
      return withLock(id + ' writes', async () => {
        if ((await index(true)).some(entry => entry.path === path)) throw stale('This name is already in use.');
        await put(path + '/.gitkeep',new Uint8Array(),null);
      });
    }
    async function saveImage(path,blob) {
      if (!safePath(path) || !mime(path)) throw new Error('SpielVault can only save PNG, JPEG, GIF, WebP, AVIF, BMP or SVG images.');
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const saved = await withLock(id + ' writes',() => put(path,bytes,null));
      await records.put('images',[id,saved.version],bytes).catch(() => {});
      return saved;
    }
    return {id,name:repository,repositoryId,branch,remembered,kind:'github',get writeConfirmed() { return writeConfirmed; },list,save,createFolder,attachmentSetting,newNoteSetting,strictLineBreaks,templateSettings,listImages,readImage,saveImage,recentNotes};
  }
  // Cached notes, images, and offline drafts remain available after disconnecting.
  const forget = id => withLock(authLock(id), async () => {
    const record = await records.get('sessions',id);
    if (record?.kind !== 'github') return;
    delete record.token;
    await records.put('sessions',id,{...record,generation:crypto.randomUUID(),remembered:false});
  });
  return {open,restore,cached,forget};
})();
