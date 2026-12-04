import MarkdownIt from 'markdown-it';
import mark from 'markdown-it-mark';
import footnote from 'markdown-it-footnote';
import DOMPurify from 'dompurify';
import {mathjax} from 'mathjax-full/js/mathjax.js';
import {TeX} from 'mathjax-full/js/input/tex.js';
import {SVG} from 'mathjax-full/js/output/svg.js';
import {liteAdaptor} from 'mathjax-full/js/adaptors/liteAdaptor.js';
import {RegisterHTMLHandler} from 'mathjax-full/js/handlers/html.js';
import {SafeHandler} from 'mathjax-full/js/ui/safe/SafeHandler.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';
import 'mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js';
import 'mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import 'mathjax-full/js/input/tex/braket/BraketConfiguration.js';

const adaptor = liteAdaptor();
SafeHandler(RegisterHTMLHandler(adaptor));
const formulas = mathjax.document('', {
  safeOptions: {allow: {URLs: 'none', classes: 'none', cssIDs: 'none', styles: 'none'}},
  InputJax: new TeX({packages: ['base', 'ams', 'newcommand', 'boldsymbol', 'braket'], maxMacros: 1000}),
  OutputJax: new SVG({fontCache: 'none'})
});
// HTML in notes is rendered, as in Obsidian, after the same kind of sanitizing
// Obsidian applies (DOMPurify): no scripts, event handlers or forms. Elements that
// would load from another site are removed too, since SpielVault talks only to GitHub.
const md = new MarkdownIt({html: true, linkify: true}).use(mark).use(footnote);
const sanitizing = {
  FORBID_TAGS: ['style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'video', 'audio', 'source', 'track',
    'link', 'meta', 'base', 'form', 'picture', 'portal'],
  FORBID_ATTR: ['srcset', 'action', 'formaction', 'background', 'poster', 'ping', 'xlink:href']
};
// Link only addresses written with their scheme (https://…), as Obsidian does.
md.linkify.set({fuzzyLink: false, fuzzyEmail: false, fuzzyIP: false});
// Reading view numbers footnotes in order; Live Preview shows each label.
md.renderer.rules.footnote_caption = (tokens, i, options, env) => {
  const {id, subId, label} = tokens[i].meta;
  return env.footnoteLabels ? label : String(id + 1) + (subId > 0 ? ':' + subId : '');
};

// Obsidian syntax that Markdown lacks. Each becomes a slot, filled in by render().
// #tag: after a space or at the start, letters, digits, _ / and -, not all digits.
md.inline.ruler.push('vault_tag', (state, silent) => {
  const {pos} = state;
  if (state.src[pos] !== '#' || (pos > 0 && !/\s/.test(state.src[pos - 1]))) return false;
  const match = /^#([\p{L}\p{N}_/-]+)/u.exec(state.src.slice(pos, state.posMax));
  if (!match || /^\d+$/.test(match[1])) return false;
  if (!silent) state.push('vault_tag', '', 0).content = match[1];
  state.pos += match[0].length;
  return true;
});
// %%comment%%, within a paragraph.
md.inline.ruler.before('emphasis', 'vault_comment', (state, silent) => {
  if (!state.src.startsWith('%%', state.pos)) return false;
  const end = state.src.indexOf('%%', state.pos + 2);
  if (end < 0 || end + 2 > state.posMax) return false;
  if (!silent) state.push('vault_comment', '', 0).content = state.src.slice(state.pos, end + 2);
  state.pos = end + 2;
  return true;
});
// A block ID, ^id, at the end of a line.
md.inline.ruler.push('vault_block_id', (state, silent) => {
  const {pos} = state;
  if (state.src[pos] !== '^' || (pos > 0 && !/[ \t]/.test(state.src[pos - 1]))) return false;
  const match = /^\^[A-Za-z0-9-]+(?=[ \t]*(?:\n|$))/.exec(state.src.slice(pos, state.posMax));
  if (!match) return false;
  if (!silent) state.push('vault_block_id', '', 0).content = match[0];
  state.pos += match[0].length;
  return true;
});
// A comment that starts a block and may run over several lines and paragraphs.
md.block.ruler.before('paragraph', 'vault_comment_block', (state, start, end, silent) => {
  const line = n => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]);
  if (!line(start).startsWith('%%')) return false;
  let last = start, text = line(start).slice(2);
  while (!text.includes('%%')) {
    if (++last >= end) return false;
    text += '\n' + line(last);
  }
  if (text.slice(text.indexOf('%%') + 2).trim()) return false; // Text follows: an inline comment.
  if (silent) return true;
  const token = state.push('vault_comment_block', '', 0);
  token.block = true;
  token.content = '%%' + text;
  token.map = [start, last + 1];
  state.line = last + 1;
  return true;
});

