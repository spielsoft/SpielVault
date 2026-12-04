// The sample uses the same editor/storage contract and stays in this browser.
window.sampleVault = (() => {
  const id = 'sample:v1';
  const stateKey = [id, 'sample-files'];
  const journal = window.VaultJournal;
  const initial = {
    folders:['Workshop', 'Workshop/Day one', 'Projects', 'Templates'],
    notes:[
      {path:'Workshop/Day one/Morning session.md', text:'# Morning session\n\nCompare the two estimates of $\\Delta E$.\n\n- [ ] Repeat the reference measurement\n- [ ] Record the uncertainty\n\nSee [[Calibration sketch]].\n', version:'initial-session'},
      {path:'Projects/Calibration sketch.md', text:'# Calibration sketch\n\nMeasure a reference before and after each run.\n\n| Run | Signal |\n| --- | --- |\n| A | 1.03 |\n| B | 1.01 |\n', version:'initial-calibration'},
      {path:'Templates/Meeting.md', text:'---\ndate: {{date}}\n---\n# {{title}}\n\n## Attendees\n\n## Notes\n', version:'initial-template'},
      {path:'Quick notes.md', text:'Type here to try the editor. Use [[Morning session]] to open the workshop notes.\n', version:'initial-quick'}
    ]
  };
  const conflict = (message, current = null) => window.vaultCommon.stale(message, current);
  async function modify(change) {
    let value, failure;
    await journal.transact('readwrite', store => {
      const read = store.get(stateKey);
      read.onsuccess = () => {
        const data = read.result || structuredClone(initial);
        try { value = change(data); store.put(data,stateKey); }
        catch (error) { failure = error; }
      };
    });
    if (failure) throw failure;
    return value;
  }
  const session = {
    id, kind:'sample', name:'Sample vault',
    list:async () => (await journal.get(stateKey)) || structuredClone(initial),
    save:({path,text,version}) => modify(data => {
      const index = data.notes.findIndex(n => n.path === path);
      const old = data.notes[index];
      if ((old?.version ?? null) !== version) throw conflict('The sample note changed.',old);
      const note = {path,text,version:crypto.randomUUID(),saved:Date.now()};
      if (index < 0) data.notes.push(note); else data.notes[index] = note;
      return note;
    }),
    createFolder:({path}) => modify(data => {
      if (data.folders.includes(path)) throw conflict('A folder with this name already exists.');
      data.folders.push(path);
    }),
    recentNotes:async (limit = 8) => (await session.list()).notes.filter(n => n.saved)
      .sort((a,b) => b.saved - a.saved).slice(0,limit).map(n => n.path),
    attachmentSetting:async () => 'Attachments',
    newNoteSetting:async () => ({location:'root', folder:''}),
    strictLineBreaks:async () => false,
    templateSettings:async () => ({folder:'Templates', dateFormat:'YYYY-MM-DD', timeFormat:'HH:mm'}),
    listImages:async () => (await journal.list(id,'image')).map(item => item.path),
    readImage:async path => (await journal.get([id,'image',path]))?.blob,
    async saveImage(path,blob) {
      try { await journal.transact('readwrite',store=>store.add({path,blob},[id,'image',path])); }
      catch (error) { if (error.name === 'ConstraintError') throw conflict('A file with this name already exists.'); throw error; }
      return path;
    }
  };
  return {open:async()=>session, restore:async()=>session, forget:async()=>{}};
})();
