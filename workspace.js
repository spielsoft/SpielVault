// One journal per vault. Text reaches IndexedDB before any network or folder write.
window.VaultJournal = (() => {
  const writer = crypto.randomUUID();
  const database = window.vaultCommon.database('spielvault-workspaces', db => db.createObjectStore('entries'));
  const transact = (mode, operation) => database('entries', mode, operation);
  const get = key => transact('readonly', store => store.get(key));
  const put = (key, value) => transact('readwrite', store => store.put(value, key));
  const range = (vault, type) => IDBKeyRange.bound([vault, type], [vault, type, []]);
  const list = (vault, type) => transact('readonly', store => store.getAll(range(vault, type)));
  const draftKey = (vault, path) => [vault, 'draft', path];
  // Change the cached vault listing inside an open transaction.
  function updateSnapshot(store, vault, change) {
    const key = [vault, 'snapshot'];
    const read = store.get(key);
    read.onsuccess = () => {
      const snapshot = read.result || {notes:[], folders:[], unreadable:[]};
      change(snapshot);
      store.put(snapshot, key);
    };
  }

  function stage(vault, draft, previousRevision) {
    return transact('readwrite', store => {
      const key = draftKey(vault, draft.path);
      const check = store.get(key);
      check.onsuccess = () => {
        const existing = check.result;
        if (existing && existing.revision !== previousRevision && existing.writer !== writer &&
            existing.text !== draft.text) {
          // Two tabs edited the same unsaved draft. Preserve the displaced version as a new draft.
          const suffix = ' (recovered ' + existing.revision + ').md';
          const path = draft.path.replace(/\.md$/i, suffix);
          store.put({...existing, path, version:null}, draftKey(vault, path));
        }
        store.put(draft, key);
      };
    });
  }

  function accepted(vault, draft, saved) {
    return transact('readwrite', store => {
      updateSnapshot(store, vault, snapshot => {
        snapshot.notes = snapshot.notes.filter(n => n.path !== saved.path);
        snapshot.notes.push(saved);
      });
      const key = draftKey(vault, draft.path);
      const request = store.get(key);
      request.onsuccess = () => {
        const latest = request.result;
        if (latest?.revision === draft.revision) store.delete(key);
        else if (latest && latest.writer === draft.writer && latest.version === draft.version) {
          store.put({...latest, version:saved.version}, key);
        }
      };
    });
  }

  function discard(vault, draft, external) {
    return transact('readwrite', store => {
      if (external !== undefined) updateSnapshot(store, vault, snapshot => {
        snapshot.notes = snapshot.notes.filter(note => note.path !== draft.path);
        if (external) snapshot.notes.push(external);
      });
      const key = draftKey(vault, draft.path);
      const request = store.get(key);
      request.onsuccess = () => {
        if (request.result?.revision === draft.revision) store.delete(key);
      };
    });
  }

  // A branch now exists in the vault: list it and forget the pending entry.
  function folderSaved(vault, path) {
    return transact('readwrite', store => {
      store.delete([vault, 'folder', path]);
      updateSnapshot(store, vault, snapshot => {
        if (!snapshot.folders.includes(path)) snapshot.folders.push(path);
      });
    });
  }

  return {get, put, list, stage, accepted, discard, folderSaved, writer, transact};
})();
