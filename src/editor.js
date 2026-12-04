import {EditorSelection, EditorState, Prec, StateField, Transaction} from '@codemirror/state';
import {Decoration, EditorView, keymap, WidgetType} from '@codemirror/view';
import {defaultKeymap, history, historyKeymap} from '@codemirror/commands';
import {markdown, markdownKeymap} from '@codemirror/lang-markdown';
import {blocks, makeRenderer} from './markdown.js';
import {load as loadYaml} from 'js-yaml';

// A rendered block or span. Its document position is read when it is clicked,
// not stored, so typing above it does not re-render it (MathJax included).
class Preview extends WidgetType {
  constructor(renderer, source, block, footnotes) {
    super();
    Object.assign(this, {renderer, source, block, footnotes});
  }

  eq(other) {
    return other.source === this.source && other.block === this.block;
  }

  toDOM(view) {
    const node = document.createElement(this.block ? 'div' : 'span');
    node.className = this.block ? 'sv-markdown sv-block' : 'sv-markdown sv-inline';
    this.renderer.render(node, this.source, !this.block, (offset, insert) => {
      const from = view.posAtDOM(node) + offset;
      view.dispatch({changes: {from, to: from + 1, insert}, userEvent: 'input'});
    }, {footnotes: this.footnotes});
    node.addEventListener('mousedown', event => {
      if (event.button !== 0 || event.target.closest('a,button,input,summary')) return;
      event.preventDefault();
      // Enter a rendered block on the nearest source line. Never rewrite the
      // document to show markup: moving the selection removes the decoration.
      const rect = node.getBoundingClientRect();
      const lines = this.source.split('\n');
      const fraction = rect.height ? (event.clientY - rect.top) / rect.height : 0;
      const index = Math.min(lines.length - 1, Math.max(0, Math.floor(fraction * lines.length)));
      const offset = lines.slice(0, index).reduce((n, line) => n + line.length + 1, 0);
      view.dispatch({selection: {anchor: view.posAtDOM(node) + offset}, scrollIntoView: true});
      view.focus();
    });
    return node;
  }

  ignoreEvent() { return true; }
}

// A list bullet or task box drawn in place of its Markdown marker while the
// cursor is elsewhere in the list, as in Obsidian's Live Preview.
class Marker extends WidgetType {
  constructor(task, offset) {
    super();
    Object.assign(this, {task, offset});
  }

  eq(other) { return other.task === this.task && other.offset === this.offset; }

  toDOM(view) {
    if (this.task === null) {
      const bullet = document.createElement('span');
      bullet.className = 'sv-bullet';
      bullet.textContent = '•';
      return bullet;
    }
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.className = 'sv-task-box';
    box.checked = this.task !== ' ';
    box.setAttribute('aria-label', 'Task');
    box.addEventListener('mousedown', event => event.preventDefault());
    box.addEventListener('click', event => {
      event.preventDefault();
      const at = view.posAtDOM(box) + this.offset;
      view.dispatch({changes: {from: at, to: at + 1, insert: this.task === ' ' ? 'x' : ' '}, userEvent: 'input'});
    });
    return box;
  }

  ignoreEvent() { return true; }
}
const quotePrefix = /^(?:[ \t]{0,3}>[ \t]?)+/;
const listMarker = /^([ \t]*)(?:[-+*]|(\d+[.)]))[ \t]+(?:\[(.)\](?:[ \t]+|$))?/;

// Inline source on the editing line is revealed a span at a time. Other blocks
// use the full Markdown parser (important for tables, fences, and nested lists).
const inlineSyntax = /(?:!?)\[\[[^\]\n]+\]\]|!?\[[^\]\n]*\]\([^)\n]+\)|(`+)[^`\n]+?\1|\$\$[^\n]+?\$\$|\$(?!\s)(?:\\.|[^$\n])+?\$|\*\*[^*\n]+\*\*|__[^_\n]+__|==[^=\n]+==|(?<!\w)_[^_\n]+_(?!\w)|\*[^*\n]+\*|%%[^\n]*?%%|(?<!\S)#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*|(?<=[ \t])\^[A-Za-z0-9-]+$/gu;

// The note's block structure, parsed once per version of the text. Moving the
// cursor redraws decorations without parsing the note again.
const parsed = new WeakMap();
function structure(doc) {
  let found = parsed.get(doc);
  if (!found) {
    const text = doc.toString();
    // Footnote labels defined anywhere in the note, so a reference renders in its own block.
    const footnotes = text.includes('[^') ? new Set([...text.matchAll(/^\[\^([^\]\s]+)\]:/gm)].map(m => m[1])) : null;
    found = {text, blocks: blocks(text), footnotes};
    parsed.set(doc, found);
  }
  return found;
}

