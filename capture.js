(() => {
  const el = id => document.getElementById(id);
  const key = 'spielvault.camera.destination';
  let current, stream, running = false, timer, retry = 2000;
  let generation = 0, flushAgain = false;
  let chosenNote = null, noteTimer;
  const status = message => { el('cameraStatus').textContent = message; };
  const countLabel = n => n === 1 ? '1 photo' : n + ' photos';

  function stopCamera() {
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    el('live').srcObject = null;
    delete el('live').dataset.ready;
  }
  async function startCamera() {
    stopCamera();
    if (!current || !navigator.mediaDevices?.getUserMedia || document.hidden) return;
    const epoch = generation;
    try {
      const candidate = await navigator.mediaDevices.getUserMedia({
        audio: false, video: {facingMode: {ideal:'environment'}, width: {ideal:2560}, height: {ideal:1920}}
      });
      if (generation !== epoch || document.hidden) { candidate.getTracks().forEach(t => t.stop()); return; }
      stream = candidate;
      el('live').srcObject = stream;
      await el('live').play();
      el('live').dataset.ready = 'true';
    } catch {
      if (generation === epoch) stopCamera();
      // The shutter opens the native camera picker when live preview is unavailable.
    }
  }

  async function flush() {
    clearTimeout(timer);
    const vault = current;
    if (!vault) return;
    if (vault.awaitingAccess) {
      try {
        const pending = await photoQueue.count(vault.id);
        if (current === vault) status((pending ? countLabel(pending) + ' on this device. ' : '') + 'Reconnect to upload photos.');
      } catch (error) { if (current === vault) status(error.message); }
      return;
    }
    if (running) { flushAgain = true; return; }
    running = true;
    try {
      const {pending, error} = await photoQueue.drain(vault, () => current === vault);
      if (current !== vault) return;
      if (pending) {
        if (error?.code === 'GITHUB_RECONNECT') {
          // Keep shooting for the same destination while access is renewed.
          current = {id:vault.id, name:vault.name, kind:'github', awaitingAccess:true};
          el('change').textContent = 'Reconnect for uploads';
          status(countLabel(pending) + ' on this device. Reconnect to upload photos.');
          return;
        }
        status(countLabel(pending) + ' on this device. ' + (error?.message || 'Waiting to upload.'));
        timer = setTimeout(flush, Math.max(retry, (error?.retryAt || 0) - Date.now()));
        retry = Math.min(60000, retry * 2);
      } else {
        retry = 2000;
        status('Camera ready. Uploads are up to date.');
      }
    } catch (error) {
      if (current !== vault) return;
      status(error.message || 'Waiting to upload.');
      timer = setTimeout(flush, retry); retry = Math.min(60000, retry * 2);
    } finally {
      running = false;
      if ((flushAgain || vault !== current) && current) { flushAgain = false; void flush(); }
    }
  }

  async function queue(files, vault) {
    if (!vault) return;
    for (const file of files) {
      try { await photoQueue.add(vault.id, file, undefined, el('noteChoice').hidden ? '' : el('note').value); }
      catch (error) {
        status('Photo could not be queued on this device. ' + error.message);
        return;
      }
    }
    if (vault !== current) return;
    status(countLabel(await photoQueue.count(vault.id)) + ' queued on this device.');
    void flush();
  }
  // When Obsidian keeps attachments next to the current note, photos go with the
  // note saved most recently, from any device. One tap on the list picks another.
  async function showNotes() {
    clearTimeout(noteTimer);
    const vault = current;
    if (!vault?.recentNotes || vault.awaitingAccess || document.hidden) return;
    noteTimer = setTimeout(showNotes, 120000);
    try {
      if (!vaultMedia.relative(await vault.attachmentSetting())) { el('noteChoice').hidden = true; return; }
      const notes = await vault.recentNotes();
      if (vault !== current) return;
      const select = el('note');
      if (chosenNote !== null && chosenNote !== '' && !notes.includes(chosenNote)) notes.push(chosenNote);
      select.replaceChildren(...notes.map(path => new Option(path.split('/').pop().replace(/\.md$/i, ''), path)),
        new Option('No note (Attachments folder)', ''));
      for (const option of select.options) if (option.value) option.title = option.value;
      select.value = chosenNote ?? notes[0] ?? '';
      el('noteChoice').hidden = false;
    } catch { /* Keep the last list; photos still queue. */ }
  }
  el('note').onchange = () => { chosenNote = el('note').value; };

  function activate(vault) {
    generation++;
    current = vault;
    chosenNote = null; el('noteChoice').hidden = true;
    try { localStorage.setItem(key, vault.id); } catch { /* Manual reconnect remains available. */ }
    el('destination').textContent = vault.name;
    el('change').textContent = vault.awaitingAccess ? 'Reconnect for uploads' : 'Change vault';
    el('forget').hidden = vault.kind !== 'github';
    el('connect').hidden = true; el('camera').hidden = false;
    status('');
    void startCamera(); void flush(); void showNotes();
  }

  function tokenLink() {
    el('tokenSetup').href = githubLogin.tokenUrl(el('repository').value);
  }
  el('repository').addEventListener('input', tokenLink);
  tokenLink();
  el('connect').onsubmit = async event => {
    event.preventDefault();
    const button = el('connect').querySelector('[type=submit]');
    const attempt = ++generation;
    const token = el('token').value.trim(), repository = el('repository').value.trim();
    el('token').value = '';
    button.disabled = el('demo').disabled = true; status('Opening private repository…');
    try {
      const session = await githubLogin.connect({repository, token, remember:el('remember').checked});
      if (generation === attempt) activate(session);
    } catch (error) { status(error.message || 'Could not open repository.'); }
    finally { button.disabled = el('demo').disabled = false; }
  };
  el('demo').onclick = async () => {
    try { activate(await sampleVault.open()); }
    catch (error) { status(error.message || 'Could not open sample vault.'); }
  };
  function closeCamera() {
    if (current?.kind === 'github') el('repository').value = current.name;
    tokenLink(); el('token').value = ''; el('remember').checked = false;
    generation++; current = null; clearTimeout(timer); clearTimeout(noteTimer);
    stopCamera();
    try { localStorage.removeItem(key); } catch { /* No saved preference. */ }
    el('connect').hidden = false; el('camera').hidden = true;
    status('Photos waiting to upload stay on this phone. They go to their original repository once you reconnect it.');
  }
  el('change').onclick = closeCamera;
  el('forget').onclick = async () => {
    const vault = current;
    if (!vault || vault.kind !== 'github') return;
    closeCamera();
    const submit = el('connect').querySelector('[type=submit]');
    submit.disabled = true;
    try {
      await githubLogin.forget(vault.id);
      const pending = await photoQueue.count(vault.id);
      status(pending ? 'Access forgotten. Reconnect ' + vault.name + ' to upload ' + countLabel(pending) + '.'
        : 'Access forgotten on this device.');
    } catch (error) { status(error.message || 'Could not forget this connection.'); }
    finally { submit.disabled = false; }
  };

  el('shutter').onclick = () => {
    const vault = current, live = el('live');
    if (!stream || !live.videoWidth) { el('nativeCamera').click(); return; }
    const canvas = document.createElement('canvas');
    canvas.width = live.videoWidth; canvas.height = live.videoHeight;
    canvas.getContext('2d').drawImage(live, 0, 0);
    canvas.toBlob(blob => {
      if (blob) void queue([blob], vault);
      else status('Could not take the photo. Try again.');
      canvas.width = canvas.height = 1;
    }, 'image/jpeg', 0.94);
  };
  el('choose').onclick = () => el('library').click();
  for (const id of ['nativeCamera','library']) {
    const input = el(id);
    input.onchange = () => { const files = [...input.files]; input.value = ''; void queue(files,current); };
  }
  window.addEventListener('online', () => { retry = 2000; void flush(); });
  window.addEventListener('pagehide', stopCamera);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCamera();
    else if (current) { void startCamera(); void flush(); void showNotes(); }
  });

  async function restore() {
    let id;
    try { id = localStorage.getItem(key); } catch { /* First session. */ }
    if (!id) return;
    const epoch = generation;
    try {
      const session = id === 'sample:v1' ? await sampleVault.open() : await githubLogin.restore(id);
      if (epoch === generation) activate(session);
    }
    catch (error) {
      if (generation !== epoch) return;
      // After a page-only connection expires, keep the camera available offline for
      // this previously verified repository. Reconnecting is required before any
      // queued bytes can leave the device.
      const repository = /^github:([^#]+)#/.exec(id)?.[1];
      if (repository && error.code === 'GITHUB_RECONNECT') {
        activate({id, name:repository, kind:'github', awaitingAccess:true});
        return;
      }
      if (repository) { el('repository').value = repository; tokenLink(); }
      const pending = await photoQueue.count(id).catch(() => 0);
      if (generation === epoch) status(pending
        ? 'Reconnect this repository to upload ' + countLabel(pending) + ' saved on this device.'
        : 'Reconnect this repository to open the camera.');
    }
  }
  void restore();
})();