// Math and vault links are parsed as tokens before Markdown escapes are applied.
// Code spans and fences already consume their contents literally.
md.inline.ruler.before('image', 'vault_reference', (state, silent) => {
  const source = state.src.slice(state.pos);
  const match = /^(!?)\[\[([^\]\n]+)\]\]/.exec(source);
  if (!match) return false;
  if (!silent) {
    const token = state.push(match[1] ? 'vault_image' : 'vault_link', '', 0);
    token.content = match[2];
  }
  state.pos += match[0].length;
  return true;
});
function endDelimiter(source, delimiter, offset) {
  let pos = offset;
  while ((pos = source.indexOf(delimiter, pos)) !== -1) {
    let start = pos;
    while (start > 0 && source[start - 1] === '\\') start--;
    if ((pos - start) % 2 === 0) return pos;
    pos += delimiter.length;
  }
  return -1;
}
md.inline.ruler.before('escape', 'tex', (state, silent) => {
  if (state.src[state.pos] !== '$') return false;
  const delimiter = state.src.startsWith('$$', state.pos) ? '$$' : '$';
  const start = state.pos + delimiter.length;
  const end = endDelimiter(state.src, delimiter, start);
  if (end <= start || end >= state.posMax) return false;
  const tex = state.src.slice(start, end);
  if (delimiter === '$' && (/^\s|\s$/.test(tex) || tex.includes('\n'))) return false;
  if (!silent) {
    const token = state.push(delimiter === '$' ? 'tex_inline' : 'tex_display', '', 0);
    token.content = tex;
  }
  state.pos = end + delimiter.length;
  return true;
});
md.block.ruler.before('fence', 'display_math', (state, start, end, silent) => {
  const lineText = n => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]);
  const first = lineText(start);
  if (!first.startsWith('$$')) return false;
  let tex = first.slice(2);
  let line = start;
  while (endDelimiter(tex, '$$', 0) === -1 && line + 1 < end) tex += '\n' + lineText(++line);
  const close = endDelimiter(tex, '$$', 0);
  if (close < 0 || tex.slice(close + 2).trim()) return false;
  if (silent) return true;
  const token = state.push('tex_display', '', 0);
  token.block = true;
  token.content = tex.slice(0, close).trim();
  token.map = [start, line + 1];
  state.line = line + 1;
  return true;
}, {alt: ['paragraph', 'blockquote', 'list']});

function slot(type, value, env) {
  const id = env.slots.push({type, value}) - 1;
  return '<span data-slot="' + id + '"></span>';
}
for (const type of ['vault_link', 'vault_image', 'tex_inline', 'tex_display', 'vault_tag', 'vault_comment',
  'vault_comment_block', 'vault_block_id']) {
  md.renderer.rules[type] = (tokens, i, options, env) => slot(type, tokens[i].content, env);
}
md.renderer.rules.image = (tokens, i, options, env) => {
  const token = tokens[i];
  // markdown-it percent-encodes Markdown image paths; vault files use the literal name.
  // Wikilink embeds are never decoded, because their names are already literal.
  let src = token.attrGet('src');
  try { src = decodeURIComponent(src); } catch { /* Keep a malformed escape as written. */ }
  return slot('vault_image', src + '|' + token.content, env);
};
md.renderer.rules.list_item_open = (tokens, i, options, env, renderer) => {
  const token = tokens[i];
  if (token.map) token.attrSet('data-source-line', String(token.map[0]));
  return renderer.renderToken(tokens, i, options);
};

export function blocks(source) {
  // Treat list/table/quote nodes as one block so their rendered HTML is valid.
  return md.parse(source, {}).filter(token => token.level === 0 && token.map)
    .map(token => ({startLine: token.map[0] + 1, endLine: token.map[1], type: token.type}));
}

// A standard Markdown link holds a URL-encoded path, optionally with #fragment.
// Vault paths use the literal name, so decode each part once.
function linkTarget(href) {
  const decode = part => { try { return decodeURIComponent(part); } catch { return part; } };
  const hash = href.indexOf('#');
  return hash < 0 ? decode(href) : decode(href.slice(0, hash)) + '#' + decode(href.slice(hash + 1));
}

