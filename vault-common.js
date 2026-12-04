// Shared storage primitives for direct-file and hosted browser sessions.
window.vaultCommon = (() => {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
  const imageTypes = {png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif',
    webp:'image/webp', avif:'image/avif', bmp:'image/bmp', svg:'image/svg+xml'};
  const mime = path => Object.hasOwn(imageTypes, path.split('.').pop().toLowerCase())
    ? imageTypes[path.split('.').pop().toLowerCase()] : '';
  function safePath(path) {
    return typeof path === 'string' && !/[\\\u0000-\u001f]/u.test(path) &&
      path.split('/').every(part => part && !part.startsWith('.'));
  }
  // Names Obsidian refuses, plus names Windows cannot store, so a vault stays portable.
  const forbidden = /[*"\\/<>:|?#^[\]\u0000-\u001f]/u;
  const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
  function nameProblem(name, folder = false) {
    if (!name) return 'Enter a name.';
    const bad = name.match(forbidden);
    if (bad) return (bad[0] < ' ' ? 'Names cannot contain control characters.' : bad[0] + ' is not allowed in a name.') +
      ' Obsidian does not allow * " \\ / < > : | ? # ^ [ ] in names.';
    if (name.startsWith('.')) return 'Names cannot start with a dot.';
    if (/[. ]$/.test(name) && folder) return 'Folder names cannot end with a dot or space.';
    if (/ $/.test(name)) return 'Names cannot end with a space.';
    if (reserved.test(name)) return name.split('.')[0] + ' is a reserved name on Windows.';
    return '';
  }
  function fail(message, status) { return Object.assign(new Error(message), {status}); }
  function stale(message, current) { return Object.assign(fail(message, 409), {current}); }
  async function digest(bytes) {
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  }

  // Explain a browser-storage failure in terms of what the user can do. The
  // original name is kept so callers can still recognise, say, a duplicate key.
  function storageProblem(error) {
    const message = error?.name === 'QuotaExceededError'
      ? 'This browser has run out of storage space for SpielVault. Free some disk space, or clear data stored by other websites.'
      : 'This browser could not store data on this device' + (error?.message ? ' (' + error.message + ').' : '.');
    return Object.assign(new Error(message), {name:error?.name || 'Error'});
  }
  // One IndexedDB database per purpose. The returned function runs one operation in
  // a transaction and resolves with its request's result once the transaction commits.
  function database(name, upgrade) {
    let opening;
    const open = () => opening ||= new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => upgrade(request.result);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    }).catch(error => { opening = undefined; throw error; });
    return async (store, mode, perform) => {
      const db = await open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(store, mode);
        const request = perform(tx.objectStore(store));
        tx.oncomplete = () => resolve(request?.result);
        tx.onabort = () => reject(storageProblem(tx.error));
      });
    };
  }
  const transact = database('spielvault-connections', db => {
    for (const store of ['sessions','trees','images']) db.createObjectStore(store);
  });
  const records = {
    get: (store, key) => transact(store,'readonly', s => s.get(key)),
    put: (store, key, value) => transact(store,'readwrite', s => s.put(value, key)),
    all: store => transact(store,'readonly', s => s.getAll()),
  };
  function withLock(key, action) {
    if (globalThis.navigator?.locks) return navigator.locks.request('SpielVault ' + key, action);
    return action();
  }
  // Obsidian keeps its settings as JSON files in .obsidian/. Missing files mean defaults.
  const settings = bytes => bytes ? JSON.parse(decoder.decode(bytes).replace(/^\uFEFF/, '')) : {};
  // The core Templates plugin's folder and date and time formats, or null if no folder is set.
  function templateSettings(bytes) {
    const {folder, dateFormat, timeFormat} = settings(bytes);
    if (typeof folder !== 'string' || !folder.replace(/^\/+|\/+$/g, '')) return null;
    return {folder:folder.replace(/^\/+|\/+$/g, ''),
      dateFormat:typeof dateFormat === 'string' && dateFormat ? dateFormat : 'YYYY-MM-DD',
      timeFormat:typeof timeFormat === 'string' && timeFormat ? timeFormat : 'HH:mm'};
  }
  // Where Obsidian puts new notes: "root", "current" (the open note's folder) or "folder".
  function newNoteSetting(bytes) {
    const {newFileLocation, newFileFolderPath} = settings(bytes);
    return {location:['current','folder'].includes(newFileLocation) ? newFileLocation : 'root',
      folder:typeof newFileFolderPath === 'string' ? newFileFolderPath.replace(/^\/+|\/+$/g, '') : ''};
  }
  // Obsidian's "Strict line breaks" (Settings → Editor). Off by default.
  const strictLineBreaks = bytes => settings(bytes).strictLineBreaks === true;
  function attachmentSetting(bytes) {
    const folder = settings(bytes).attachmentFolderPath ?? '';
    if (typeof folder !== 'string') throw new Error("Obsidian's \"Default location for new attachments\" setting (Settings → Files and links) names a folder SpielVault cannot use. Choose an ordinary folder name there.");
    return folder;
  }
  return {encoder,decoder,mime,safePath,nameProblem,fail,stale,digest,database,records,withLock,attachmentSetting,newNoteSetting,templateSettings,strictLineBreaks};
})();