function livePreview(renderer) {
  function decorate(state) {
    const {doc, selection} = state;
    const ranges = [];
    const {text, blocks: parts, footnotes} = structure(doc);
    const overlaps = (from, to) => selection.ranges.some(s => s.from <= to && s.to >= from);
    const widget = (from, to, block) => Decoration.replace({
      widget: new Preview(renderer, text.slice(from, to), block, footnotes), block
    }).range(from, to);
    for (const block of parts) {
      const from = doc.line(block.startLine).from;
      const to = doc.line(block.endLine).to;
      // Lists are always drawn line by line, as in Obsidian's Live Preview: each
      // item keeps its own line, and blank lines between items stay visible.
      const list = block.type === 'bullet_list_open' || block.type === 'ordered_list_open';
      if (!list && !overlaps(from, to)) {
        ranges.push(widget(from, to, true));
        continue;
      }
      if (block.type === 'fence' || block.type === 'code_block' || block.type === 'tex_display') continue;
      const structured = ['bullet_list_open', 'ordered_list_open', 'blockquote_open'].includes(block.type);
      // A marker is shown as source only when the selection starts inside it, so
      // the cursor right after a bullet still sees the bullet.
      const touches = (from, to) => selection.ranges.some(s => s.from < to && s.to >= from);
      // Nesting levels by indentation column, so 2-space, 4-space and tab indents
      // all indent by level, as Obsidian draws them.
      const levels = [];
      let itemDepth = 0;
      for (let n = block.startLine; n <= block.endLine; n++) {
        const line = doc.line(n);
        let consumed = 0;
        if (list && line.text.trim()) {
          const lead = /^[ \t]*/.exec(line.text)[0];
          let columns = 0;
          for (const ch of lead) columns = ch === '\t' ? columns + 4 - columns % 4 : columns + 1;
          const isItem = listMarker.test(line.text);
          if (isItem) {
            while (levels.length && levels.at(-1) > columns) levels.pop();
            if (!levels.length || levels.at(-1) < columns) levels.push(columns);
            itemDepth = levels.length - 1;
          }
          // A continuation line sits under its item's text, past the bullet.
          const indent = isItem ? itemDepth * 1.6 : itemDepth * 1.6 + 1.25;
          if (indent) ranges.push(Decoration.line({attributes: {style: 'padding-left: ' + indent + 'em'}}).range(line.from));
          if (lead && !touches(line.from, line.from + lead.length)) {
            ranges.push(Decoration.replace({}).range(line.from, line.from + lead.length));
          }
        }
        if (structured) {
          const quote = quotePrefix.exec(line.text);
          if (quote) {
            ranges.push(Decoration.line({class: 'sv-quote-line'}).range(line.from));
            if (!touches(line.from, line.from + quote[0].length)) {
              ranges.push(Decoration.replace({}).range(line.from, line.from + quote[0].length));
            }
            consumed = quote[0].length;
          }
          const item = listMarker.exec(line.text.slice(consumed));
          if (item && (item[3] !== undefined || !item[2])) {
            const from = line.from + consumed + item[1].length, to = line.from + consumed + item[0].length;
            const task = item[3] ?? null;
            const offset = task === null ? 0 : item[0].lastIndexOf('[') + 1 - item[1].length;
            if (!touches(from, to)) {
              ranges.push(Decoration.replace({widget: new Marker(task, offset)}).range(from, to));
              if (task === 'x' || task === 'X') ranges.push(Decoration.line({class: 'sv-task-done'}).range(line.from));
            }
            consumed += item[0].length;
          }
        }
        if (/^#{1,6}\s/.test(line.text)) {
          ranges.push(Decoration.line({class:'sv-heading'}).range(line.from));
        }
        for (const match of line.text.matchAll(inlineSyntax)) {
          const start = line.from + match.index, end = start + match[0].length;
          if (match.index >= consumed && !overlaps(start, end)) ranges.push(widget(start, end, false));
        }
      }
    }
    return Decoration.set(ranges, true);
  }
  return StateField.define({
    create: decorate,
    update: (previous, tr) => tr.docChanged || tr.selection ? decorate(tr.state) : previous,
    provide: field => EditorView.decorations.from(field)
  });
}