// The part of a note an embed shows: all of it, the section under a heading (to
// the next heading of the same or a higher level), or the line with a block ID.
export function section(text, fragment = '') {
  const body = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    .replace(/^---\n[\s\S]*?\n(?:---|\.\.\.)(?:\n|$)/, '');
  if (!fragment) return body;
  const lines = body.split('\n');
  if (fragment.startsWith('^')) {
    const id = ' ' + fragment;
    const at = lines.findIndex(line => line.trimEnd().endsWith(id) || line.trim() === fragment);
    if (at < 0) return null;
    if (lines[at].trim() !== fragment) return lines[at];
    let from = at; // A lone ^id names the block above it.
    while (from > 0 && lines[from - 1].trim()) from--;
    return lines.slice(from, at + 1).join('\n');
  }
  const wanted = fragment.split('#').pop().trim().toLowerCase();
  const heading = line => /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
  const at = lines.findIndex(line => heading(line)?.[2].trim().toLowerCase() === wanted);
  if (at < 0) return null;
  const level = heading(lines[at])[1].length;
  let to = at + 1;
  while (to < lines.length && !(heading(lines[to]) && heading(lines[to])[1].length <= level)) to++;
  return lines.slice(at, to).join('\n');
}

// Callout types Obsidian knows, grouped by color, and the default for others.
const calloutKinds = {
  note: 'blue', info: 'blue', todo: 'blue',
  abstract: 'cyan', summary: 'cyan', tldr: 'cyan', tip: 'cyan', hint: 'cyan', important: 'cyan',
  success: 'green', check: 'green', done: 'green',
  question: 'yellow', help: 'yellow', faq: 'yellow',
  warning: 'orange', caution: 'orange', attention: 'orange',
  failure: 'red', fail: 'red', missing: 'red', danger: 'red', error: 'red', bug: 'red',
  example: 'purple', quote: 'gray', cite: 'gray'
};
// Turn quotes that start with [!type] into callouts: a title (the rest of the
// first line, or the type), and a fold for [!type]- (closed) or [!type]+ (open).
function callouts(fragment) {
  for (const quote of [...fragment.querySelectorAll('blockquote')]) {
    const first = quote.firstElementChild;
    const lead = first?.tagName === 'P' ? first.firstChild : null;
    const match = lead?.nodeType === 3 && /^\[!([^\]\s]+)\]([+-]?)[ \t]*/.exec(lead.textContent);
    if (!match) continue;
    lead.textContent = lead.textContent.slice(match[0].length);
    const title = document.createElement('span');
    title.className = 'callout-title-inner';
    while (first.firstChild) {
      const node = first.firstChild;
      if (node.nodeName === 'BR') { node.remove(); break; }
      if (node.nodeType === 3 && node.textContent.includes('\n')) {
        const at = node.textContent.indexOf('\n');
        title.append(node.textContent.slice(0, at));
        node.textContent = node.textContent.slice(at + 1);
        break;
      }
      title.append(node);
    }
    if (first.firstChild?.nodeType === 3) first.firstChild.textContent = first.firstChild.textContent.replace(/^\n/, '');
    if (!first.textContent.trim() && !first.querySelector('img,svg,input,button,span[data-slot]')) first.remove();
    const type = match[1].toLowerCase();
    if (!title.textContent.trim() && !title.querySelector('*')) title.textContent = type[0].toUpperCase() + type.slice(1);
    const box = document.createElement(match[2] ? 'details' : 'div');
    box.className = 'callout';
    box.dataset.callout = type;
    box.dataset.color = calloutKinds[type] || 'blue';
    if (match[2] === '+') box.open = true;
    const head = document.createElement(match[2] ? 'summary' : 'div');
    head.className = 'callout-title';
    head.append(title);
    const content = document.createElement('div');
    content.className = 'callout-content';
    content.append(...quote.childNodes);
    box.append(head, content);
    quote.replaceWith(box);
  }
}
const imageFile = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|heic|heif|tiff?)$/i;
const otherFile = /\.(?:pdf|mp3|m4a|wav|ogg|flac|mp4|webm|mov|canvas|base|excalidraw)$/i;
// [[Note#Heading]] reads "Note > Heading", and [[#Heading]] reads "Heading".
const linkLabel = target => target.replace(/^#/, '').replace(/#/g, ' > ');

export function makeRenderer(callbacks) {
  const resources = new Set();
  const images = new Map();
  let generation = 0;
  function release() {
    generation++;
    for (const url of resources) URL.revokeObjectURL(url);
    resources.clear();
    images.clear();
  }
  function imageURL(path) {
    if (images.has(path)) return images.get(path);
    const requestedGeneration = generation;
    const pending = Promise.resolve().then(() => callbacks.loadImage?.(path)).then(result => {
      if (generation !== requestedGeneration) return null;
      if (result instanceof Blob) {
        const url = URL.createObjectURL(result);
        resources.add(url);
        return url;
      }
      if (typeof result === 'string' && /^(blob:|data:image\/(?:png|jpeg|gif|webp);base64,)/i.test(result)) return result;
      return null;
    });
    images.set(path, pending);
    // A failed download may succeed when connectivity recovers.
    pending.then(url => { if (!url && images.get(path) === pending) images.delete(path); },
      () => { if (images.get(path) === pending) images.delete(path); });
    return pending;
  }
  function renderImage(node, reference) {
    const [target, label = ''] = reference.split('|');
    const img = document.createElement('img');
    img.alt = label || target;
    const size = /^(\d{1,4})(?:x(\d{1,4}))?$/.exec(label);
    if (size) {
      img.width = Number(size[1]);
      if (size[2]) img.height = Number(size[2]);
      img.alt = target;
    }
    // Resolve images exclusively through the vault adapter.
    if (!target || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) {
      node.textContent = img.alt;
      return;
    }
    const requestedGeneration = generation;
    const targetPath = md.utils.unescapeAll(target);
    node.textContent = img.alt;
    imageURL(targetPath).then(url => {
      if (requestedGeneration !== generation || !node.isConnected) return;
      if (url) { img.src = url; node.replaceChildren(img); }
    }).catch(() => { node.title = 'Image unavailable in this vault'; });
  }
  function renderFormula(node, value, display) {
    try {
      // The restricted TeX package list omits HTML, URLs, and dynamic extension loading.
      const result = formulas.convert(value, {display, em: 16, ex: 8, containerWidth: 1280});
      node.innerHTML = adaptor.outerHTML(result);
      node.setAttribute('aria-label',value);
      node.className = display ? 'sv-equation display' : 'sv-equation';
    } catch { node.textContent = (display ? '$$' : '$') + value + (display ? '$$' : '$'); }
  }
  // Live Preview always keeps source lines apart; Reading view follows Obsidian's
  // "Strict line breaks" setting, so only it passes breaks: false.
  // Reading view also hides comments and block IDs, which Live Preview dims.
  function render(parent, source, inline = false, toggleTask, options = {}) {
    const {breaks = true, reading = false, depth = 0, footnotes = null} = options;
    const env = {slots: [], docId: reading ? 'read' : 'live'};
    // A Live Preview block is rendered alone; give it the note's footnote labels.
    if (footnotes) {
      env.footnoteLabels = true;
      env.footnotes = {refs: Object.fromEntries([...footnotes].map(label => [':' + label, -1]))};
    }
    const template = document.createElement('template');
    // MarkdownIt escapes raw HTML and disallows unsafe URL schemes.
    md.set({breaks});
    template.innerHTML = DOMPurify.sanitize(inline ? md.renderInline(source, env) : md.render(source, env), sanitizing);
    const fragment = template.content;
    // An <img> written in HTML shows a vault image; one from another site shows its alt text.
    for (const img of fragment.querySelectorAll('img')) {
      const src = img.getAttribute('src') || '';
      img.removeAttribute('src');
      if (/^data:image\/(?:png|jpeg|gif|webp);base64,/i.test(src)) { img.src = src; continue; }
      if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) {
        img.replaceWith(img.alt || '');
        continue;
      }
      let path = src;
      try { path = decodeURIComponent(src); } catch { /* Keep a malformed escape as written. */ }
      const requested = generation;
      imageURL(path).then(url => { if (url && requested === generation) img.src = url; });
    }
    if (footnotes) fragment.querySelectorAll('.footnotes, .footnotes-sep').forEach(node => node.remove());
    for (const a of fragment.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href');
      if (a.closest('.footnote-ref') || a.classList.contains('footnote-backref')) {
        a.onclick = event => {
          event.preventDefault();
          parent.querySelector('[id="' + href.slice(1) + '"]')?.scrollIntoView({block: 'center'});
        };
      } else if (/^https?:\/\//i.test(href)) {
        a.target = '_blank'; a.rel = 'noopener noreferrer';
      } else {
        a.removeAttribute('href');
        if (!/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) {
          a.href = '#';
          a.onclick = event => {event.preventDefault(); callbacks.openLink?.(linkTarget(href), {relative: true});};
        }
      }
    }
    const lines = source.split('\n');
    const offsets = [0];
    for (const line of lines) offsets.push(offsets.at(-1) + line.length + 1);
    for (const li of fragment.querySelectorAll('li')) {
      const sourceLine = Number(li.dataset.sourceLine);
      li.removeAttribute('data-source-line');
      const line = li.firstElementChild?.tagName === 'P' ? li.firstElementChild : li;
      const text = line.firstChild;
      // Any single character marks a task; only x and X are struck through.
      const task = text?.nodeType === Node.TEXT_NODE && /^\[(.)\](?:\s|$)/.exec(text.textContent);
      if (!task) continue;
      const check = document.createElement('input');
      check.type = 'checkbox'; check.checked = task[1] !== ' ';
      check.setAttribute('aria-label', text.textContent.slice(task[0].length).trim() || 'Task');
      const marker = /^[>\s]*(?:[-+*]|\d+[.)])\s+\[(.)\]/.exec(lines[sourceLine]);
      if (toggleTask && marker) {
        const pos = offsets[sourceLine] + marker[0].length - 2;
        check.onchange = () => toggleTask(pos, check.checked ? 'x' : ' ');
      } else check.disabled = true;
      text.textContent = text.textContent.slice(task[0].length);
      li.classList.add('sv-task');
      // The label is wrapped so that striking it through leaves nested items alone.
      const label = document.createElement('span');
      label.className = 'sv-task-label' + (/[xX]/.test(task[1]) ? ' done' : '');
      while (line.firstChild && !/^(?:UL|OL)$/.test(line.firstChild.nodeName)) label.append(line.firstChild);
      line.prepend(check, label);
    }
    for (const node of fragment.querySelectorAll('[data-slot]')) {
      const slotted = env.slots[Number(node.dataset.slot)];
      node.removeAttribute('data-slot');
      if (!slotted) continue; // A data-slot attribute written in the note's own HTML.
      const {type, value} = slotted;
      if (type === 'vault_link') {
        const [target, alias] = value.split('|');
        const a = document.createElement('button');
        a.type = 'button'; a.className = 'link'; a.textContent = alias || linkLabel(target);
        if (callbacks.linkExists && !callbacks.linkExists(target)) a.classList.add('missing');
        a.onclick = () => callbacks.openLink?.(target);
        node.replaceChildren(a);
      } else if (type === 'vault_image') {
        const name = value.split('|')[0].split('#')[0];
        if (imageFile.test(name) || otherFile.test(name)) renderImage(node, value);
        else renderEmbed(node, value, {breaks, reading, depth});
      } else if (type === 'vault_tag') {
        const tag = document.createElement('button');
        tag.type = 'button'; tag.className = 'tag'; tag.textContent = '#' + value;
        tag.onclick = () => callbacks.openTag?.('#' + value);
        node.replaceChildren(tag);
      } else if (type === 'vault_comment' || type === 'vault_comment_block' || type === 'vault_block_id') {
        if (reading) node.remove();
        else {
          node.className = type === 'vault_block_id' ? 'sv-block-id' : 'sv-comment';
          node.textContent = value;
        }
      }
      else renderFormula(node, value, type === 'tex_display');
    }
    callouts(fragment);
    parent.replaceChildren(fragment);
  }
  // ![[Note]] or ![[Note#Heading]]: the note's text, read-only, one level deep.
  function renderEmbed(node, value, {breaks, reading, depth}) {
    const [target, label] = value.split('|');
    const box = document.createElement('div');
    box.className = 'sv-embed';
    const title = document.createElement('button');
    title.type = 'button'; title.className = 'link sv-embed-title';
    title.textContent = label || linkLabel(target);
    title.onclick = () => callbacks.openLink?.(target);
    const hash = target.indexOf('#');
    const found = callbacks.loadNote?.(hash < 0 ? target : target.slice(0, hash));
    const text = found == null ? null : section(found, hash < 0 ? '' : target.slice(hash + 1));
    box.append(title);
    if (text == null) {
      box.classList.add('missing');
      const note = document.createElement('p');
      note.textContent = '"' + target + '" could not be found.';
      box.append(note);
    } else if (depth < 1) {
      const body = document.createElement('div');
      body.className = 'sv-embed-body';
      // Embedded text is shown as Reading view shows it, in both views.
      render(body, text, false, null, {breaks, reading: true, depth: depth + 1});
      box.append(body);
    }
    node.replaceChildren(box);
  }
  return {render, release};
}
