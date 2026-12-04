'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const editor = $('editor');
  const titleOf = path => path.split('/').pop().replace(/\.md$/i, '');
  const sameTitle = title => path => titleOf(path).toLowerCase() === title.toLowerCase();
  const folderOf = path => path.split('/').slice(0,-1).join('/');
  const sorted = values => [...values].sort((a,b) => a.localeCompare(b));
  let book, rich, media;
  let writing = 0, opening = 0;
  const expanded = new Set();
  let shownFolder = '', note = null, storage = null;
  let timer, retryTimer, creating = 'note', contextFolder = '', reading = false, refreshing = false;
  let matches = [], selection = 0, linkStart = -1, prefix = '', newline = '\n';
  let front = {prefix:'', yaml:''}, nameEdited = false, templates = null;
  let found = [], highlighted = 0;
  // Every edit reaches the device at once. The vault gets it within this time of the
  // first unsaved edit. GitHub waits a minute, because GitHub allows an account about
  // 500 writes an hour and each save takes three; consecutive saves still become one commit.
  const saveWithin = () => storage?.kind === 'github' ? 60000 : 1300;
  function cancelSave() { clearTimeout(timer); timer = null; }
  // Dates in Obsidian's (Moment.js) notation, for the tokens people use in templates.
  // Text in [brackets] is kept as written.
  function formatDate(date, format) {
    const two = n => String(n).padStart(2,'0');
    const tokens = {YYYY:date.getFullYear(), YY:two(date.getFullYear() % 100), MM:two(date.getMonth()+1), M:date.getMonth()+1,
      DD:two(date.getDate()), D:date.getDate(), HH:two(date.getHours()), H:date.getHours(), mm:two(date.getMinutes()), ss:two(date.getSeconds())};
    return format.replace(/\[([^\]]*)\]|YYYY|YY|MM|M|DD|D|HH|H|mm|ss/g, (token, literal) => literal ?? String(tokens[token]));
  }
  const today = () => formatDate(new Date(),'YYYY-MM-DD');
  // Fill a template as Obsidian's core Templates plugin does.
  function fillTemplate(text, title) {
    const now = new Date();
    return text.replace(/{{\s*(date|time|title)\s*(?::([^}]*))?}}/gi, (whole, name, format) => {
      name = name.toLowerCase();
      if (name === 'title') return title;
      return formatDate(now, format?.trim() || (name === 'date' ? templates.dateFormat : templates.timeFormat));
    });
  }
  const templateNotes = () => templates ? sorted(book.paths().filter(path => path.startsWith(templates.folder + '/'))) : [];

  function element(tag, value, cls) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (cls) node.className = cls;
    return node;
  }
  function button(value, cls, action) {
    const node = element('button', value, cls);
    node.type = 'button'; node.onclick = action;
    return node;
  }
  function status(message) { $('status').textContent = message; }
  function lockDialog(dialog) {
    const controls = [...dialog.querySelectorAll('button,input,select')].filter(node => !node.disabled);
    const preventClose = event => event.preventDefault();
    controls.forEach(node => { node.disabled = true; });
    dialog.addEventListener('cancel',preventClose);
    return () => {
      dialog.removeEventListener('cancel',preventClose);
      controls.forEach(node => { node.disabled = false; });
    };
  }
  function showNotes() {
    const query = $('search').value.trim().toLowerCase();
    const named = path => titleOf(path).toLowerCase().includes(query);
    const visible = sorted(book?.paths() || []).filter(path => query
      ? (path + '\n' + book.get(path).text).toLowerCase().includes(query)
      : !shownFolder || path.startsWith(shownFolder + '/'));
    // Notes whose names match come first, as in Obsidian's quick switcher.
    if (query) visible.sort((a,b) => named(b) - named(a));
    found = query ? visible : [];
    highlighted = Math.min(highlighted, Math.max(0, found.length - 1));
    $('listTitle').textContent = query ? 'Search results' : shownFolder.split('/').pop() || 'All notes';
    $('count').textContent = String(visible.length);
    $('list').replaceChildren();
    for (const [i, path] of visible.entries()) {
      const item = button('', 'item' + (note?.path === path ? ' selected' : '') + (query && i === highlighted ? ' highlighted' : ''),
        () => query ? openMatch(path,query) : (tuck(), choose(path)));
      item.append(element('strong',titleOf(path)),element('small',folderOf(path) || 'Vault folder'));
      if (query) {
        const snippet = matchingLine(book.get(path).text,query);
        if (snippet) item.append(snippet);
      }
      $('list').append(item);
    }
    if (!visible.length) $('list').append(element('p',query ? 'No matching notes' : 'No notes', 'hint'));
  }
  // The line where a search term first appears, shortened around the match.
  function matchingLine(text, query) {
    const at = text.toLowerCase().indexOf(query);
    if (at < 0) return null;
    const start = text.lastIndexOf('\n',at) + 1, end = (text.indexOf('\n',at) + 1 || text.length + 1) - 1;
    const from = Math.max(start, at - 50), to = Math.min(end, at + query.length + 70);
    const line = element('span',undefined,'snippet');
    line.append((from > start ? '…' : '') + text.slice(from,at), element('mark',text.slice(at,at + query.length)),
      text.slice(at + query.length,to).replace(/\r$/,'') + (to < end ? '…' : ''));
    return line;
  }
  // Side panels: hidden by a toolbar button, as Obsidian's sidebar toggles do.
  // A narrow screen starts with them hidden, and hides them again once a note is chosen.
  const narrow = window.matchMedia?.('(max-width: 750px)');
  function showPanels(visible) {
    document.body.classList.toggle('panels-hidden', !visible);
    $('panels').setAttribute('aria-pressed', String(!visible));
    $('panels').setAttribute('aria-label', visible ? 'Hide side panels' : 'Show side panels');
  }
  function remember(visible) {
    try { localStorage.setItem('spielvault-panels', visible ? 'shown' : 'hidden'); } catch { /* Not essential. */ }
  }
  let stored = null;
  try { stored = localStorage.getItem('spielvault-panels'); } catch { /* Not essential. */ }
  showPanels(narrow?.matches ? false : stored !== 'hidden');
  $('panels').onclick = () => {
    const visible = document.body.classList.contains('panels-hidden');
    showPanels(visible);
    if (!narrow?.matches) remember(visible);
  };
  const tuck = () => { if (narrow?.matches) showPanels(false); };
  // A note found by its name opens where you left it; one found by its text
  // opens at the first match.
  async function openMatch(path, query) {
    tuck();
    await choose(path);
    if (note?.path !== path) return;
    setRead(false);
    const at = titleOf(path).toLowerCase().includes(query) ? -1 : editor.value.toLowerCase().indexOf(query);
    if (at >= 0) rich.reveal(at, at + query.length); else rich.focus();
  }
  function chooseFolder(path) {
    shownFolder = path; $('search').value = ''; showTree(); showNotes();
  }
  function folderMenu(path) {
    contextFolder = path;
    $('folderTitle').textContent = path.split('/').pop();
    $('folderDialog').showModal();
  }
  function showTree() {
    $('tree').replaceChildren();
    $('allNotes').classList.toggle('selected', !shownFolder && !$('search').value);
    const folders = sorted(book?.folders || []);
    function add(parent, container) {
      for (const path of folders.filter(f => folderOf(f) === parent)) {
        const name = path.split('/').pop();
        const row = element('div',undefined,'row' + (shownFolder === path ? ' selected' : ''));
        const hasChildren = folders.some(f => folderOf(f) === path);
        const toggle = button(hasChildren ? (expanded.has(path) ? '▾' : '▸') : '·','expand',() => {
          if (expanded.has(path)) expanded.delete(path); else expanded.add(path);
          showTree();
        });
        toggle.disabled = !hasChildren; toggle.setAttribute('aria-label','Expand or collapse ' + name);
        if (hasChildren) toggle.setAttribute('aria-expanded',String(expanded.has(path)));
        const plus = button('+','plus',() => folderMenu(path));
        plus.setAttribute('aria-label','Add under ' + path);
        row.append(toggle,button(name,'folder',() => chooseFolder(path)),plus);
        row.oncontextmenu = event => { event.preventDefault(); folderMenu(path); };
        container.append(row);
        if (expanded.has(path)) {
          const children = element('div',undefined,'children'); container.append(children); add(path,children);
        }
      }
    }
    add('',$('tree'));
  }
  function hideMatches() {
    matches = []; $('suggestions').hidden = true;
  }
  // Frontmatter (Obsidian properties) is edited as YAML in its own panel. Unchanged
  // properties are written back byte for byte, including line endings.
  function splitFrontmatter(text) {
    const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
    const lines = text.slice(bom.length).split('\n');
    const clean = line => line.replace(/\r$/,'').replace(/[ \t]+$/,'');
    if (clean(lines[0]) !== '---') return {prefix:bom, yaml:'', bom};
    const close = lines.findIndex((line,i) => i > 0 && (clean(line) === '---' || clean(line) === '...'));
    if (close < 0) return {prefix:bom, yaml:'', bom};
    const raw = lines.slice(1,close);
    return {bom, exists:true,
      prefix:bom + lines.slice(0,close+1).join('\n') + (close + 1 < lines.length ? '\n' : ''),
      open:lines[0] + '\n', closing:lines[close] + (close + 1 < lines.length ? '\n' : ''),
      yaml:raw.map(line => line.replace(/\r$/,'')).join('\n')};
  }
  // Rebuild the frontmatter from edited YAML, using the frontmatter's own line
  // ending. Nothing is trimmed, since a trailing blank line can belong to a value.
  function buildPrefix(yaml) {
    if (yaml === front.yaml) return front.prefix;
    if (!yaml.trim()) return front.bom;
    const eol = (front.exists ? front.open.endsWith('\r\n') : newline === '\r\n') ? '\r\n' : '\n';
    const lines = yaml.split('\n').map(line => line + eol).join('');
    return front.bom + (front.open || '---' + eol) + lines + (front.closing || '---' + eol);
  }
  // Check properties whenever they differ from the version saved in the vault, so a
  // reopened or recopied draft with invalid properties stays held.
  function propertiesHold() {
    const saved = note && book.notes.get(note.path);
    if (saved && prefix === splitFrontmatter(saved.text).prefix) return '';
    return holdFor($('frontmatter').value);
  }
  function holdFor(yaml) {
    const problem = window.SpielEditor.checkProperties(yaml.replace(/\r/g,''));
    return problem ? 'Kept on this device until the properties are fixed. ' + problem : '';
  }
  function propertiesSummary(yaml) {
    const date = /^(?:date|created):[ \t]*(.+)$/m.exec(yaml)?.[1]?.trim();
    return 'Properties' + (date ? ' · ' + date : '');
  }
  // As in Obsidian, a note without properties shows no panel, only a way to add one.
  function showProperties() {
    const none = !front.exists && !front.yaml;
    $('properties').hidden = !note || none;
    $('addProperties').hidden = !note || !none;
    $('frontmatter').value = front.yaml;
    $('propertiesSummary').textContent = propertiesSummary(front.yaml);
  }
  // Back and Forward, as in Obsidian. Each recently visited note keeps its cursor,
  // scroll position and undo history, so returning puts you where you stopped.
  const back = [], ahead = [], places = new Map();
  let stepping = false;
  function showSteps() { $('back').disabled = !back.length; $('forward').disabled = !ahead.length; }
  async function step(from, to) {
    while (from.length && !book?.get(from.at(-1))) from.pop(); // Skip notes deleted since.
    const path = from.pop();
    if (!path) return showSteps();
    stepping = true;
    try { if (note) to.push(note.path); await choose(path); }
    finally { stepping = false; showSteps(); }
    // The note reopens with its cursor where it was; take the keyboard there too.
    if (note?.path === path) rich.focus();
  }
  function leave(next) {
    if (!note || next?.path === note.path) return;
    places.delete(note.path); places.set(note.path,rich.snapshot());
    if (places.size > 30) places.delete(places.keys().next().value);
    if (next && !stepping) { back.push(note.path); ahead.length = 0; }
  }
  function displayNote(value, {keepView = false} = {}) {
    const reload = keepView && value && note?.path === value.path;
    if (!reload) { cancelSave(); leave(value); }
    note = value;
    // Keep the original frontmatter bytes, including its line endings, outside the body editor.
    const original = note?.text || '';
    front = splitFrontmatter(original);
    prefix = front.prefix;
    newline = original.includes('\r\n') ? '\r\n' : '\n';
    const body = original.slice(prefix.length).replace(/\r\n/g,'\n');
    showProperties();
    if (reload) {
      rich.replaceText(body);
      if (reading) rich.renderRead($('preview'),editor.value);
      report(); showNotes();
      return;
    }
    reading = false; hideMatches(); $('conflict').hidden = true;
    $('title').textContent = note ? titleOf(note.path) : 'Choose a note';
    $('empty').hidden = !!note;
    $('empty').textContent = 'Select a note or create one in the sidebar.';
    $('breadcrumb').textContent = note ? folderOf(note.path) || 'Vault folder' : 'Editor';
    const place = note && places.get(note.path);
    if (!place || !rich.restore(place,body)) rich.setText(body);
    showSteps();
    $('edit').disabled = $('read').disabled = !note;
    setRead(false);
    report(); showNotes(); media.noteOpened();
    if (value) VaultJournal.put([book.id,'selected'],value.path).catch(error=>status(error.message));
  }
  function bodyText() {
    const body = editor.value.replaceAll('\n',newline);
    const separator = body && prefix.length > 1 && !prefix.endsWith('\n') ? newline : '';
    return prefix + separator + body;
  }
  $('addProperties').onclick = () => {
    $('addProperties').hidden = true; $('properties').hidden = false; $('properties').open = true;
    $('frontmatter').focus();
  };
  $('frontmatter').addEventListener('input',() => {
    const yaml = $('frontmatter').value.replace(/\r/g,'');
    prefix = buildPrefix(yaml);
    $('propertiesSummary').textContent = propertiesSummary(yaml);
    changed();
  });
  // An internal link names a note, optionally followed by #Heading or #^block.
  // A link with only the fragment refers to the open note.
  // A standard Markdown link's path is first read relative to the note it is in.
  function resolveLink(target, {relative = false} = {}) {
    const hash = target.indexOf('#');
    const name = (hash < 0 ? target : target.slice(0,hash)).trim();
    const fragment = hash < 0 ? '' : target.slice(hash + 1).trim();
    if (!name) return {path:note?.path, fragment};
    const path = name.replace(/\.md$/i,'') + '.md';
    if (relative && note) {
      const parts = [];
      for (const part of (folderOf(note.path) + '/' + path).split('/')) {
        if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part);
      }
      if (book.get(parts.join('/'))) return {path:parts.join('/'), fragment};
    }
    if (book.get(path)) return {path, fragment};
    const candidates = book.paths().filter(sameTitle(titleOf(path)));
    return {path:candidates.find(p => folderOf(p) === folderOf(note?.path || '')) || candidates[0], fragment};
  }
  // The lines of a note outside code examples, with their offsets.
  function proseLines(body) {
    let offset = 0, fence = null;
    const lines = [];
    for (const line of body.split('\n')) {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      const inCode = fence !== null || marker !== undefined || /^(?: {4}|\t)/.test(line);
      if (fence === null && marker) fence = marker;
      else if (fence !== null && marker && marker[0] === fence[0] && marker.length >= fence.length &&
        !line.trim().slice(marker.length)) fence = null;
      if (!inCode) lines.push({line, offset});
      offset += line.length + 1;
    }
    return lines;
  }
  const headingOf = line => /^#{1,6}\s+(.*?)(?:\s+#+)?\s*$/.exec(line)?.[1].trim();
  // Find a heading or block ID outside code examples.
  function locate(body, fragment) {
    const lines = proseLines(body);
    if (fragment.startsWith('^')) {
      const id = fragment.slice(1);
      const hit = lines.find(({line}) => line.trimEnd() === '^' + id || line.trimEnd().endsWith(' ^' + id));
      return hit ? hit.offset : -1;
    }
    // For [[Note#A#B]], Obsidian's nested form, look for the last heading named.
    const heading = fragment.split('#').pop().trim().toLowerCase();
    const hit = lines.find(({line}) => headingOf(line)?.toLowerCase() === heading);
    return hit ? hit.offset : -1;
  }
  async function follow(target, options) {
    if (!book) return;
    const {path, fragment} = resolveLink(target, options);
    if (!path) {
      // As in Obsidian, following a link to a note that does not exist yet creates it.
      const name = target.split('#')[0].trim().replace(/\.md$/i,'');
      if (!name) return;
      const folder = book.folders.includes(folderOf(name)) ? folderOf(name) : await newNoteFolder();
      openCreate('note',folder,name.split('/').pop());
      return;
    }
    await choose(path);
    if (note?.path !== path) return;
    if (!fragment) { setRead(false); rich.focus(); return; }
    const position = locate(editor.value, fragment);
    if (position < 0) {
      await book.synchronizing.catch(()=>{}); // Let the previous note's save report first.
      status('No ' + (fragment.startsWith('^') ? 'block' : 'heading') + ' matches #' + fragment + ' in this note.');
      return;
    }
    // A heading opens at the top of the view, as in Obsidian.
    setRead(false); rich.reveal(position, position, {top:true});
  }
  function setRead(value) {
    reading = value; hideMatches();
    rich.setVisible(!!note && !reading);
    $('preview').hidden = !note || !reading;
    $('read').setAttribute('aria-pressed',String(reading));
    $('edit').setAttribute('aria-pressed',String(!reading));
    if (reading) rich.renderRead($('preview'),editor.value);
  }
  function showDestination() {
    if (!storage) { $('destination').textContent = ''; return; }
    const kind = {sample:'Browser',local:'Folder',github:'GitHub'}[storage.kind];
    const caveat = storage.offline ? ' (offline copy)'
      : storage.kind === 'github' && !storage.writeConfirmed ? ' (saving not yet confirmed)' : '';
    $('destination').textContent = storage.name + ' · ' + kind + caveat;
  }
  function report() {
    const hasDraft = !!note && book.drafts.has(note.path);
    const conflict = !!note && book.conflicts.has(note.path);
    const unstored = !!note && book.failed.get(note.path);
    $('conflict').hidden = !conflict;
    $('save').disabled = !hasDraft || conflict;
    showDestination();
    let message = '';
    if (conflict) $('otherVersion').textContent = book.conflicts.get(note.path)?.text ?? 'The original note was deleted.';
    if (unstored && hasDraft) message = (conflict ? 'Conflict · ' : '') + 'Not saved on this device · ' + unstored.message;
    else if (conflict) message = 'Conflict · your draft is saved on this device';
    else if (hasDraft && book.drafts.get(note.path).hold) message = 'Draft saved on this device · ' + book.drafts.get(note.path).hold;
    else if (book?.syncError) message = 'Saved on this device only · ' + book.syncError;
    else if (hasDraft) message = 'Draft saved on this device';
    else if (note) message = storage.kind === 'github' ? 'Saved to GitHub' : storage.kind === 'local' ? 'Saved to folder' : 'Saved in sample vault';
    if (book?.unreadable.length) {
      message += (message ? ' · ' : '') + 'Hidden because they are not UTF-8 text: ' + book.unreadable.join(', ');
    }
    status(message);
  }
  async function sync(target=book,path) {
    if (!target) return;
    if (!path && target === book) cancelSave();
    try {
      await target.sync(path);
      target.syncError = '';
    } catch (err) {
      target.syncError = err.message || 'Could not reach the vault.';
      if (err.retryAt && target === book) {
        clearTimeout(retryTimer);
        retryTimer = setTimeout(()=>sync(target), Math.max(1000, err.retryAt - Date.now() + 1000));
      }
    }
    if (book === target) {
      if (note && !book.conflicts.has(note.path)) note.version = book.get(note.path)?.version ?? note.version;
      report(); showNotes();
    }
  }
  async function choose(path) {
    if (!path || note?.path === path) return;
    try {
      await book.persisting.catch(()=>{});
      cancelSave();
      if (note) void sync(book,note.path);
      displayNote(book.get(path));
    } catch (error) { status('Could not store your draft on this device. ' + error.message); }
  }
  function changed() {
    if (!note) return;
    const target = book, path = note.path;
    writing++;
    $('save').disabled = false;
    status('Saving draft…');
    target.edit(path,bodyText(),note.version,propertiesHold()).catch(()=>{}).finally(()=>{
      writing--;
      if (target === book && path === note?.path) report();
    });
    if (!timer) timer = setTimeout(()=>sync(target), saveWithin());
    suggest();
  }
  // The shortest name that links to a note: its title, or its path when another
  // note has the same title.
  function linkName(path) {
    const title = titleOf(path);
    return book.paths().filter(sameTitle(title)).length > 1 ? path.replace(/\.md$/i,'') : title;
  }
  const aliasCache = new Map();
  function aliasesOf(path) {
    const text = book.get(path)?.text || '';
    const cached = aliasCache.get(path);
    if (cached?.text === text) return cached.aliases;
    const aliases = window.SpielEditor.aliases(splitFrontmatter(text).yaml);
    aliasCache.set(path,{text,aliases});
    return aliases;
  }
  // Suggest notes and aliases after [[, and a note's headings after [[Note#.
  function suggest() {
    const cursor = editor.selectionStart;
    const hit = editor.value.slice(0,cursor).match(/\[\[([^\n\[\]|]*)$/);
    if (!hit || editor.selectionEnd !== cursor || !book) { hideMatches(); return; }
    linkStart = cursor - hit[0].length;
    const query = hit[1], hash = query.indexOf('#');
    if (hash >= 0) {
      const name = query.slice(0,hash), wanted = query.slice(hash + 1).toLowerCase();
      const path = name.trim() ? resolveLink(name).path : note?.path;
      if (!path || wanted.startsWith('^')) { hideMatches(); return; }
      const body = path === note?.path ? editor.value : book.get(path).text;
      matches = proseLines(body).map(({line}) => headingOf(line)).filter(h => h && h.toLowerCase().includes(wanted))
        .slice(0,8).map(heading => ({label:heading, detail:name.trim() ? titleOf(path) : '', insert:name + '#' + heading}));
    } else {
      const wanted = query.toLowerCase(), ranked = [];
      for (const path of book.paths()) {
        const title = titleOf(path).toLowerCase(), label = path.replace(/\.md$/i,'');
        const rank = title.startsWith(wanted) ? 0 : title.includes(wanted) ? 1 : path.toLowerCase().includes(wanted) ? 3 : -1;
        if (rank >= 0) ranked.push({rank, label, detail:'', insert:linkName(path)});
        for (const alias of wanted ? aliasesOf(path) : []) {
          const found = alias.toLowerCase();
          const aliasRank = found.startsWith(wanted) ? 0 : found.includes(wanted) ? 2 : -1;
          if (aliasRank >= 0) ranked.push({rank:aliasRank, label:alias, detail:label, insert:linkName(path) + '|' + alias});
        }
      }
      matches = ranked.sort((a,b) => a.rank - b.rank || a.label.localeCompare(b.label)).slice(0,8);
    }
    selection = 0; drawSuggestions();
  }
  function drawSuggestions() {
    const box = $('suggestions');
    box.replaceChildren(); box.hidden = !matches.length;
    matches.forEach((match,i) => {
      const item = button(match.label, i === selection ? 'selected' : '',() => insertLink(i));
      if (match.detail) item.append(element('small',match.detail));
      box.append(item);
    });
    // Open the list beside the cursor, above it when there is no room below.
    const caret = matches.length && rich.caretCoords();
    if (!caret || !caret.bottom) { box.style.left = box.style.top = box.style.bottom = ''; return; }
    box.style.left = Math.max(8, Math.min(caret.left, innerWidth - box.offsetWidth - 8)) + 'px';
    const below = innerHeight - caret.bottom > Math.min(260, box.offsetHeight + 12);
    box.style.top = below ? caret.bottom + 4 + 'px' : '';
    box.style.bottom = below ? '' : innerHeight - caret.top + 4 + 'px';
  }
  function insertLink(i) {
    let end = editor.selectionStart;
    if (editor.value.slice(end,end+2) === ']]') end += 2;
    rich.replaceRange(linkStart,end,'[[' + matches[i].insert + ']]'); rich.focus();
  }
  editor.oninput = changed;
  editor.onkeydown = event => {
    if (!matches.length) return;
    if (event.key === 'Enter') {event.preventDefault(); insertLink(selection);}
    if (event.key === 'Escape') hideMatches();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault(); selection = (selection + (event.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length;
      drawSuggestions();
    }
  };
  editor.onclick = suggest;
  editor.addEventListener('selectionchange',()=>{ if (!reading && note) suggest(); });
  document.addEventListener('keydown', e => {
    const command = (e.metaKey || e.ctrlKey) && !e.shiftKey, key = e.key.toLowerCase();
    if (command && key === 's') {e.preventDefault(); void sync();}
    // Back and Forward: Cmd-[ and Cmd-], since Chrome keeps Obsidian's Cmd-Option-arrows
    // for switching tabs. The arrows still work where the browser allows them.
    const backward = command && (e.altKey ? e.key === 'ArrowLeft' : e.key === '[');
    const forward = command && (e.altKey ? e.key === 'ArrowRight' : e.key === ']');
    if (backward || forward) { e.preventDefault(); void (backward ? step(back,ahead) : step(ahead,back)); }
    // Cmd-E switches between editing and reading, as in Obsidian.
    if (command && !e.altKey && key === 'e' && note) {
      e.preventDefault();
      if (reading) { setRead(false); rich.focus(); } else setRead(true);
    }
    // Cmd-O finds a note by name: type, then Enter.
    if (command && !e.altKey && key === 'o' && book) {
      e.preventDefault(); showPanels(true); $('search').focus(); $('search').select();
    }
  });
  $('search').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!found.length) return;
      e.preventDefault();
      highlighted = (highlighted + (e.key === 'ArrowUp' ? -1 : 1) + found.length) % found.length;
      showNotes();
    } else if (e.key === 'Enter' && found.length) {
      e.preventDefault();
      void openMatch(found[highlighted], $('search').value.trim().toLowerCase());
    } else if (e.key === 'Escape' && $('search').value) {
      e.preventDefault();
      $('search').value = ''; showNotes(); showTree();
      if (note) rich.focus();
    }
  });
  // A mouse's side buttons.
  window.addEventListener('mouseup', e => {
    if (e.button === 3) { e.preventDefault(); void step(back,ahead); }
    if (e.button === 4) { e.preventDefault(); void step(ahead,back); }
  });
  $('back').onclick = () => step(back,ahead);
  $('forward').onclick = () => step(ahead,back);
  window.addEventListener('beforeunload', e => {
    if (writing || book?.persistenceFailed) {e.preventDefault(); e.returnValue = '';}
  });
  // Pick up notes that Obsidian, an agent or another device changed. An open note
  // without local edits is updated in place; one with local edits keeps the draft.
  // Obsidian's "Strict line breaks" can change while SpielVault is open; read it
  // again whenever the vault is checked, and redraw only Reading view.
  async function readLineBreaks(target) {
    try {
      const strict = await storage?.strictLineBreaks?.();
      if (book === target && typeof strict === 'boolean' && rich.setLineBreaks(strict) && reading && note) {
        rich.renderRead($('preview'),editor.value);
      }
    } catch { /* Unreadable settings keep the current behavior. */ }
  }
  async function refreshVault() {
    const target = book;
    if (!target || refreshing || storage?.offline) return;
    void readLineBreaks(target);
    refreshing = true;
    let changed;
    try { changed = await target.refresh(); }
    catch { return; /* Offline or unreachable. Saving reports its own errors. */ }
    finally { refreshing = false; }
    if (book !== target || !changed) return;
    showTree(); showNotes();
    if (note && !target.drafts.has(note.path) && !target.conflicts.has(note.path)) {
      const latest = target.get(note.path);
      if (!latest) {
        const gone = titleOf(note.path);
        displayNote(null);
        status(gone + ' was moved or deleted outside SpielVault.');
        return;
      }
      if (latest.version !== note.version) displayNote(latest,{keepView:true});
    }
    report();
  }
  window.addEventListener('online',async ()=>{ await sync(); void refreshVault(); });
  window.addEventListener('focus',()=>void refreshVault());
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) void sync(); else void refreshVault(); });
  setInterval(()=>{ if (!document.hidden) void refreshVault(); }, 60000);
  async function activate(session, generation) {
    const target = new Notebook(session);
    const cached = await target.load();
    if (!cached) await target.refresh();
    const selected = await VaultJournal.get([session.id,'selected']);
    if (generation !== opening) return;
    book = target; storage = session; templates = null; aliasCache.clear();
    rich.setLineBreaks(false);
    void readLineBreaks(target);
    session.templateSettings().then(found => { if (book === target) templates = found; }).catch(() => {});
    expanded.clear(); book.folders.filter(f => !f.includes('/')).forEach(f => expanded.add(f));
    note = null; back.length = ahead.length = 0; places.clear();
    shownFolder = ''; $('search').value = '';
    $('newNote').disabled = $('newFolder').disabled = false;
    $('disconnect').hidden = false;
    showTree();
    const paths = sorted(book.paths());
    const first = book.get(selected) || book.get(paths.find(path=>!path.includes('/')) || paths[0]);
    displayNote(first || null);
    await VaultJournal.put('lastVault',session.id);
    // Opened from the device's copy: catch up with the vault, then send unsaved work.
    void (async () => { if (cached) await refreshVault(); await sync(target); })();
  }
  const taken = path => [...book.paths(),...book.unreadable,...book.folders]
    .some(existing => existing.toLowerCase() === path.toLowerCase());
  const pathFor = (parent,name,isFolder) => (parent ? parent + '/' : '') + name +
    (!isFolder && !/\.md$/i.test(name) ? '.md' : '');
  // Suggest the first free name as Obsidian does: Untitled, Untitled 1, Untitled 2, ...
  function suggestName() {
    if (creating !== 'note' || nameEdited) return;
    let name = 'Untitled';
    for (let n = 1; taken(pathFor($('parentPath').value,name,false)); n++) name = 'Untitled ' + n;
    $('name').value = name;
  }
  // Obsidian's "Default location for new notes" (Settings → Files and links).
  async function newNoteFolder() {
    try {
      const {location, folder} = await storage.newNoteSetting();
      if (location === 'current') return folderOf(note?.path || '');
      if (location === 'folder' && book.folders.includes(folder)) return folder;
    } catch { /* Unreadable settings mean the default. */ }
    return '';
  }
  function openCreate(kind,parent,name = '') {
    creating = kind; nameEdited = !!name;
    $('createTitle').textContent = {note:'New note',folder:'New folder',copy:'Save draft as a copy'}[kind];
    $('parentPath').replaceChildren();
    for (const path of ['',...sorted(book.folders)]) {
      const opt = element('option',path || 'Vault folder'); opt.value = path; $('parentPath').append(opt);
    }
    $('parentPath').value = parent;
    const choices = kind === 'note' ? templateNotes() : [];
    $('templateLabel').hidden = !choices.length;
    // Every new note starts without a template, as in Obsidian.
    $('template').replaceChildren(element('option','None'));
    $('template').firstChild.value = '';
    for (const path of choices) {
      const opt = element('option',titleOf(path)); opt.value = path; $('template').append(opt);
    }
    $('name').value = kind === 'copy' ? titleOf(note.path) + ' (draft)' : name;
    suggestName();
    $('createError').textContent = ''; $('createDialog').showModal(); $('name').focus(); $('name').select();
  }
  $('name').addEventListener('input',()=>{ nameEdited = true; });
  $('parentPath').addEventListener('change',suggestName);
  $('createForm').onsubmit = async e => {
    e.preventDefault();
    const name = $('name').value.trim(), parent = $('parentPath').value;
    const isFolder = creating === 'folder', copy = creating === 'copy';
    let usedTemplate = false;
    const problem = window.vaultCommon.nameProblem(isFolder ? name : name.replace(/\.md$/i,''), isFolder);
    if (problem) { $('createError').textContent = problem; return; }
    const path = pathFor(parent,name,isFolder);
    const unlock = lockDialog($('createDialog'));
    try {
      await book.persisting.catch(()=>{});
      if (taken(path)) throw new Error('That name is already used in this folder.');
      if (isFolder) {
        await book.createFolder(path);
        if (parent) expanded.add(parent); chooseFolder(path);
      } else {
        // A new note starts from the chosen template, or else records its date.
        const template = !copy && !$('templateLabel').hidden && $('template').value && book.get($('template').value);
        usedTemplate = !!template;
        const text = copy ? bodyText() : template ? fillTemplate(template.text,titleOf(path))
          : '---\ndate: ' + today() + '\n---\n';
        // A copy replaces the original draft only once the copy is stored on the device.
        // (An error from retrying some other note does not mean the copy failed.)
        await book.edit(path,text,null,holdFor(copy ? $('frontmatter').value : splitFrontmatter(text).yaml)).catch(()=>{});
        if (copy && book.failed.has(path)) {
          const reason = book.failed.get(path).message;
          book.drafts.delete(path); book.failed.delete(path); // The copy never reached the journal.
          throw new Error('The copy could not be stored on this device, so your draft was kept. ' + reason);
        }
        if (copy) await book.dismissDraft(note.path);
        chooseFolder(parent); displayNote(book.get(path));
      }
      void sync(); $('createDialog').close();
      // After a template, continue writing at its end.
      if (!isFolder) { if (usedTemplate) rich.reveal(editor.value.length); else rich.focus(); }
    } catch (err) { $('createError').textContent = err.message; }
    finally { unlock(); }
  };
  $('folderNote').onclick = () => {$('folderDialog').close(); openCreate('note',contextFolder);};
  $('folderChild').onclick = () => {$('folderDialog').close(); openCreate('folder',contextFolder);};
  $('newFolder').onclick = () => openCreate('folder','');
  // A folder chosen in the tree wins; otherwise Obsidian's default location.
  $('newNote').onclick = () => {
    openCreate('note',shownFolder);
    if (shownFolder) return;
    void newNoteFolder().then(folder => {
      if (folder && $('createDialog').open && creating === 'note' && !$('parentPath').value) {
        $('parentPath').value = folder; suggestName();
      }
    });
  };
  $('saveCopy').onclick = () => openCreate('copy',folderOf(note.path));
  $('search').oninput = () => { highlighted = 0; showNotes(); showTree(); };
  $('allNotes').onclick = () => chooseFolder('');
  $('edit').onclick = () => { setRead(false); rich.focus(); };
  $('read').onclick = () => setRead(true); $('save').onclick = () => sync();
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => $(b.dataset.close).close());
  $('vaultButton').onclick = async () => {
    if (book) {
      await book.persisting.catch(()=>{});
      void sync(book);
    }
    if (storage?.kind === 'github') {
      $('repository').value = storage.name;
      $('rememberGitHub').checked = !!storage.remembered;
      updateTokenLink();
    }
    $('vaultError').textContent = ''; $('vaultDialog').showModal();
  };
  $('openLocal').disabled = !window.showDirectoryPicker;
  $('localHint').textContent = window.showDirectoryPicker
    ? 'Choose an Obsidian vault folder on this device.'
    : 'Local folder editing is available in Chrome on a computer.';
  const adapters = {github:window.githubLogin, local:window.localVault, sample:window.sampleVault};
  // Refuse to leave a vault while a draft exists only in this page.
  function stranded() {
    const paths = book?.memoryOnly() || [];
    if (!paths.length) return '';
    return 'Not yet saved anywhere but this page: ' + paths.map(titleOf).join(', ') +
      '. Choose Save note when the vault is reachable, or copy the text elsewhere, before leaving this vault.';
  }
  async function connect(adapter,args) {
    if (stranded()) { $('vaultError').textContent = stranded(); return; }
    const generation = ++opening, dialog = $('vaultDialog'), unlock = lockDialog(dialog);
    $('vaultError').textContent = 'Opening…';
    try {
      const session = await (adapter === adapters.github ? adapter.connect(args) : adapter.open(args));
      await activate(session,generation); dialog.close();
    } catch (error) { $('vaultError').textContent = error.name === 'AbortError' ? '' : error.message; }
    finally { unlock(); }
  }
  function updateTokenLink() {
    $('createToken').href = githubLogin.tokenUrl($('repository').value.trim());
  }
  $('repository').addEventListener('input',updateTokenLink);
  $('vaultDialog').addEventListener('close',()=>{ $('githubToken').value = ''; });
  updateTokenLink();
  $('openLocal').onclick = () => connect(window.localVault);
  $('sample').onclick = () => connect(window.sampleVault);
  $('githubForm').onsubmit = e => {
    e.preventDefault();
    const args = {
      repository:$('repository').value.trim(), token:$('githubToken').value.trim(),
      remember:$('rememberGitHub').checked
    };
    $('githubToken').value = '';
    void connect(window.githubLogin,args);
  };
  $('disconnect').onclick = async () => {
    if (!book) return;
    const unlock = lockDialog($('vaultDialog'));
    try {
      await book.persisting.catch(()=>{}); await book.synchronizing.catch(()=>{});
      if (stranded()) { $('vaultError').textContent = stranded(); return; }
      const unsaved = book.drafts.size + book.pendingFolders.size;
      await adapters[storage.kind].forget(storage.id);
      await VaultJournal.put('lastVault',null);
      ++opening; book = storage = null; shownFolder = '';
      showTree(); displayNote(null);
      $('disconnect').hidden = true;
      $('newNote').disabled = $('newFolder').disabled = true;
      $('vaultError').textContent = unsaved ? unsaved + (unsaved === 1 ? ' unsaved change stays' : ' unsaved changes stay') +
        ' on this device and will return when you reopen this vault.' : '';
    } catch (err) { $('vaultError').textContent = err.message; }
    finally { unlock(); }
  };

  rich = SpielEditor.create(editor,{
    openLink:(target,options)=>void follow(target,options),
    // Embeds show another note's text; links to missing notes are dimmed.
    loadNote:name=>{
      const path = book && resolveLink(name).path;
      return path ? (path === note?.path ? bodyText() : book.get(path)?.text ?? null) : null;
    },
    linkExists:target=>!book || !target.split('#')[0].trim() || !!resolveLink(target).path,
    // A tag searches the vault for it, as clicking a tag does in Obsidian.
    openTag:tag=>{
      showPanels(true);
      $('search').value = tag; highlighted = 0; showNotes(); showTree();
    },
    loadImage:async target=>{
      const active = storage, path = note?.path;
      if (!active || !path) return null;
      function find(files) {
        const exact = [target, [folderOf(path),target].filter(Boolean).join('/')].find(p=>files.includes(p));
        return exact || files.find(p=>p.split('/').pop() === target);
      }
      let resolved = find(await active.listImages({cached:true}));
      // A pasted image still waiting to upload shows from the device.
      const queued = !resolved && find(await photoQueue.paths(active.id));
      if (queued) return photoQueue.find(active.id,queued);
      if (!resolved && active.kind === 'github') resolved = find(await active.listImages());
      return resolved ? active.readImage(resolved) : null;
    }
  });
  rich.setVisible(false);
  media = vaultMedia.desktop({
    mount:$('media'), editorElement:document.querySelector('.paper'),
    current:()=>note && storage ? {vault:storage,path:note.path} : null,
    insert:text=>{ rich.replaceRange(editor.selectionStart,editor.selectionEnd,text); rich.focus(); },status
  });
  $('vaultDialog').showModal();
  (async()=>{
    const generation = opening;
    try {
      const id = await VaultJournal.get('lastVault');
      if (!id || generation !== opening) return;
      const adapter = adapters[id.split(':')[0]];
      let session;
      try { session = await adapter.restore(id); }
      catch (error) {
        if (adapter !== adapters.github || error.code !== 'GITHUB_RECONNECT' ||
            !(await VaultJournal.get([id,'snapshot']))) throw error;
        // The user kept the token session-only. Their cached notes, images and drafts
        // remain available; reconnecting the same repository resumes writes.
        session = await githubLogin.cached(id);
      }
      await activate(session,generation);
      if (generation === opening) $('vaultDialog').close();
    } catch (err) { if (generation === opening) $('vaultError').textContent = 'Reopen your vault. ' + err.message; }
  })();
})();
