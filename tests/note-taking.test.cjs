// Note-taking fixes from the 2026-12-04 compatibility study (STUDY.md, first batch).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {IDBFactory,IDBKeyRange} = require('fake-indexeddb');
const root = path.resolve(__dirname,'..');
const bundle = fs.readFileSync(path.join(root,'vendor/editor.js'),'utf8');

async function wait(check, label = check.toString()) {
  for (let i=0; i<400; i++) {
    if (await check()) return;
    await new Promise(resolve=>setTimeout(resolve,5));
  }
  assert.fail('Timed out waiting for ' + label);
}
function geometry(w) {
  // jsdom supplies a DOM but has no geometry implementation.
  w.Range.prototype.getClientRects = () => [];
  w.Range.prototype.getBoundingClientRect = () => new w.DOMRect();
}
function editorFixture(t, callbacks = {}) {
  const dom = new JSDOM('<textarea></textarea><article></article>', {
    runScripts:'outside-only', pretendToBeVisual:true, url:'https://example.invalid/'
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  geometry(w);
  w.eval(bundle);
  const textarea = w.document.querySelector('textarea');
  const editor = w.SpielEditor.create(textarea, callbacks);
  t.after(() => editor.view.destroy());
  // jsdom has no platform, so CodeMirror's Mod key is Ctrl here.
  const press = (key, modifiers = {}) => {
    const event = new w.KeyboardEvent('keydown',{key, bubbles:true, cancelable:true, ...modifiers});
    editor.view.contentDOM.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const select = (anchor, head = anchor) => editor.view.dispatch({selection:{anchor, head}});
  return {w, textarea, article:w.document.querySelector('article'), editor, press, select};
}
async function launch(t) {
  const dom = new JSDOM(fs.readFileSync(path.join(root,'index.html'),'utf8'), {
    url:'https://synthetic.invalid/', runScripts:'outside-only', pretendToBeVisual:true
  });
  const w = dom.window;
  t.after(()=>w.close());
  Object.assign(w,{indexedDB:new IDBFactory(),IDBKeyRange,TextEncoder,TextDecoder,structuredClone,URL});
  Object.defineProperty(w,'crypto',{value:globalThis.crypto});
  geometry(w);
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  let component;
  for (const script of w.document.querySelectorAll('script[src]')) {
    w.eval(fs.readFileSync(path.join(root,script.getAttribute('src')),'utf8'));
    if (script.getAttribute('src')==='vendor/editor.js') {
      const create=w.SpielEditor.create;
      w.SpielEditor.create=(...args)=>(component=create(...args));
    }
  }
  return {w,el:id=>w.document.getElementById(id),get editor(){return component;}};
}
async function sample(t, notes, settings = {}) {
  const app = await launch(t);
  const session = await app.w.sampleVault.open();
  Object.assign(session, settings);
  for (const note of notes) {
    const folder = note.path.split('/').slice(0,-1).join('/');
    if (folder && !(await session.list()).folders.includes(folder)) await session.createFolder({path:folder});
    await session.save({...note,version:null});
  }
  app.el('sample').click();
  await wait(()=>!app.el('vaultDialog').open,'sample vault');
  const open = async title => {
    [...app.el('list').querySelectorAll('.item')].find(item=>item.querySelector('strong').textContent===title).click();
    await wait(()=>app.el('title').textContent===title,'note '+title);
  };
  const key = (key, modifiers = {}) => app.w.document.dispatchEvent(
    new app.w.KeyboardEvent('keydown',{key, bubbles:true, cancelable:true, ...modifiers}));
  return {...app,session,open,key};
}

test('Tab and Shift-Tab indent list items with a tab, and leave other lines to the browser', t => {
  const {textarea, press, select, editor} = editorFixture(t);
  editor.setText('- a\n- b\nplain');
  select(6);
  assert.equal(press('Tab'), true);
  assert.equal(textarea.value, '- a\n\t- b\nplain');
  assert.equal(press('Tab',{shiftKey:true}), true);
  assert.equal(textarea.value, '- a\n- b\nplain');
  select(textarea.value.length);
  assert.equal(press('Tab'), false, 'Outside a list, Tab still moves focus.');
  assert.equal(textarea.value, '- a\n- b\nplain');
  // In a quote the tab goes after the quote markers, so the item nests inside it.
  editor.setText('> - parent\n> - child');
  select(textarea.value.length);
  press('Tab');
  assert.equal(textarea.value, '> - parent\n> \t- child');
  press('Tab',{shiftKey:true});
  assert.equal(textarea.value, '> - parent\n> - child');
  editor.setText('- a\n    - four spaces');
  select(textarea.value.length);
  press('Tab',{shiftKey:true});
  assert.equal(textarea.value, '- a\n- four spaces');
});

test('the cursor in an item\'s text keeps its box; only the marker itself shows as source', t => {
  const {textarea, editor, select} = editorFixture(t);
  editor.setText(['- [ ] one','- [ ] two','- [ ] three','- [ ] four','- [ ] five'].join('\n'));
  const third = textarea.value.indexOf('- [ ] three');
  select(third + 8);
  assert.equal(editor.view.dom.querySelectorAll('.sv-task-box').length, 5, 'Caret in the text of item 3.');
  select(third + 3);
  assert.equal(editor.view.dom.querySelectorAll('.sv-task-box').length, 4, 'Caret in the marker of item 3.');
});

test('bullets and task boxes stay drawn on every list line except where the cursor is in the marker', t => {
  const {textarea, editor, select} = editorFixture(t);
  editor.setText('- [ ] first\n- [x] second\n- third\n\n> quoted\n> lines');
  const dom = editor.view.dom;
  select(textarea.value.indexOf('first') + 2);
  assert.equal(dom.querySelectorAll('.sv-task-box').length, 2);
  assert.equal(dom.querySelectorAll('.sv-bullet').length, 1);
  assert.equal(dom.querySelectorAll('.sv-task-done').length, 1);
  select(0);
  assert.equal(dom.querySelectorAll('.sv-task-box').length, 1, 'The marker the cursor is in shows as source.');
  select(textarea.value.indexOf('second'));
  dom.querySelector('.sv-task-box').click();
  assert.equal(textarea.value.split('\n')[0], '- [x] first');
  select(textarea.value.indexOf('lines'));
  assert.equal(dom.querySelectorAll('.sv-quote-line').length, 2);
});

test('formatting keys wrap, unwrap, link and toggle tasks as Obsidian does', t => {
  const {textarea, editor, press, select} = editorFixture(t);
  editor.setText('word');
  select(0,4);
  press('b',{ctrlKey:true});
  assert.equal(textarea.value, '**word**');
  press('b',{ctrlKey:true});
  assert.equal(textarea.value, 'word');
  select(0,4);
  press('i',{ctrlKey:true});
  assert.equal(textarea.value, '*word*');
  press('i',{ctrlKey:true});
  editor.setText('**word**');
  select(2,6);
  press('i',{ctrlKey:true});
  assert.equal(textarea.value, '***word***', 'Italic inside bold adds a marker.');
  editor.setText('word');
  select(0,4);
  press('k',{ctrlKey:true});
  assert.equal(textarea.value, '[word]()');
  assert.equal(textarea.selectionStart, 7);
  editor.setText('word');
  press('l',{ctrlKey:true});
  assert.equal(textarea.value, '- [ ] word');
  press('l',{ctrlKey:true});
  assert.equal(textarea.value, '- [x] word');
  press('l',{ctrlKey:true});
  assert.equal(textarea.value, '- [ ] word');
  editor.setText('- item');
  press('l',{ctrlKey:true});
  assert.equal(textarea.value, '- [ ] item');
});

test('strict line breaks join lines in Reading view only; Live Preview keeps source lines', t => {
  const {editor, article, select} = editorFixture(t);
  const source = 'Paragraph line one\nline two\n\n> A plain blockquote\n> over two lines.\n\n- [ ] Open\nContinuation\n\nEnd';
  editor.setText(source);
  select(source.length);
  const breaks = () => editor.view.dom.querySelectorAll('.sv-block br').length;
  editor.renderRead(article, source);
  assert.equal(article.querySelectorAll('br').length, 3);
  assert.equal(breaks(), 2, 'The paragraph and quote; the list is drawn line by line.');
  assert.ok([...editor.view.dom.querySelectorAll('.cm-line')].some(line => line.textContent === 'Continuation'));
  assert.equal(editor.setLineBreaks(true), true);
  assert.equal(editor.setLineBreaks(true), false);
  editor.renderRead(article, source);
  assert.equal(article.querySelectorAll('br').length, 0);
  editor.setText(source);
  select(source.length);
  assert.equal(breaks(), 2, 'Live Preview keeps source lines with strict breaks on.');
});

test('a standard Markdown link passes its decoded path and fragment', t => {
  const opened = [];
  const {editor, article} = editorFixture(t,{openLink:(target, options) => opened.push([target, options])});
  editor.renderRead(article, '[Calibration](Projects/Calibration%20sketch.md#Run%20A) [bad](100%zz.md)');
  article.querySelectorAll('a')[0].click();
  article.querySelectorAll('a')[1].click();
  assert.equal(JSON.stringify(opened), JSON.stringify([['Projects/Calibration sketch.md#Run A',{relative:true}],['100%zz.md',{relative:true}]]));
});

test('Markdown links open the existing note, relative to their note first', async t => {
  const app = await sample(t,[
    {path:'Studies/Zephyr plan.md',text:'# Zephyr plan\n'},
    {path:'Studies/Index.md',text:'[here](Zephyr%20plan.md)\n'},
    {path:'Home.md',text:'[there](Studies/Zephyr%20plan.md)\n'}]);
  const {el} = app;
  for (const source of ['Home','Index']) {
    await app.open(source);
    el('read').click();
    el('preview').querySelector('a').click();
    await wait(()=>el('title').textContent==='Zephyr plan','link from ' + source);
    assert.equal(el('createDialog').open, false);
  }
});

test('Back and Forward return the keyboard to the editor at the same place', async t => {
  const app = await sample(t,[
    {path:'Talk.md',text:'Point one and more\n\nSee [[Reference]]\n'},
    {path:'Reference.md',text:'Reference text\n'}]);
  const {el, w} = app;
  await app.open('Talk');
  app.editor.view.dispatch({selection:{anchor:9}});
  el('read').click();
  el('preview').querySelector('button.link').click();
  await wait(()=>el('title').textContent==='Reference','followed link');
  el('back').focus(); el('back').click();
  await wait(()=>el('title').textContent==='Talk','Back');
  assert.equal(w.document.activeElement, app.editor.view.contentDOM);
  assert.equal(el('editor').selectionStart, 9);
  app.key(']',{ctrlKey:true});
  await wait(()=>el('title').textContent==='Reference','Ctrl-]');
  app.key('[',{ctrlKey:true});
  await wait(()=>el('title').textContent==='Talk','Ctrl-[');
});

test('Cmd-E switches views, and Cmd-O then Enter opens a note by name', async t => {
  const app = await sample(t,[
    {path:'Notes/Zephyr sketch.md',text:'Measure first\n'},
    {path:'Log.md',text:'mentions zephyr in passing\n'}]);
  const {el, w} = app;
  await app.open('Log');
  app.key('e',{ctrlKey:true});
  assert.equal(el('preview').hidden, false);
  app.key('e',{ctrlKey:true});
  assert.equal(el('preview').hidden, true);
  app.key('o',{ctrlKey:true});
  assert.equal(w.document.activeElement, el('search'));
  el('search').value = 'zeph';
  el('search').dispatchEvent(new w.Event('input'));
  assert.equal(el('list').querySelector('.highlighted strong').textContent, 'Zephyr sketch', 'Name matches come first.');
  el('search').dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));
  assert.equal(el('list').querySelector('.highlighted strong').textContent, 'Log');
  el('search').dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true,cancelable:true}));
  el('search').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  await wait(()=>el('title').textContent==='Zephyr sketch','Enter in search');
  assert.equal(w.document.activeElement, app.editor.view.contentDOM);
});

