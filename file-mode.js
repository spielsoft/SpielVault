// An open session retains its directory handle even when the user switches vaults.
window.localVault = (() => {
  const {encoder,decoder,mime,safePath,fail,stale,digest,records,withLock} = window.vaultCommon;
  const missing = error => error.name === 'NotFoundError';
  // After a reload the browser asks again before a page may edit a folder.
  const permission = () => fail('SpielVault needs your permission to edit this folder again. Choose Open vault, ' +
    'then Open folder as vault, and select the same folder. Your unsaved changes are kept on this device.',403);
  const explain = error => ['NotAllowedError','SecurityError'].includes(error?.name) ? permission() : error;

  async function open() {
    if (!window.showDirectoryPicker) throw new Error('This browser cannot edit folders on disk. Use desktop Chrome, Edge or another Chromium browser, or connect a GitHub vault.');
    const root = await window.showDirectoryPicker({mode:'readwrite'});
    return withLock('local vault registration', async () => {
      for (const record of await records.all('sessions')) {
        if (record.kind === 'local' && await root.isSameEntry(record.handle)) return session(root, record.id);
      }
      const id = 'local:' + crypto.randomUUID();
      await records.put('sessions',id,{kind:'local',id,handle:root});
      return session(root,id);
    });
  }
  async function restore(id, {interactive = false} = {}) {
    const record = await records.get('sessions', id);
    if (record?.kind !== 'local') throw new Error('Choose Open folder as vault and select the vault folder again.');
    const handle = record.handle;
    if (interactive && await handle.requestPermission({mode:'readwrite'}) !== 'granted') {
      throw permission();
    }
    return session(handle,id);
  }

  function session(root,id) {
    async function parts(path, create = false) {
      if (!safePath(path)) throw new Error('SpielVault cannot write to hidden files or folders, whose names start with a dot.');
      const names = path.split('/'), name = names.pop();
      let parent = root;
      for (const dir of names) parent = await parent.getDirectoryHandle(dir,{create});
      return {parent,name};
    }
    async function walk(parent, prefix, visitor) {
      for await (const entry of parent.values()) {
        if (entry.name.startsWith('.')) continue;
        const path = prefix + entry.name;
        await visitor(entry,path);
        if (entry.kind === 'directory') await walk(entry,path + '/',visitor);
      }
    }
    async function noteAt(path, bytes) {
      return {path,text:decoder.decode(bytes),version:await digest(bytes)};
    }
    // Read only notes whose size or modification time changed since the last listing.
    // If nothing changed, the last listing itself is returned.
    async function list(prior) {
      const known = new Map((prior?.notes || []).map(note => [note.path,note]));
      const notes = [], folders = [], unreadable = [];
      let changed = !prior;
      await walk(root,'',async (entry,path) => {
        if (entry.kind === 'directory') { folders.push(path); return; }
        if (!/\.md$/i.test(path)) return;
        const file = await entry.getFile();
        const old = known.get(path);
        if (old && old.modified === file.lastModified && old.size === file.size) { notes.push(old); return; }
        changed = true;
        // A note that is not UTF-8 stays hidden and untouched rather than blocking the vault.
        try { notes.push({...await noteAt(path,await file.arrayBuffer()),modified:file.lastModified,size:file.size}); }
        catch (error) { if (error instanceof TypeError) unreadable.push(path); else throw error; }
      });
      if (!changed && prior && notes.length === prior.notes.length &&
          String(folders) === String(prior.folders) && String(unreadable) === String(prior.unreadable || [])) return prior;
      return {notes,folders,unreadable};
    }
    async function createFolder({path}) {
      const {parent,name} = await parts(path);
      try {
        await parent.getDirectoryHandle(name);
        throw stale('This folder already exists.');
      } catch (error) { if (!missing(error)) throw error; }
      await parent.getDirectoryHandle(name,{create:true});
    }
    async function listImages() {
      const paths = [];
      await walk(root,'', (entry,path) => { if (entry.kind === 'file' && mime(path)) paths.push(path); });
      return paths;
    }
    async function readImage(path) {
      if (!mime(path)) throw new Error('This file is not an image SpielVault can show.');
      const {parent,name} = await parts(path);
      const file = await (await parent.getFileHandle(name)).getFile();
      return file.slice(0,file.size,mime(path));
    }
    async function obsidianFile(name) {
      try {
        const dir = await root.getDirectoryHandle('.obsidian');
        return await (await (await dir.getFileHandle(name)).getFile()).arrayBuffer();
      } catch (error) { if (missing(error)) return null; throw error; }
    }
    const attachmentSetting = async () => window.vaultCommon.attachmentSetting(await obsidianFile('app.json'));
    const templateSettings = async () => window.vaultCommon.templateSettings(await obsidianFile('templates.json'));
    const newNoteSetting = async () => window.vaultCommon.newNoteSetting(await obsidianFile('app.json'));
    const strictLineBreaks = async () => window.vaultCommon.strictLineBreaks(await obsidianFile('app.json'));

    async function write(path,bytes,version,image) {
      let location;
      try {
        location = await parts(path,image);
      } catch (error) {
        if (version !== null && missing(error)) throw stale('The folder holding this note was moved or deleted outside SpielVault.',null);
        throw error;
      }
      const {parent,name} = location;
      const readCurrent = async () => {
        try {
          const file = await (await parent.getFileHandle(name)).getFile();
          return image ? undefined : noteAt(path,await file.arrayBuffer());
        } catch (error) { if (missing(error)) return null; throw error; }
      };
      let handle,created = false;
      try {
        handle = await parent.getFileHandle(name);
        if (version === null) throw stale('This name is already in use.',await readCurrent());
      } catch (error) {
        if (!missing(error)) throw error;
        if (version !== null) throw stale('This note was moved or deleted outside SpielVault.',null);
        handle = await parent.getFileHandle(name,{create:true});
        created = true;
      }
      let writer;
      try {
        writer = await handle.createWritable({mode:'exclusive'});
        await writer.write(bytes);
        const live = await parent.getFileHandle(name);
        const file = await live.getFile();
        const matches = created ? file.size === 0 : version === await digest(await file.arrayBuffer());
        if (!matches || !await live.isSameEntry(handle)) {
          throw stale('This note changed on disk while it was being saved.',await readCurrent());
        }
        await writer.close();
      } catch (error) {
        if (writer) await writer.abort().catch(() => {});
        // Clean up the empty placeholder from an interrupted creation, if still ours.
        if (created && writer) {
          try {
            const live = await parent.getFileHandle(name);
            if (await live.isSameEntry(handle) && !(await live.getFile()).size) await parent.removeEntry(name);
          } catch { /* The file may already have been removed or replaced. */ }
        }
        if (missing(error) || error.name === 'NoModificationAllowedError') {
          throw stale('Another program changed this note while it was being saved.',await readCurrent());
        }
        throw error;
      }
      return {path,version:await digest(bytes)};
    }

    async function save({path,text,version}) {
      if (typeof text !== 'string' || !/\.md$/i.test(path) ||
          (version !== null && typeof version !== 'string')) throw new Error('SpielVault can only save Markdown (.md) notes.');
      const result = await withLock(id + '/' + path, () => write(path,encoder.encode(text),version,false));
      return {...result,text};
    }
    async function saveImage(path,blob) {
      if (!mime(path)) throw new Error('SpielVault can only save PNG, JPEG, GIF, WebP, AVIF, BMP or SVG images.');
      const bytes = await blob.arrayBuffer();
      return withLock(id + '/' + path, () => write(path,bytes,null,true));
    }
    const methods = {list,save,createFolder,attachmentSetting,newNoteSetting,strictLineBreaks,templateSettings,listImages,readImage,saveImage};
    for (const [name,method] of Object.entries(methods)) {
      methods[name] = async (...args) => { try { return await method(...args); } catch (error) { throw explain(error); } };
    }
    return {id,name:root.name,kind:'local',...methods};
  }
  // Forgetting keeps the folder's identity, so reopening the same folder finds its
  // unsaved drafts. The stored handle grants no access; the browser asks again.
  return {open,restore,forget:async () => {}};
})();