// Line-level difference between two texts as CodeMirror changes. A newline is
// appended to both texts so every line ends with one; changes that reach the
// appended newline are then mapped back onto the original text.
export function lineChanges(old, text) {
  const A = old + '\n', B = text + '\n';
  const a = A.split('\n').slice(0, -1), b = B.split('\n').slice(0, -1);
  const offsets = [0];
  for (const line of a) offsets.push(offsets.at(-1) + line.length + 1);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const hunks = [];
  const n = endA - start, m = endB - start;
  if (n * m > 4e6) hunks.push([start, endA, start, endB]);
  else {
    // Longest common subsequence of the differing lines, filled from the end.
    const width = m + 1, table = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      table[i * width + j] = a[start + i] === b[start + j] ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
    let i = 0, j = 0, open = null;
    const close = () => { if (open) { hunks.push([start + open[0], start + i, start + open[1], start + j]); open = null; } };
    while (i < n || j < m) {
      if (i < n && j < m && a[start + i] === b[start + j]) { close(); i++; j++; }
      else {
        open ||= [i, j];
        if (j >= m || (i < n && table[(i + 1) * width + j] >= table[i * width + j + 1])) i++; else j++;
      }
    }
    close();
  }
  return hunks.map(([i0, i1, j0, j1]) => narrow(old, toOriginal(i0, i1, j0, j1)));
  function toOriginal(i0, i1, j0, j1) {
    const from = offsets[i0], to = offsets[i1];
    const insert = b.slice(j0, j1).map(line => line + '\n').join('');
    // Map a change on the newline-terminated copy back onto the original text.
    if (from === A.length) return {from: old.length, to: old.length, insert: '\n' + insert.slice(0, -1)};
    if (to === A.length) {
      if (insert) return {from, to: old.length, insert: insert.slice(0, -1)};
      return {from: from - 1, to: old.length, insert: ''};
    }
    return {from, to, insert};
  }
}
// Shrink a change to the characters that differ, so text at the start or end of a
// changed line (and the cursor in it) is left alone.
function narrow(old, {from, to, insert}) {
  let head = 0;
  while (from + head < to && head < insert.length && old[from + head] === insert[head]) head++;
  let tail = 0;
  while (to - tail > from + head && insert.length - tail > head && old[to - 1 - tail] === insert[insert.length - 1 - tail]) tail++;
  return {from: from + head, to: to - tail, insert: insert.slice(head, insert.length - tail)};
}