test('link suggestions include aliases and, after #, the note\'s headings', async t => {
  const app = await sample(t,[
    {path:'Seminars/Cold atoms 2026.md',text:'---\naliases:\n  - Ultracold Seminar\n---\n# Cold atoms\n\n## Results\n\n```\n# not a heading\n```\n'},
    {path:'Draft.md',text:''}]);
  const {el, w} = app;
  await app.open('Draft');
  const enter = () => app.editor.view.contentDOM.dispatchEvent(
    new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  app.editor.replaceRange(0,0,'[[Ultracold');
  const first = el('suggestions').querySelector('button');
  assert.equal(first.firstChild.textContent, 'Ultracold Seminar');
  assert.equal(first.querySelector('small').textContent, 'Seminars/Cold atoms 2026');
  enter();
  assert.equal(el('editor').value, '[[Cold atoms 2026|Ultracold Seminar]]');
  app.editor.replaceRange(el('editor').value.length,el('editor').value.length,' [[Cold atoms 2026#');
  assert.deepEqual([...el('suggestions').querySelectorAll('button')].map(b=>b.firstChild.textContent),['Cold atoms','Results']);
  app.editor.replaceRange(el('editor').value.length,el('editor').value.length,'Res');
  enter();
  assert.match(el('editor').value, / \[\[Cold atoms 2026#Results\]\]$/);
});

test('New note uses the default location and the vault\'s line-break setting applies', async t => {
  const app = await sample(t,[{path:'Inbox/Earlier.md',text:'one\ntwo\n'}],{
    newNoteSetting:async () => ({location:'folder', folder:'Inbox'}),
    strictLineBreaks:async () => true});
  const {el} = app;
  el('newNote').click();
  await wait(()=>el('parentPath').value==='Inbox','default location');
  assert.equal(el('name').value, 'Untitled');
  el('createDialog').close();
  await app.open('Earlier');
  el('read').click();
  await wait(()=>!el('preview').querySelector('br'),'strict Reading view');
  // Turning the setting off in Obsidian reaches an open Reading view on focus.
  app.session.strictLineBreaks = async () => false;
  app.w.dispatchEvent(new app.w.Event('focus'));
  await wait(()=>el('preview').querySelector('br'),'setting re-read on focus');
});

test('Reading view renders Obsidian callouts, tags, comments, footnotes, block IDs and tasks', t => {
  const opened = [], tags = [];
  const {editor, article} = editorFixture(t,{
    openLink: target => opened.push(target), openTag: tag => tags.push(tag),
    linkExists: target => !target.startsWith('Missing')
  });
  editor.renderRead(article, [
    '> [!warning] Custom title', '> Warning **body**.', '',
    '> [!tip]- Folded', '> Hidden.', '',
    '> [!question]+', '> Open.', '',
    'Tags #study and #physics/atoms, not #123 or a#b. See https://example.com/path.', '',
    '%% hidden block %%', '', 'Inline %%secret%% text.', '',
    'A claim.[^1] Result. ^key-result', '',
    '[[#Tables]] [[Note#Part]] [[Missing note]] [[Present]]', '',
    '- [/] in progress', '- [x] done', '  - [ ] nested open', '',
    '[^1]: The footnote.'
  ].join('\n'));
  const [warning, tip, question] = article.querySelectorAll('.callout');
  assert.equal(warning.dataset.color, 'orange');
  assert.equal(warning.querySelector('.callout-title').textContent, 'Custom title');
  assert.equal(warning.querySelector('.callout-content strong').textContent, 'body');
  assert.equal(tip.tagName, 'DETAILS'); assert.equal(tip.open, false);
  assert.equal(question.open, true);
  assert.equal(question.querySelector('.callout-title').textContent, 'Question');
  assert.deepEqual([...article.querySelectorAll('.tag')].map(tag => tag.textContent), ['#study','#physics/atoms']);
  article.querySelector('.tag').click();
  assert.deepEqual(tags, ['#study']);
  assert.equal(article.querySelector('a[href="https://example.com/path"]').target, '_blank');
  assert.doesNotMatch(article.textContent, /hidden block|secret|\^key-result|%%/);
  assert.equal(article.querySelector('.footnote-ref').textContent, '1');
  assert.match(article.querySelector('.footnotes').textContent, /The footnote/);
  assert.deepEqual([...article.querySelectorAll('button.link')].map(b => [b.textContent, b.classList.contains('missing')]),
    [['Tables',false],['Note > Part',false],['Missing note',true],['Present',false]]);
  const boxes = article.querySelectorAll('.sv-task input');
  assert.deepEqual([...boxes].map(box => box.checked), [true,true,false]);
  assert.deepEqual([...article.querySelectorAll('.sv-task-label.done')].map(l => l.textContent.trim()), ['done']);
});

test('Live Preview dims comments and block IDs and numbers nothing it cannot see', t => {
  const {editor, textarea, select} = editorFixture(t);
  editor.setText('Claim.[^a] Then. ^id-1\n\n%% note to self %%\n\n[^a]: Source.\n\nEnd');
  select(textarea.value.length);
  const dom = editor.view.dom;
  assert.equal(dom.querySelector('.sv-block-id').textContent, '^id-1');
  assert.match(dom.querySelector('.sv-comment').textContent, /note to self/);
  assert.equal(dom.querySelector('.footnote-ref').textContent, 'a');
  assert.equal(dom.querySelector('.footnotes'), null);
  assert.match(dom.textContent, /\[\^a\]: Source\./, 'Definitions stay as source while editing.');
});

test('note embeds show the note, a heading section, or a block, one level deep', t => {
  const notes = {
    'Calibration sketch': '---\ntags: [x]\n---\n# Calibration sketch\n\nMeasure.\n\n![[Inner]]\n',
    'Morning session': '# Morning session\n\n## Questions\n\n- Why?\n\n### Detail\n\nMore.\n\n## Later\n\nNot this.\n\nKey result. ^key\n',
    'Inner': 'Inner text\n'
  };
  const {editor, article} = editorFixture(t,{loadNote: name => notes[name] ?? null, loadImage: async () => null});
  editor.renderRead(article, '![[Calibration sketch]]\n\n![[Morning session#Questions]]\n\n![[Morning session#^key]]\n\n![[Absent]]\n\n![[Blue square.png]]');
  const embeds = article.querySelectorAll(':scope .sv-embed');
  const [whole, questions, block, absent] = [...embeds].filter(e => !e.parentElement.closest('.sv-embed'));
  assert.match(whole.textContent, /Measure\./);
  assert.doesNotMatch(whole.textContent, /tags:/);
  assert.equal(whole.querySelector('.sv-embed .sv-embed .sv-embed-body'), null, 'Embeds go one level deep.');
  assert.match(questions.textContent, /Why\?[\s\S]*More\./);
  assert.doesNotMatch(questions.textContent, /Not this/);
  assert.match(block.textContent, /Key result\./);
  assert.match(absent.textContent, /could not be found/);
  assert.equal(article.querySelectorAll('.sv-embed').length, 5, 'Images are not note embeds.');
});

test('a note without properties shows Add properties, and the side panels can be hidden', async t => {
  const app = await sample(t,[{path:'Bare.md',text:'Just text\n'},{path:'Dated.md',text:'---\ndate: 2026-12-04\n---\nBody\n'}]);
  const {el, w} = app;
  await app.open('Bare');
  assert.equal(el('properties').hidden, true);
  assert.equal(el('addProperties').hidden, false);
  el('addProperties').click();
  assert.equal(el('properties').hidden, false);
  assert.equal(w.document.activeElement, el('frontmatter'));
  await app.open('Dated');
  assert.equal(el('properties').hidden, false);
  assert.equal(el('addProperties').hidden, true);
  el('panels').click();
  assert.ok(w.document.body.classList.contains('panels-hidden'));
  app.key('o',{ctrlKey:true});
  assert.equal(w.document.body.classList.contains('panels-hidden'), false, 'Cmd-O shows the panels to search.');
});

test('inline HTML renders as in Obsidian, without scripts, handlers or outside resources', async t => {
  const images = [];
  const {editor, article, w} = editorFixture(t,{loadImage: async path => { images.push(path); return null; }});
  editor.renderRead(article, [
    '<span style="color: red">Inline HTML</span> and <kbd>Ctrl</kbd>.', '',
    '<div onclick="alert(1)"><b>bold</b><script>alert(2)</script></div>', '',
    '<iframe src="https://outside.invalid/"></iframe><img src="https://outside.invalid/a.png" alt="remote">',
    '<img src="Attachments/Blue%20square.png" alt="local"> <a href="javascript:alert(3)">bad</a>', '',
    '<!-- hidden note -->', '', '<span data-slot="99">spoofed</span>'
  ].join('\n'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(article.querySelector('span[style]').style.color, 'red');
  assert.equal(article.querySelector('kbd').textContent, 'Ctrl');
  assert.equal(article.querySelector('b').textContent, 'bold');
  assert.equal(article.querySelector('script,iframe,[onclick],a[href^="javascript"]'), null);
  assert.match(article.textContent, /remote/);
  assert.equal(article.querySelectorAll('img').length, 1);
  assert.deepEqual(images, ['Attachments/Blue square.png']);
  assert.doesNotMatch(article.innerHTML, /hidden note/);
  assert.match(article.textContent, /spoofed/);
  assert.ok(w);
});

test('Editing view draws lists line by line, keeping blank lines between loose items', t => {
  const {editor, textarea, select} = editorFixture(t);
  editor.setText('- Parent one\n\n  - Child **a**\n\n- Parent two\n\nEnd');
  select(textarea.value.length);
  const lines = [...editor.view.dom.querySelectorAll('.cm-line')];
  assert.equal(editor.view.dom.querySelectorAll('.sv-bullet').length, 3);
  assert.equal(lines.filter(line => !line.textContent.trim()).length, 3, 'Blank rows stay visible.');
  assert.ok(editor.view.dom.querySelector('.cm-line .sv-inline strong'), 'Formatting is drawn inline.');
  assert.equal(editor.view.dom.querySelector('.sv-block ul'), null, 'No list is drawn as one block.');
});

test('text with line breaks inserted in one input event goes in as typed and keeps blank lines', t => {
  const {w, textarea, editor, select} = editorFixture(t);
  const source = '# Heading\n\nParagraph.\n\n- item\n\nEnd.\n';
  editor.setText(source);
  select(source.length);
  const event = new w.InputEvent('beforeinput', {inputType:'insertText', data:'\r\nNew line\n', bubbles:true, cancelable:true});
  editor.view.contentDOM.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(textarea.value, source + '\nNew line\n');
  const plain = new w.InputEvent('beforeinput', {inputType:'insertText', data:'x', bubbles:true, cancelable:true});
  editor.view.contentDOM.dispatchEvent(plain);
  assert.equal(plain.defaultPrevented, false, 'ordinary typing stays with the browser');
});
