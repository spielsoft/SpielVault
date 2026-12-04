// Persist original camera bytes before conversion or any network operation.
window.photoQueue = (() => {
  const database = vaultCommon.database('spielvault-photo-queue', db =>
    db.createObjectStore('photos', {keyPath: 'id'}).createIndex('destination', 'destination'));
  const transaction = (mode, operation) => database('photos', mode, operation);
  const ids = destination => transaction('readonly', s => s.index('destination').getAllKeys(destination));
  const store = photo => transaction('readwrite', s => s.put(photo));

  // A photo from the phone gets its name when it uploads, in the attachment folder of
  // the note chosen when it was taken. An image pasted into a note brings the path its
  // embed already uses.
  async function add(destination, file, path, note) {
    const time = Date.now();
    const id = String(time) + '-' + crypto.randomUUID();
    // A retry after travelling must compare the same vault path as the first upload.
    const zoneOffset = new Date(time).getTimezoneOffset();
    await store({id, time, zoneOffset, destination, original: file, name: file.name || '', offset: 0, ...(path ? {path} : {}), ...(note ? {note} : {})});
  }
  const all = async destination => transaction('readonly', s => s.index('destination').getAll(destination));
  // An image waiting to upload, so its note can show it meanwhile.
  async function find(destination, path) {
    const entry = (await all(destination)).find(e => e.path === path);
    return entry ? entry.compressed || entry.original : null;
  }
  const same = async (a, b) => a.size === b.size &&
    await vaultCommon.digest(await a.arrayBuffer()) === await vaultCommon.digest(await b.arrayBuffer());
  async function send(vault, entry, active) {
    if (!entry.path) {
      await vaultMedia.upload(vault, entry.compressed, entry.folder, entry.time, entry.offset, async offset => {
        if (!active()) throw new Error('Uploads paused while changing vaults.');
        if (entry.offset !== offset) { entry.offset = offset; await store(entry); }
      }, entry.zoneOffset);
      return;
    }
    try { await vault.saveImage(entry.path, entry.compressed); }
    catch (error) {
      // Already there: an earlier attempt succeeded but its answer was lost.
      if (error.status !== 409 || !await same(await vault.readImage(entry.path), entry.compressed)) {
        if (error.status === 409) error.message = 'A different image named ' + entry.path + ' is already in the vault. The pasted image stays on this device.';
        throw error;
      }
    }
  }

  async function drain(vault, active = () => true) {
    return vaultCommon.withLock('photos ' + vault.id, async () => {
      let lastError;
      for (const id of await ids(vault.id)) {
        if (!active()) break;
        const entry = await transaction('readonly', s => s.get(id));
        if (!entry) continue;
        if (!entry.compressed) {
          try {
            const source = new File([entry.original], entry.name, {type: entry.original.type});
            entry.compressed = await vaultMedia.compress(source);
            delete entry.original;
            await store(entry);
          } catch (error) { lastError = error; continue; }
        }
        try {
          if (entry.folder === undefined && !entry.path) {
            entry.folder = vaultMedia.attachmentFolder(await vault.attachmentSetting(), entry.note);
            await store(entry);
          }
          await send(vault, entry, active);
          await transaction('readwrite', s => s.delete(id));
        } catch (error) {
          // Every photo stays queued. A problem with the destination (offline, credentials,
          // rate limit) stops this pass; a problem with one photo skips only that photo.
          lastError = error;
          if (!active() || ![409,413,422].includes(error.status)) break;
        }
      }
      return {pending: (await ids(vault.id)).length, error: lastError};
    });
  }
  return {add, find, paths: async id => (await all(id)).map(e => e.path).filter(Boolean), count: async id => (await ids(id)).length, drain};
})();
