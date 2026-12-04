// Volatile view of the active vault, backed by its persistent snapshot and draft journal.
window.Notebook = class Notebook {
  constructor(session) {
    this.session = session;
    this.id = session.id;
    this.notes = new Map();
    this.drafts = new Map();
    this.conflicts = new Map();
    this.folders = [];
    this.pendingFolders = new Set();
    this.unreadable = [];
    // Per note: the revision last written to the device journal, and any write that failed.
    this.persisted = new Map();
    this.failed = new Map();
    this.journal = window.VaultJournal;
    this.persisting = Promise.resolve();
    this.synchronizing = Promise.resolve();
  }
  async load() {
    const [cache, drafts, folders] = await Promise.all([
      this.journal.get([this.id,'snapshot']), this.journal.list(this.id,'draft'),
      this.journal.list(this.id,'folder')
    ]);
    this.pendingFolders = new Set(folders);
    for (const draft of drafts) {
      this.drafts.set(draft.path,draft);
      this.persisted.set(draft.path,draft.revision);
    }
    if (cache) this.applySnapshot(cache);
    return !!cache;
  }
  applySnapshot(snapshot) {
    this.notes = new Map(snapshot.notes.map(note => [note.path,note]));
    this.unreadable = snapshot.unreadable || [];
    this.folders = [...new Set([...snapshot.folders,...this.pendingFolders])].sort();
    this.snapshot = snapshot;
  }
  // Resolves true if the vault changed. A slow listing must never replace a newer
  // successful save in memory or on disk.
  refresh() {
    return this.serialize(async () => {
      const snapshot = await this.session.list(this.snapshot);
      if (snapshot === this.snapshot) return false; // The adapter found nothing new.
      await this.journal.put([this.id,'snapshot'],snapshot);
      this.applySnapshot(snapshot);
      return true;
    });
  }
  serialize(operation) {
    this.synchronizing = this.synchronizing.catch(()=>{}).then(operation);
    return this.synchronizing;
  }
  paths() { return [...new Set([...this.notes.keys(),...this.drafts.keys()])]; }
  get(path) { return this.drafts.get(path) || this.notes.get(path); }
  get persistenceFailed() { return this.memoryOnly().length > 0; }
  // Drafts that exist only in this page: the device journal refused them and the
  // vault does not have them yet. Leaving the vault would lose these.
  memoryOnly() { return [...this.failed.keys()].filter(path => this.drafts.has(path)); }
  async persist(draft) {
    try {
      await this.journal.stage(this.id,draft,this.persisted.get(draft.path));
      this.persisted.set(draft.path,draft.revision);
      this.failed.delete(draft.path);
    } catch (error) {
      this.failed.set(draft.path,error);
      throw error;
    }
  }
  // `hold` keeps a draft on the device without sending it to the vault, for
  // example while its properties are not valid YAML.
  edit(path,text,version,hold) {
    const previous = this.drafts.get(path);
    const draft = {
      path,text,version:previous ? previous.version : version,
      revision:crypto.randomUUID(),writer:this.journal.writer
    };
    if (hold) draft.hold = hold;
    this.drafts.set(path,draft);
    // Write in edit order. Each write first retries other notes whose last write failed,
    // so a later success for one note cannot hide a lost edit in another.
    const write = async () => {
      let failure = await this.retryFailed(path);
      if (this.drafts.get(path) === draft) {
        try { await this.persist(draft); } catch (error) { failure ||= error; }
      }
      if (failure) throw failure;
    };
    this.persisting = this.persisting.then(write,write);
    return this.persisting;
  }
  // Retry device writes that failed earlier, in edit order. Returns the first error.
  async retryFailed(except) {
    let failure;
    for (const path of [...this.failed.keys()]) {
      const draft = this.drafts.get(path);
      if (!draft) this.failed.delete(path);
      else if (path !== except) {
        try { await this.persist(draft); } catch (error) { failure ||= error; }
      }
    }
    return failure;
  }
  async createFolder(path) {
    await this.journal.put([this.id,'folder',path],path);
    this.pendingFolders.add(path);
    this.folders = [...new Set([...this.folders,path])].sort();
  }
  async saveFolder(path) {
    try { await this.session.createFolder({path}); }
    catch (error) {
      if (error.status !== 409 || !(await this.session.list(this.snapshot)).folders.includes(path)) throw error;
    }
    await this.journal.folderSaved(this.id,path);
    this.pendingFolders.delete(path);
  }
  sync(path) {
    // One commit at a time, even when autosave and a manual retry coincide.
    const run = async () => {
      // A device-storage failure must not also stop the save to the vault.
      const retry = () => this.retryFailed();
      this.persisting = this.persisting.then(retry,retry);
      await this.persisting.catch(() => {});
      let failure;
      for (const folder of [...this.pendingFolders].sort()) {
        if (path && !path.startsWith(folder+'/')) continue;
        try { await this.saveFolder(folder); }
        catch (error) {
          failure ||= Object.assign(new Error('Could not create folder '+folder+'. '+error.message),
            {status:error.status,retryAt:error.retryAt,code:error.code});
        }
      }
      for (const key of path ? [path] : [...this.drafts.keys()]) {
        if (this.conflicts.has(key) || [...this.pendingFolders].some(folder=>key.startsWith(folder+'/'))) continue;
        try { await this.saveDraft(key); }
        catch (error) {
          failure ||= error;
          if (error instanceof TypeError || [401,403,429].includes(error.status)) break;
        }
      }
      if (failure) throw failure;
    };
    return this.serialize(run);
  }
  async saveDraft(path) {
    const draft = this.drafts.get(path);
    if (!draft) return;
    if (draft.hold) throw new Error(draft.hold);
    let saved;
    try { saved = await this.session.save({path,text:draft.text,version:draft.version}); }
    catch (error) {
      if (error.status !== 409) throw error;
      let current = error.current;
      if (current === undefined) {
        current = (await this.session.list(this.snapshot)).notes.find(note=>note.path===path) || null;
      }
      if (current?.text === draft.text) saved = current; // Previous write succeeded, receipt was lost.
      else { this.conflicts.set(path,current); return; }
    }
    await this.persisting.catch(() => {});
    try { await this.journal.accepted(this.id,draft,saved); }
    catch { /* The vault has the text. A stale device draft resolves as already saved. */ }
    this.notes.set(path,saved);
    const latest = this.drafts.get(path);
    if (latest?.revision === draft.revision) {
      this.drafts.delete(path);
      this.failed.delete(path); // The vault now holds this text.
    } else if (latest) latest.version = saved.version;
  }
  async dismissDraft(path) {
    const draft = this.drafts.get(path);
    if (draft) await this.journal.discard(this.id,draft,this.conflicts.get(path));
    this.drafts.delete(path);
    if (this.conflicts.has(path)) {
      const current = this.conflicts.get(path);
      if (current) this.notes.set(path,current); else this.notes.delete(path);
      this.conflicts.delete(path);
    }
  }
};
