const {readFileSync} = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {JSDOM} = require('jsdom');

const bundle = readFileSync(path.join(__dirname, '../vendor/editor.js'), 'utf8');
function fixture(t, callbacks) {
  const dom = new JSDOM('<textarea></textarea><article></article>', {
    runScripts:'outside-only', pretendToBeVisual:true, url:'https://example.invalid/'
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  // jsdom supplies a DOM but has no geometry implementation.
  w.Range.prototype.getClientRects = () => [];
  w.Range.prototype.getBoundingClientRect = () => new w.DOMRect();
  w.eval(bundle);
  const textarea = w.document.querySelector('textarea');
  const article = w.document.querySelector('article');
  const editor = w.SpielEditor.create(textarea, callbacks);
  t.after(() => editor.view.destroy());
  return {w, textarea, article, editor};
}

test('reading view formats scientific Markdown without fetching remote images or executing HTML', async t => {
  const links = [], images = [];
  const {editor,article} = fixture(t,{
    openLink: name => links.push(name),
    loadImage: async name => { images.push(name); return 'blob:https://example.invalid/synthetic'; }
  });
  editor.renderRead(article, [
    '# Title', '', '**bold** and _italic_ ==marked== `raw`', '', '> quotation', '',
    '- [x] complete', '- [ ] pending', '', '1. first', '', '| A | B |','|---|---|','| 1 | 2 |','',
    '```tex','[[literal]] $literal$','```','', 'Inline $E=mc^2$ and [[Other|link]].','',
    '$$', '\\frac{1}{2} \\sum_i x_i', '$$', '',
    '![[Attachments/plate.png|120]] ![remote](https://remote.invalid/pixel.png)', '',
    '<img src=x onerror=alert(1)> [unsafe](javascript:alert(1))'
  ].join('\n'));
  await new Promise(resolve => setTimeout(resolve,0));
  for (const selector of ['h1','strong','em','mark','blockquote','ol','table td','pre code']) {
    assert.ok(article.querySelector(selector),selector);
  }
  assert.deepEqual(Array.from(article.querySelectorAll('input'), e => e.checked),[true,false]);
  assert.equal(article.querySelector('pre code').textContent.trim(),'[[literal]] $literal$');
  assert.equal(article.querySelectorAll('mjx-container svg').length,2);
  assert.equal(article.querySelectorAll('.sv-equation.display svg').length,1);
  // HTML is rendered after sanitizing: <img src=x> looks for a vault file named x.
  assert.deepEqual(images.sort(),['Attachments/plate.png','x']);
  assert.equal(article.querySelector('img').width,120);
  assert.equal(article.querySelector('img[src^=https],img[onerror],a[href^=javascript]'),null);
  article.querySelector('button.link').click();
  assert.deepEqual(links,['Other']);
});

test('live view reveals Markdown at the cursor and preserves the source between edits', t => {
  const {editor,textarea,w} = fixture(t,{});
  const source = 'Start here\n\nEnergy $E=mc^2$ and **strength**.';
  editor.setText(source);
  const root = editor.view.dom;
  assert.ok(root.querySelector('.sv-block mjx-container'));
  editor.view.dispatch({selection:{anchor:source.indexOf('mc')}});
  assert.ok(root.querySelector('.sv-inline strong'));
  assert.equal(root.querySelector('mjx-container'),null);
  assert.equal(textarea.value,source);
  assert.equal(textarea.selectionStart,source.indexOf('mc'));
  let inputs=0;
  textarea.addEventListener('input',() => inputs++);
  const end = source.length;
  editor.replaceRange(end,end,' [[Reference]]');
  assert.equal(inputs,1);
  assert.equal(textarea.value,source+' [[Reference]]');
  assert.equal(textarea.selectionEnd,textarea.value.length);
  let mirrored = false;
  textarea.onkeydown = e => { if (e.key === 'Enter') {mirrored=true; e.preventDefault();} };
  editor.view.contentDOM.dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
  assert.ok(mirrored);
  assert.equal(textarea.value,source+' [[Reference]]');
  editor.setText('Second note');
  assert.equal(textarea.value,'Second note');
});

test('checkbox changes exactly its underlying Markdown marker in both views', t => {
  const {editor,textarea,article} = fixture(t,{});
  editor.setText('Agenda\n\n- [ ] first\n- [x] second');
  // Lists are drawn line by line. Typing above keeps each box, and a box still edits its own marker.
  const rendered = editor.view.dom.querySelector('.sv-task-box');
  editor.replaceRange(0,0,'Day 1 ');
  assert.equal(editor.view.dom.querySelector('.sv-task-box'),rendered,'Typing above must not redraw the box.');
  rendered.click();
  assert.equal(textarea.value,'Day 1 Agenda\n\n- [x] first\n- [x] second');
  editor.setText('Agenda\n\n- [ ] first\n- [x] second');
  editor.view.dom.querySelector('.sv-task-box').click();
  assert.equal(textarea.value,'Agenda\n\n- [x] first\n- [x] second');
  editor.renderRead(article,textarea.value);
  article.querySelectorAll('.sv-task input')[1].click();
  assert.equal(textarea.value,'Agenda\n\n- [x] first\n- [ ] second');
});
