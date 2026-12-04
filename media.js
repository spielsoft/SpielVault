// Obsidian attachment paths and image handling shared by the editor and phone.
window.vaultMedia = (() => {
  const accepted = 'image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif,.heic,.heif';
  const raster = /^(?:image\/(?:jpeg|png|webp|gif|avif|heic|heif)(?:-sequence)?)$/i;
  const heicName = /\.hei[cf]$/i;
  let decoder;

  // Whether Obsidian puts attachments next to the current note.
  const relative = setting => /^\.(?:\/|$)/.test((setting ?? '').replace(/^\/+/, ''));

  function attachmentFolder(setting, notePath = '') {
    const folder = (setting ?? '').replace(/^\/+|\/+$/g, '');
    if (!folder) return '';
    const relative = folder === '.' || folder.startsWith('./');
    const rest = relative ? folder.slice(2) : folder;
    const parts = rest ? rest.split('/') : [];
    if (parts.some(part => !part || part.startsWith('.') || /[\\\u0000-\u001f]/.test(part))) {
      throw new Error("Obsidian's \"Default location for new attachments\" setting (Settings → Files and links) names a folder SpielVault cannot use. Choose an ordinary folder name there.");
    }
    if (!relative) return parts.join('/');
    if (!notePath) return 'Attachments';
    return [...notePath.split('/').slice(0, -1), ...parts].join('/');
  }

  function imageName(time, ext, zoneOffset = new Date(time).getTimezoneOffset()) {
    const localTime = new Date(time - zoneOffset * 60000);
    const stamp = localTime.toISOString().slice(0, 19).replace(/[-T:]/g, '');
    return 'Pasted image ' + stamp + '.' + ext;
  }

  async function decode(file) {
    const image = new Image();
    const url = URL.createObjectURL(file);
    try {
      image.src = url;
      await image.decode();
      return image;
    } catch (error) {
      const signature = new TextDecoder().decode(await file.slice(8, 12).arrayBuffer());
      if (!heicName.test(file.name || '') && !/hei[cf]/i.test(file.type) &&
          !['heic','heix','hevc','hevx','mif1','msf1'].includes(signature)) {
        throw new Error('This image could not be read. It may be damaged or in an unsupported format.');
      }
    } finally {
      URL.revokeObjectURL(url);
    }
    if (!decoder) {
      decoder = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'vendor/heic-decoder.js';
        script.onload = resolve;
        script.onerror = () => { decoder = null; reject(new Error('The converter for iPhone (HEIC) photos could not load. Reload the page and try again.')); };
        document.head.append(script);
      });
    }
    await decoder;
    return window.decodeVaultHeic(file);
  }

  // PNG stays PNG, so screenshots stay sharp; every other format becomes JPEG.
  const extension = file => file.type === 'image/png' || /\.png$/i.test(file.name || '') ? 'png' : 'jpg';

  async function compress(file) {
    if (!raster.test(file.type) && !/\.(?:jpe?g|png|webp|gif|avif|heic|heif)$/i.test(file.name || '')) {
      throw new Error('Choose a JPEG, PNG, WebP, GIF, AVIF, or HEIC image.');
    }
    const source = await decode(file);
    const canvas = document.createElement('canvas');
    try {
      const w = source.naturalWidth || source.width;
      const h = source.naturalHeight || source.height;
      if (!w || !h) throw new Error('This image could not be read. It may be damaged.');
      const scale = Math.min(1, 1600 / Math.max(w, h));
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      const png = extension(file) === 'png';
      if (!png) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      return await new Promise((resolve, reject) => canvas.toBlob(
        blob => blob ? resolve(blob) : reject(new Error('The image could not be resized. Try a different image.')),
        png ? 'image/png' : 'image/jpeg', 0.84));
    } finally {
      source.close?.();
      canvas.width = canvas.height = 1;
    }
  }

  // Persist the chosen path before sending. If a response is lost, a retry can
  // distinguish its own completed upload from another photo with the same name.
  async function upload(vault, blob, folder, time, start = 0, remember = async () => {}, zoneOffset) {
    const extension = blob.type === 'image/png' ? 'png' : 'jpg';
    let digest;
    for (let offset = start; offset < start + 120; offset++) {
      const name = imageName(time + offset * 1000, extension, zoneOffset);
      const path = folder ? folder + '/' + name : name;
      await remember(offset);
      try {
        await vault.saveImage(path, blob);
      } catch (error) {
        if (error.status !== 409) throw error;
        const existing = await vault.readImage(path);
        if (existing.size !== blob.size) continue;
        digest ??= await checksum(blob);
        if (await checksum(existing) !== digest) continue;
      }
      return path;
    }
    throw Object.assign(new Error('Could not find a free name for this photo in the attachment folder. Try again in a minute.'), {status:409});
  }

  const checksum = async blob => vaultCommon.digest(await blob.arrayBuffer());

  function embed(path, paths) {
    const name = path.split('/').pop();
    const duplicates = paths.filter(p => p.split('/').pop().toLowerCase() === name.toLowerCase());
    return '![[' + (duplicates.length > 1 ? path : name) + ']]';
  }

  function desktop({mount, editorElement, current, insert, status = () => {}}) {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accepted; input.multiple = true; input.hidden = true;
    const attach = document.createElement('button');
    attach.type = 'button'; attach.textContent = 'Attach image';
    const tray = document.createElement('div');
    tray.className = 'photoTray'; tray.setAttribute('aria-label', 'New vault photos');
    mount.append(attach, input, tray);
    let visit = 0;
    let seen = null;
    let busy = null;
    let urls = [];
    const unchanged = (ctx, epoch) => {
      const now = current();
      return epoch === visit && ctx?.vault === now?.vault && ctx?.path === now?.path;
    };

    async function poll() {
      const ctx = current(), epoch = visit;
      if (!ctx?.path || !ctx.vault || busy === epoch) return;
      busy = epoch;
      try {
        const paths = await ctx.vault.listImages();
        if (!unchanged(ctx, epoch)) return;
        if (!seen) { seen = new Set(paths); return; }
        for (const path of paths) {
          if (seen.has(path) || placed.has(path)) continue;
          const blob = await ctx.vault.readImage(path);
          if (!unchanged(ctx, epoch)) return;
          const url = URL.createObjectURL(blob);
          urls.push(url);
          const photo = document.createElement('button');
          photo.type = 'button'; photo.title = 'Insert ' + path; photo.setAttribute('aria-label', photo.title);
          const thumb = document.createElement('img');
          thumb.src = url; thumb.alt = ''; photo.append(thumb);
          photo.onclick = () => {
            if (!unchanged(ctx, epoch)) return;
            insert(embed(path, paths)); photo.remove();
          };
          tray.append(photo); seen.add(path);
        }
      } catch {
        // Take the last known baseline if the laptop opens the note offline.
        // Photos uploaded by the phone during the outage appear on reconnect.
        if (!seen && unchanged(ctx, epoch) && ctx.vault.kind === 'github') {
          try {
            const previous = await ctx.vault.listImages({cached: true});
            if (unchanged(ctx, epoch)) seen = new Set(previous);
          } catch { /* A first visit may have no snapshot yet. */ }
        }
      } finally {
        if (busy === epoch) busy = null;
      }
    }

    // A pasted or attached image goes into the device's queue, and its embed goes
    // into the note at once, so writing continues while it uploads in the background.
    // The queue keeps trying until the vault accepts it.
    let place = null;
    const placed = new Set();
    async function where(ctx) {
      const [setting, inVault, queued] = await Promise.all([ctx.vault.attachmentSetting(),
        ctx.vault.listImages({cached: true}).catch(() => []), photoQueue.paths(ctx.vault.id)]);
      const paths = [...inVault, ...queued];
      return {folder: attachmentFolder(setting, ctx.path), paths, taken: new Set(paths.map(p => p.toLowerCase()))};
    }
    async function addFiles(files) {
      const ctx = current(), epoch = visit;
      if (!ctx?.path || !ctx.vault) return;
      try {
        const {folder, paths, taken} = await (place ||= where(ctx).catch(error => { place = null; throw error; }));
        if (!unchanged(ctx, epoch)) return;
        let time = Date.now(), markup = '';
        const chosen = files.map(file => {
          let path;
          do { const name = imageName(time, extension(file)); path = folder ? folder + '/' + name : name; time += 1000; }
          while (taken.has(path.toLowerCase()));
          taken.add(path.toLowerCase()); placed.add(path); paths.push(path);
          markup += embed(path, paths);
          return path;
        });
        insert(markup);
        for (let i = 0; i < files.length; i++) await photoQueue.add(ctx.vault.id, files[i], chosen[i]);
        void send(ctx.vault);
      } catch (error) { if (unchanged(ctx, epoch)) status(error.message || 'The image could not be added.'); }
    }
    let sending = false;
    async function send(vault) {
      if (sending) return;
      sending = true;
      try {
        const {pending, error} = await photoQueue.drain(vault, () => current()?.vault === vault);
        if (pending && error && current()?.vault === vault) status((pending === 1 ? '1 image is' : pending + ' images are') +
          ' saved on this device and will upload when the vault is reachable. ' + error.message);
      } catch { /* Tried again on the next check. */ }
      finally { sending = false; }
    }
    const paste = event => {
      const files = [...(event.clipboardData?.files || [])].filter(f => raster.test(f.type) || heicName.test(f.name));
      if (files.length && current()?.path) { event.preventDefault(); event.stopPropagation(); void addFiles(files); }
    };
    attach.onclick = () => input.click();
    input.onchange = () => { const files = [...input.files]; input.value = ''; void addFiles(files); };
    editorElement.addEventListener('paste', paste, true);
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void poll();
      if (current()?.vault) void send(current().vault);
    }, 15000);
    function clear() {
      visit++; seen = null; place = null; tray.replaceChildren();
      for (const url of urls) URL.revokeObjectURL(url);
      urls = [];
    }
    function noteOpened() {
      clear(); attach.disabled = !current()?.path;
      void poll();
      if (current()?.vault) void send(current().vault);
    }
    noteOpened();
    return {noteOpened, refresh: poll, dispose() {
      clear(); clearInterval(timer); editorElement.removeEventListener('paste', paste, true); mount.replaceChildren();
    }};
  }
  return {accepted, relative, attachmentFolder, imageName, extension, compress, upload, embed, desktop};
})();