// Obsidian's editing commands. Each acts on every selection range.
const listLine = /^(?:[ \t]{0,3}>[ \t]?)*[ \t]*(?:[-+*]|\d+[.)])(?:[ \t]|$)/;
function linesOf(state) {
  const lines = new Map();
  for (const range of state.selection.ranges) {
    for (let n = state.doc.lineAt(range.from).number; n <= state.doc.lineAt(range.to).number; n++) {
      lines.set(n, state.doc.line(n));
    }
  }
  return [...lines.values()];
}
// Tab indents list items, as in Obsidian. Elsewhere it keeps moving focus, so
// keyboard users can still leave the editor.
// The indentation goes after any quote markers, so `> - item` nests inside its quote.
const inList = state => linesOf(state).every(line => listLine.test(line.text));
function shiftList(view, deeper) {
  if (!inList(view.state)) return false;
  const changes = [];
  for (const line of linesOf(view.state)) {
    const at = line.from + (quotePrefix.exec(line.text)?.[0].length ?? 0);
    if (deeper) { changes.push({from: at, insert: '\t'}); continue; }
    // One tab, or up to four spaces, as one level.
    const lead = /^(?:\t| {1,4})/.exec(view.state.sliceDoc(at, line.to))?.[0];
    if (lead) changes.push({from: at, to: at + lead.length});
  }
  if (changes.length) view.dispatch({changes, userEvent: deeper ? 'input.indent' : 'delete.dedent', scrollIntoView: true});
  return true;
}
const indentList = view => shiftList(view, true);
const outdentList = view => shiftList(view, false);
// Bold and italic wrap the selection, or remove the markers already around it.
function toggleWrap(marker) {
  const n = marker.length;
  return view => {
    const {state} = view;
    const at = (from, to) => state.sliceDoc(Math.max(0, from), to);
    // A single * next to another * is part of bold, not italic.
    const alone = (from, to) => n > 1 || (at(from - 1, from) !== '*' && at(to, to + 1) !== '*') ||
      (at(from - 2, from) === '**' && at(to, to + 2) === '**');
    view.dispatch(state.changeByRange(range => {
      const inner = at(range.from, range.to);
      if (at(range.from - n, range.from) === marker && at(range.to, range.to + n) === marker &&
          alone(range.from - n, range.to + n)) {
        return {changes: [{from: range.from - n, to: range.from}, {from: range.to, to: range.to + n}],
          range: EditorSelection.range(range.from - n, range.to - n)};
      }
      if (inner.length >= 2 * n && inner.startsWith(marker) && inner.endsWith(marker) &&
          (n > 1 || !/^\*\*(?!\*)/.test(inner))) {
        return {changes: [{from: range.from, to: range.from + n}, {from: range.to - n, to: range.to}],
          range: EditorSelection.range(range.from, range.to - 2 * n)};
      }
      return {changes: [{from: range.from, insert: marker}, {from: range.to, insert: marker}],
        range: EditorSelection.range(range.from + n, range.to + n)};
    }), {userEvent: 'input', scrollIntoView: true});
    return true;
  };
}
// Insert a Markdown link around the selection: [text]() with the cursor in the
// parentheses, or [](url) when the selection is a web address.
function insertMarkdownLink(view) {
  const {state} = view;
  view.dispatch(state.changeByRange(range => {
    const text = state.sliceDoc(range.from, range.to);
    const insert = /^https?:\/\/\S+$/i.test(text) ? '[](' + text + ')' : '[' + text + ']()';
    const cursor = range.from + (insert.startsWith('[]') ? 1 : text.length + 3);
    return {changes: {from: range.from, to: range.to, insert}, range: EditorSelection.cursor(cursor)};
  }), {userEvent: 'input', scrollIntoView: true});
  return true;
}
// Obsidian's "Toggle checkbox status": a line becomes a task, an open task is
// checked, and a checked one is reopened.
function toggleTask(view) {
  const changes = [];
  for (const line of linesOf(view.state)) {
    const quote = quotePrefix.exec(line.text)?.[0].length ?? 0;
    const item = listMarker.exec(line.text.slice(quote));
    const start = line.from + quote;
    if (item?.[3] !== undefined) {
      const box = start + item[0].lastIndexOf('[') + 1;
      changes.push({from: box, to: box + 1, insert: item[3] === ' ' ? 'x' : ' '});
    } else if (item) {
      const marker = item[0].replace(/[ \t]+$/, '');
      changes.push({from: start + marker.length, to: start + item[0].length, insert: ' [ ] '});
    } else {
      const indent = /^[ \t]*/.exec(line.text.slice(quote))[0].length;
      changes.push({from: start + indent, insert: '- [ ] '});
    }
  }
  view.dispatch({changes, userEvent: 'input'});
  return true;
}
const editingKeys = [
  {key: 'Tab', run: indentList, shift: outdentList},
  {key: 'Mod-b', run: toggleWrap('**')},
  {key: 'Mod-i', run: toggleWrap('*')},
  {key: 'Mod-k', run: insertMarkdownLink},
  {key: 'Mod-l', run: toggleTask}
];
// Cmd-[ and Cmd-] go Back and Forward between notes, as in the browser.
const baseKeymap = defaultKeymap.filter(binding => binding.key !== 'Mod-[' && binding.key !== 'Mod-]');

function create(textarea, callbacks = {}) {
  const renderer = makeRenderer(callbacks);
  const wrapper = document.createElement('div');
  wrapper.className = 'sv-editor';
  textarea.before(wrapper);
  textarea.classList.add('sv-source');
  let silent = false, strict = false;
  function sync(view, notify) {
    const selection = view.state.selection.main;
    textarea.value = view.state.doc.toString();
    textarea.setSelectionRange(selection.from, selection.to, selection.anchor > selection.head ? 'backward' : 'forward');
    if (notify) textarea.dispatchEvent(new Event('input', {bubbles: true}));
  }

  const extensions = [
    history(), markdown(), EditorView.lineWrapping, livePreview(renderer),
    EditorView.contentAttributes.of({'aria-label': 'Note body', 'aria-multiline': 'true', spellcheck: 'true'}),
    Prec.highest(EditorView.domEventHandlers({
      keydown(event) {
        const mirrored = new KeyboardEvent('keydown', {
          key:event.key, code:event.code, altKey:event.altKey, shiftKey:event.shiftKey,
          ctrlKey:event.ctrlKey, metaKey:event.metaKey, cancelable:true
        });
        if (!textarea.dispatchEvent(mirrored)) {
          event.preventDefault();
          return true;
        }
        return false;
      },
      click() {
        textarea.dispatchEvent(new MouseEvent('click'));
        return false;
      },
      // Text with a line break inserted in one input event (dictation, some phone
      // keyboards, automation) lets the browser restructure the lines, and reading
      // them back dropped blank lines elsewhere in the note. Insert it directly.
      beforeinput(event, view) {
        if (event.inputType !== 'insertText' || view.composing || !/[\r\n]/.test(event.data ?? '')) return false;
        event.preventDefault();
        view.dispatch(view.state.replaceSelection(event.data.replace(/\r\n?/g, '\n')),
          {scrollIntoView: true, userEvent: 'input.type'});
        return true;
      }
    })),
    keymap.of([...editingKeys, ...markdownKeymap, ...baseKeymap, ...historyKeymap]),
    EditorView.updateListener.of(update => {
      if (silent || (!update.docChanged && !update.selectionSet)) return;
      sync(update.view, update.docChanged);
      if (!update.docChanged) textarea.dispatchEvent(new Event('selectionchange'));
    })
  ];
  const stateFor = doc => EditorState.create({doc, extensions});
  const view = new EditorView({state: stateFor(textarea.value), parent: wrapper});
  wrapper.hidden = textarea.hidden;
  return {
    view,
    setText(text) {
      renderer.release();
      silent = true;
      try {
        view.setState(stateFor(text));
        sync(view, false);
        view.scrollDOM.scrollTop = 0;
      } finally { silent = false; }
    },
    // The cursor, scroll position and undo history, to return to this text later.
    snapshot() { return {state: view.state, scroll: view.scrollDOM.scrollTop}; },
    // Returns false, changing nothing, if the text has changed since the snapshot.
    restore(snapshot, text) {
      if (snapshot.state.doc.toString() !== text) return false;
      renderer.release();
      silent = true;
      try {
        view.setState(snapshot.state);
        sync(view, false);
      } finally { silent = false; }
      view.requestMeasure({read() {}, write() { view.scrollDOM.scrollTop = snapshot.scroll; }});
      return true;
    },
    // Apply a newer saved version without moving the reader: change only the lines
    // that differ, so the selection and undo history in unchanged text stay put.
    replaceText(text) {
      const old = view.state.doc.toString();
      if (old === text) return;
      silent = true;
      try {
        view.dispatch({changes: lineChanges(old, text), annotations: Transaction.addToHistory.of(false)});
        sync(view, false);
      } finally { silent = false; }
    },
    reveal(position, end = position, {top = false} = {}) {
      const at = n => Math.min(n, view.state.doc.length);
      view.dispatch({selection: {anchor: at(position), head: at(end)},
        effects: EditorView.scrollIntoView(at(position), top ? {y: 'start', yMargin: 12} : {})});
      view.focus();
    },
    setVisible(visible) {
      wrapper.hidden = !visible;
      if (visible) view.requestMeasure();
    },
    focus() { view.focus(); },
    // Obsidian's "Strict line breaks" setting. Off, a single newline is a line break.
    // It applies to Reading view only, as in Obsidian. Returns whether it changed.
    setLineBreaks(value) {
      const changed = value !== strict;
      strict = value;
      return changed;
    },
    // Where the cursor is on screen, to place link suggestions beside it.
    caretCoords() {
      try { return view.coordsAtPos(view.state.selection.main.head); } catch { return null; }
    },
    replaceRange(from, to, text) {
      view.dispatch({changes: {from, to, insert:text}, selection:EditorSelection.cursor(from + text.length), userEvent:'input'});
    },
    renderRead(parent, text) {
      parent.classList.add('sv-markdown');
      function draw(source) {
        renderer.render(parent, source, false, (from, insert) => {
          view.dispatch({changes: {from, to: from + 1, insert}, userEvent: 'input'});
          draw(view.state.doc.toString());
        }, {breaks: !strict, reading: true});
      }
      draw(text);
    }
  };
}

// Obsidian properties must be a YAML mapping of names to values.
function checkProperties(text) {
  if (!text.replace(/^\s*#.*$/gm, '').trim()) return '';
  try {
    const value = loadYaml(text);
    if (value == null || (typeof value === 'object' && !Array.isArray(value))) return '';
    return 'Properties must be written as name: value lines.';
  } catch (error) {
    return 'The properties are not valid YAML' + (error.mark ? ' (line ' + (error.mark.line + 1) + ')' : '') +
      ': ' + (error.reason || error.message) + '.';
  }
}

// The aliases a note's properties give it (Obsidian also reads the older "alias").
function aliases(yaml) {
  try {
    const value = loadYaml(yaml);
    const list = value?.aliases ?? value?.alias;
    return (Array.isArray(list) ? list : list == null ? [] : [list])
      .filter(item => typeof item === 'string' || typeof item === 'number').map(String)
      .map(item => item.trim()).filter(Boolean);
  } catch { return []; }
}

window.SpielEditor = {create, checkProperties, aliases};
