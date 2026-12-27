#!/usr/bin/env node
// Render a writing Bundle's review.html, import browser-exported reactions,
// or serve the review page with feedback write-back.
// Usage:
//   render-review.mjs render --piece <piece.md> --bundle <bundle-dir> [--out <file>] [--check]
//   render-review.mjs import --bundle <bundle-dir> --file <reactions-export.json>
//   render-review.mjs serve --piece <piece.md> --bundle <bundle-dir> [--port N=8765]
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";

const SCHEMA_VERSION = 1;

function fail(message) {
  process.stderr.write(`render-review: ${message}\n`);
  process.exit(2);
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function readRequiredOrThrow(path, label) {
  if (!existsSync(path)) throw httpError(500, `${label} not found: ${path}`);
  return readFileSync(path, "utf8");
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        args[key] = next;
        i += 1;
      } else {
        args[key] = true;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

function readRequired(path, label) {
  if (!existsSync(path)) fail(`${label} not found: ${path}`);
  return readFileSync(path, "utf8");
}

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function decodeFieldValue(raw) {
  const value = raw.trim();
  if (value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === "string") return parsed;
    } catch {
      // Fall through to the raw value.
    }
  }
  return value;
}

function parseFields(lines) {
  const fields = {};
  const body = [];
  let fieldsDone = false;
  for (const line of lines) {
    if (!fieldsDone) {
      const match = /^- ([a-z][a-z-]*):\s?(.*)$/.exec(line);
      if (match) {
        fields[match[1]] = decodeFieldValue(match[2]);
        continue;
      }
      if (line.trim() !== "") fieldsDone = true;
    }
    body.push(line);
  }
  return { fields, body };
}

// Split markdown into records introduced by `## C-123`, `### A-123 for C-123`,
// `### V-123 for C-123` (critique) or `## R-123` (trace).
function parseRecords(text, kinds) {
  const records = [];
  let current = null;
  const flush = () => {
    if (current) records.push(current);
    current = null;
  };
  for (const line of text.split(/\r?\n/)) {
    let match = null;
    let kind = null;
    if (kinds.comment && (match = /^## (C-\d+)\s*$/.exec(line))) {
      kind = "comment";
    } else if (kinds.alternative && (match = /^### (A-\d+)(?:\s+for\s+(C-\d+))?\s*$/.exec(line))) {
      kind = "alternative";
    } else if (kinds.validation && (match = /^### (V-\d+)(?:\s+for\s+(C-\d+))?\s*$/.exec(line))) {
      kind = "validation";
    } else if (kinds.reaction && (match = /^## (R-[A-Za-z0-9-]+)\s*$/.exec(line))) {
      kind = "reaction";
    }
    if (match) {
      flush();
      current = {
        kind,
        id: match[1],
        forId: match[2] ?? null,
        lines: [],
      };
      continue;
    }
    if (current) current.lines.push(line);
  }
  flush();
  for (const record of records) {
    const { fields, body } = parseFields(record.lines);
    record.fields = fields;
    record.body = body;
  }
  return records;
}

function requireFields(record, required, errors) {
  for (const key of required) {
    if (!record.fields[key]) {
      errors.push(`${record.id}: missing required field "${key}"`);
    }
  }
}

function slugify(text, counts) {
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "section";
  const seen = (counts.get(base) ?? 0) + 1;
  counts.set(base, seen);
  return seen === 1 ? base : `${base}-${seen}`;
}

function inlineFormat(text) {
  let html = escapeHtml(text);
  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  return html;
}

function renderSegment(text, start, comments, inCode) {
  const end = start + text.length;
  const overlaps = comments
    .filter((c) => c.range && c.range.start < end && c.range.end > start)
    .sort((a, b) => a.range.start - b.range.start);
  if (overlaps.length === 0) {
    return inCode ? escapeHtml(text) : inlineFormat(text);
  }
  // Merge overlapping ranges at segment boundaries: identical anchors from
  // two Guardians become one mark carrying both IDs, never an empty mark.
  const points = new Set([start, end]);
  for (const comment of overlaps) {
    points.add(Math.max(start, comment.range.start));
    points.add(Math.min(end, comment.range.end));
  }
  const sorted = [...points].sort((a, b) => a - b);
  let html = "";
  for (let p = 0; p < sorted.length - 1; p += 1) {
    const segStart = sorted[p];
    const segEnd = sorted[p + 1];
    if (segEnd <= segStart) continue;
    const segment = text.slice(segStart - start, segEnd - start);
    const covering = overlaps.filter(
      (c) => c.range.start <= segStart && c.range.end >= segEnd,
    );
    const inner = inCode ? escapeHtml(segment) : inlineFormat(segment);
    if (covering.length === 0) {
      html += inner;
    } else {
      const ids = covering.map((c) => c.id).join(" ");
      html += `<mark class="anchor" data-comment="${escapeHtml(ids)}" title="${escapeHtml(ids)}">${inner}</mark>`;
    }
  }
  return html;
}

function renderPiece(text, comments, threadForBlock = null) {
  const lines = text.split(/\r?\n/);
  const offsets = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    offsets.push(offset);
    offset += line.length + 1;
  }
  const slugCounts = new Map();
  const html = [];
  const emittedThreads = new Set();
  const emitThreads = (parts) => {
    if (!threadForBlock) return;
    const inBlock = comments.filter(
      (c) =>
        c.range &&
        !emittedThreads.has(c.id) &&
        parts.some((p) => c.range.start < p.start + p.text.length && c.range.end > p.start),
    );
    if (inBlock.length === 0) return;
    for (const c of inBlock) emittedThreads.add(c.id);
    html.push(threadForBlock(inBlock));
  };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].replace(/\r$/, "");
    const start = offsets[i] ?? 0;
    if (/^\s*$/.test(line)) {
      i += 1;
      continue;
    }
    if (/^```/.test(line)) {
      const body = [];
      let blockStart = start + line.length + 1;
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) {
        body.push({ text: lines[i].replace(/\r$/, ""), start: blockStart });
        blockStart += lines[i].length + 1;
        i += 1;
      }
      i += 1; // closing fence (or EOF)
      const inner = body
        .map((part) => renderSegment(part.text, part.start, comments, true))
        .join("\n");
      html.push(`<pre>${inner}</pre>`);
      emitThreads(body);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const headingText = heading[2];
      const headingStart = start + line.indexOf(headingText);
      const id = slugify(headingText, slugCounts);
      html.push(
        `<h${level} id="${id}">${renderSegment(headingText, headingStart, comments, false)}</h${level}>`,
      );
      emitThreads([{ text: headingText, start: headingStart }]);
      i += 1;
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\./.test(line);
      const isItem = (candidate) =>
        /^\s*([-*]|\d+\.)\s+/.test(candidate) &&
        /^\s*\d+\./.test(candidate) === ordered;
      const items = [];
      const itemParts = [];
      while (i < lines.length) {
        if (/^\s*$/.test(lines[i])) {
          // Loose list: blank lines between items keep one list element.
          let j = i;
          while (j < lines.length && /^\s*$/.test(lines[j])) j += 1;
          if (j < lines.length && isItem(lines[j])) {
            i = j;
            continue;
          }
          break;
        }
        if (!isItem(lines[i])) break;
        const itemLine = lines[i].replace(/\r$/, "");
        const marker = /^\s*([-*]|\d+\.)\s+/.exec(itemLine)[0];
        const itemText = itemLine.slice(marker.length);
        const itemStart = (offsets[i] ?? 0) + marker.length;
        itemParts.push({ text: itemText, start: itemStart });
        items.push(`<li>${renderSegment(itemText, itemStart, comments, false)}</li>`);
        i += 1;
      }
      html.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
      emitThreads(itemParts);
      continue;
    }
    const parts = [];
    while (
      i < lines.length &&
      !/^\s*$/.test(lines[i]) &&
      !/^```/.test(lines[i]) &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*([-*]|\d+\.)\s+/.test(lines[i])
    ) {
      parts.push({ text: lines[i].replace(/\r$/, ""), start: offsets[i] ?? 0 });
      i += 1;
    }
    let rendered = "";
    parts.forEach((part, index) => {
      if (index > 0) rendered += "\n";
      rendered += renderSegment(part.text, part.start, comments, false);
    });
    html.push(`<p>${rendered}</p>`);
    emitThreads(parts);
  }
  return html.join("\n");
}

function allOccurrences(text, needle) {
  const starts = [];
  let from = 0;
  for (;;) {
    const found = text.indexOf(needle, from);
    if (found < 0) return starts;
    starts.push(found);
    from = found + Math.max(1, needle.length);
  }
}

function diffLines(aLines, bLines) {
  let prefix = 0;
  while (
    prefix < aLines.length &&
    prefix < bLines.length &&
    aLines[prefix] === bLines[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < aLines.length - prefix &&
    suffix < bLines.length - prefix &&
    aLines[aLines.length - 1 - suffix] === bLines[bLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  const aMid = aLines.slice(prefix, aLines.length - suffix);
  const bMid = bLines.slice(prefix, bLines.length - suffix);
  const ops = [];
  for (let k = 0; k < prefix; k += 1) ops.push([" ", aLines[k]]);
  if (aMid.length * bMid.length > 4_000_000) {
    for (const line of aMid) ops.push(["-", line]);
    for (const line of bMid) ops.push(["+", line]);
  } else {
    const n = aMid.length;
    const m = bMid.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let r = n - 1; r >= 0; r -= 1) {
      for (let c = m - 1; c >= 0; c -= 1) {
        dp[r][c] =
          aMid[r] === bMid[c]
            ? dp[r + 1][c + 1] + 1
            : Math.max(dp[r + 1][c], dp[r][c + 1]);
      }
    }
    let r = 0;
    let c = 0;
    while (r < n && c < m) {
      if (aMid[r] === bMid[c]) {
        ops.push([" ", aMid[r]]);
        r += 1;
        c += 1;
      } else if (dp[r + 1][c] >= dp[r][c + 1]) {
        ops.push(["-", aMid[r]]);
        r += 1;
      } else {
        ops.push(["+", bMid[c]]);
        c += 1;
      }
    }
    while (r < n) {
      ops.push(["-", aMid[r]]);
      r += 1;
    }
    while (c < m) {
      ops.push(["+", bMid[c]]);
      c += 1;
    }
  }
  for (let k = suffix; k > 0; k -= 1) ops.push([" ", aLines[aLines.length - k]]);
  return ops;
}

function bodyHtml(record) {
  const lines = record.body.map((line) => line.replace(/^#{2,6}\s+/, "").trim()).filter(Boolean);
  return lines.map((line) => `<p>${inlineFormat(line)}</p>`).join("\n");
}

function candidateText(record) {
  const lines = record.body;
  const fenceStart = lines.findIndex((line) => /^```diff\b/.test(line.trim()));
  if (fenceStart >= 0) {
    const candidate = [];
    for (let i = fenceStart + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^```/.test(line.trim())) break;
      if (line.startsWith("+") && !line.startsWith("+++")) candidate.push(line.slice(1));
      else if (line.startsWith(" ")) candidate.push(line.slice(1));
    }
    return candidate.join("\n").trim();
  }
  const quoted = lines
    .map((line) => line.replace(/^\s*>\s?/, ""))
    .filter((line, index, arr) => line.trim() !== "" || arr.slice(0, index).some((l) => l.trim() !== ""));
  return quoted.join("\n").trim();
}

const CSS = `
body{font:16px/1.55 system-ui,sans-serif;margin:0;color:#1a1a1a;background:#fff}
header{padding:.8rem 1.5rem;border-bottom:1px solid #ddd;position:sticky;top:0;background:#fff;z-index:2}
article.piece{padding:1rem 2rem 3rem;max-width:46rem;margin:0 auto}
mark.anchor{background:#ffe58a;cursor:pointer;border-radius:2px;padding:0 1px}
mark.anchor.selected{background:#ffb020}
.thread{border:1px solid #e3e3e3;border-left:4px solid #888;border-radius:6px;background:#fffdf4;margin:.4rem 0 1rem;padding:.45rem .7rem;font-size:.92rem}
.thread.P0{border-left-color:#c00}.thread.P1{border-left-color:#e67e22}.thread.P2{border-left-color:#d4ac0d}
.thread-head{display:flex;flex-wrap:wrap;gap:.35rem;align-items:center}
.thread-head .meta{margin-right:auto}
.thread-body{margin-top:.5rem}
.thread blockquote{margin:.4rem 0;padding:.3rem .6rem;border-left:3px solid #ffe58a;background:#fffbe6}
.thread button{padding:.18rem .5rem;cursor:pointer;font-size:.85rem}
.thread button[aria-pressed="true"]{background:#1a1a1a;color:#fff}
.thread button.chosen{background:#137333;color:#fff;border-color:#137333}
.meta{font-size:.82rem;color:#555}
.diff{font-family:ui-monospace,monospace;font-size:.88rem;margin:.4rem 0}
.diff-block{font-family:ui-monospace,monospace;font-size:.85rem;background:#fff;border:1px solid #ddd;padding:.4rem .6rem}
.diff-block .diff-del,.diff-block .diff-add,.diff-block .diff-meta{display:block;padding:0 .2rem}
.diff-block .diff-meta{color:#666}
.diff-del{background:#fce8e6;color:#7a1f1a;padding:.1rem .4rem}
.diff-add{background:#e6f4ea;color:#137333;padding:.1rem .4rem}
.alternative{border-top:1px dashed #ccc;padding-top:.4rem;margin-top:.4rem}
input[type=text],textarea{width:100%;margin:.2rem 0 .4rem;padding:.3rem;font:inherit;font-size:.9rem;box-sizing:border-box}
button{padding:.4rem .8rem;cursor:pointer}
details{margin:.5rem 0}pre{background:#f6f6f6;padding:.6rem;overflow:auto;font-size:.82rem}
pre .add{color:#137333}pre .del{color:#b3261e}
section.abstracts{max-width:46rem;margin:0 auto;padding:0 2rem 3rem}
.thread.is-filtered{display:none}
.filter-bar{margin-top:.4rem;font-size:.9rem;display:flex;gap:1rem;align-items:center}
.selection-bar{position:fixed;z-index:5;top:76px;right:8px;display:flex;flex-wrap:wrap;gap:.35rem;align-items:center;background:#fff;border:1px solid #ccc;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,.18);padding:.45rem .6rem;font-size:.9rem;max-width:94vw}
.selection-bar.has-selection{display:flex}
.selection-bar input[type=text]{width:13rem;margin:0}
.selection-bar button{padding:.2rem .5rem}
.selection-bar button:disabled{opacity:.45;cursor:default}
#selection-list{margin:.2rem 0 0;padding-left:1.2rem;width:100%}
`;

const JS = `
var threadState={};
var WRITE_TOKEN=window.__WRITE_TOKEN__||null;
var saveTimer=null;
function setSaveStatus(text){
  var el=document.getElementById('save-status');
  if(el){el.textContent=text;}
}
function buildPayload(){
  var reactions=[];
  document.querySelectorAll('.thread[data-thread-for]').forEach(function(thread){
    var target=thread.dataset.threadFor;
    var state=threadState[target]||{decision:'',alternativeId:null,pin:false};
    function field(name){var el=thread.querySelector('[data-field="'+name+'"]');return el?el.value.trim():'';}
    var reason=field('reason');
    var comment=field('comment');
    var suggestion=field('suggestion');
    if(state.decision||state.pin||reason||comment||suggestion){
      reactions.push({target:target,decision:state.decision||'comment',alternativeId:state.alternativeId||null,pin:!!state.pin,reason:reason,comment:comment,suggestion:suggestion});
    }
  });
  return {schemaVersion:1,piece:document.getElementById('piece-name').textContent,reactions:reactions,passRequests:passRequests,selectionComments:selectionComments};
}
function autosave(){
  if(!WRITE_TOKEN){return;}
  clearTimeout(saveTimer);
  setSaveStatus('Saving…');
  saveTimer=setTimeout(function(){
    fetch('/reactions',{method:'POST',headers:{'content-type':'application/json','x-write-token':WRITE_TOKEN},body:JSON.stringify(buildPayload())})
      .then(function(response){if(!response.ok){throw new Error('save failed');}return response.json();})
      .then(function(result){setSaveStatus('Saved · '+result.imported+' imported');})
      .catch(function(){setSaveStatus('Save failed — use Export reactions JSON');});
  },300);
}
function applyDirect(alternativeId,button){
  if(!WRITE_TOKEN||!alternativeId){return;}
  fetch('/apply-suggestion',{method:'POST',headers:{'content-type':'application/json','x-write-token':WRITE_TOKEN},body:JSON.stringify({alternativeId:alternativeId})})
    .then(function(response){if(!response.ok){throw new Error('apply failed');}return response.json();})
    .then(function(){if(button){button.textContent='Applied ✓';}})
    .catch(function(){setSaveStatus('Apply failed — see Export');});
}
function openThread(thread,focusComment){
  var body=thread.querySelector('.thread-body');
  body.hidden=false;
  var toggle=thread.querySelector('.thread-toggle');
  if(toggle){toggle.setAttribute('aria-expanded','true');}
  if(focusComment){
    var field=thread.querySelector('[data-field="comment"]');
    if(field){field.focus();}
  }
}
function stateFor(target){
  if(!threadState[target]){threadState[target]={target:target,decision:'',alternativeId:null,pin:false};}
  return threadState[target];
}
document.querySelectorAll('mark.anchor').forEach(function(mark){
  mark.addEventListener('click',function(){
    document.querySelectorAll('mark.anchor.selected').forEach(function(m){m.classList.remove('selected')});
    mark.classList.add('selected');
    mark.dataset.comment.split(' ').forEach(function(id){
      var thread=document.querySelector('[data-thread-for="'+id+'"]');
      if(thread){openThread(thread,false);thread.scrollIntoView({behavior:'smooth',block:'center'});}
    });
  });
});
document.querySelectorAll('.thread-toggle').forEach(function(button){
  button.addEventListener('click',function(){
    var thread=button.closest('.thread');
    var body=thread.querySelector('.thread-body');
    body.hidden=!body.hidden;
    button.setAttribute('aria-expanded',body.hidden?'false':'true');
  });
});
document.querySelectorAll('[data-action]').forEach(function(button){
  button.addEventListener('click',function(){
    var thread=button.closest('.thread');
    var target=thread.dataset.threadFor;
    var state=stateFor(target);
    var action=button.dataset.action;
    if(action==='accept-suggestion'){
      state.decision='accept';
      state.alternativeId=button.dataset.alt||null;
      button.classList.add('chosen');
      applyDirect(state.alternativeId,button);
    }else if(action==='decline'){
      state.decision='reject';
      state.alternativeId=null;
      button.classList.add('chosen');
    }else if(action==='pin'){
      state.pin=!state.pin;
      button.setAttribute('aria-pressed',state.pin?'true':'false');
    }else if(action==='comment'){
      openThread(thread,true);
    }
    if(action!=='comment'){autosave();}
  });
});
document.addEventListener('input',function(event){
  if(event.target.matches&&event.target.matches('.thread [data-field]')){autosave();}
});
var passRequests=[];
var selectionComments=[];
var currentSelection=null;
function computeSelection(){
  var selection=window.getSelection();
  if(!selection||selection.isCollapsed||!selection.rangeCount){return null;}
  var range=selection.getRangeAt(0);
  var holder=document.querySelector('article.piece');
  if(!holder||!holder.contains(range.commonAncestorContainer)){return null;}
  var quote=range.toString().trim();
  if(!quote){return null;}
  var heading='';
  document.querySelectorAll('article.piece h1,article.piece h2,article.piece h3,article.piece h4,article.piece h5,article.piece h6').forEach(function(h){
    if(h.compareDocumentPosition(range.startContainer)&Node.DOCUMENT_POSITION_FOLLOWING){heading=h.textContent.trim();}
  });
  var rect=range.getBoundingClientRect();
  return {quote:quote,heading:heading,rect:{top:rect.top,bottom:rect.bottom,left:rect.left}};
}
function renderSelectionList(){
  var list=document.getElementById('selection-list');
  if(!list){return;}
  list.textContent='';
  passRequests.forEach(function(item){
    var li=document.createElement('li');
    li.textContent='Pass request: @'+item.pass+' on "'+item.quote.slice(0,80)+'"';
    list.appendChild(li);
  });
  selectionComments.forEach(function(item){
    var li=document.createElement('li');
    li.textContent='Selection comment: "'+item.quote.slice(0,60)+'" — '+item.comment;
    list.appendChild(li);
  });
}
document.addEventListener('selectionchange',function(){
  var nextSelection=computeSelection();
  if(nextSelection){currentSelection=nextSelection;}
  var label=document.getElementById('selection-quote');
  if(label){label.textContent=currentSelection?('Selected: "'+currentSelection.quote.slice(0,100)+'"'):'Select text in the Piece to comment on it or request a Pass.';}
  document.querySelectorAll('[data-pass-request]').forEach(function(button){button.disabled=!currentSelection;});
  var addButton=document.getElementById('add-selection-comment');
  if(addButton){addButton.disabled=!currentSelection;}
  var runButton=document.getElementById('run-quick-action');
  if(runButton){runButton.disabled=!currentSelection;}
  var bar=document.getElementById('selection-bar');
  if(bar){
    bar.classList.toggle('has-selection',!!currentSelection);
    var focusInside=document.activeElement&&bar.contains(document.activeElement);
    if(nextSelection&&nextSelection.rect){
      var r=nextSelection.rect;
      var x=Math.min(Math.max(8,r.left),Math.max(8,window.innerWidth-340));
      var y=r.bottom+8;
      if(y>window.innerHeight-90){y=Math.max(8,r.top-84);}
      bar.style.left=x+'px';
      bar.style.top=y+'px';
    }else if(!focusInside){
      bar.style.left='';
      bar.style.top='';
    }
  }
});
document.querySelectorAll('[data-pass-request]').forEach(function(button){
  button.addEventListener('click',function(){
    if(!currentSelection){return;}
    var entry={pass:button.dataset.passRequest,quote:currentSelection.quote,heading:currentSelection.heading};
    var exists=passRequests.some(function(item){return item.pass===entry.pass&&item.quote===entry.quote;});
    if(!exists){passRequests.push(entry);renderSelectionList();autosave();}
  });
});
var runQuickButton=document.getElementById('run-quick-action');
if(runQuickButton){
  runQuickButton.addEventListener('click',function(){
    if(!currentSelection){return;}
    var actionEl=document.getElementById('quick-action');
    var entry={pass:actionEl?actionEl.value:'review-line',quote:currentSelection.quote,heading:currentSelection.heading};
    var exists=passRequests.some(function(item){return item.pass===entry.pass&&item.quote===entry.quote;});
    if(!exists){passRequests.push(entry);renderSelectionList();autosave();}
  });
}
var addSelectionButton=document.getElementById('add-selection-comment');
if(addSelectionButton){
  addSelectionButton.addEventListener('click',function(){
    var input=document.getElementById('selection-comment-text');
    var comment=input?input.value.trim():'';
    if(!currentSelection||!comment){return;}
    selectionComments.push({quote:currentSelection.quote,heading:currentSelection.heading,comment:comment});
    input.value='';
    renderSelectionList();
    autosave();
  });
}
function applyThreadFilter(){
  var modeEl=document.getElementById('round-filter');
  var showEl=document.getElementById('show-resolved');
  var mode=modeEl?modeEl.value:'latest';
  var showResolved=showEl?showEl.checked:false;
  var maxRound=null;
  document.querySelectorAll('.thread[data-thread-for]').forEach(function(thread){
    var r=parseInt(thread.dataset.round||'',10);
    if(Number.isInteger(r)&&(maxRound===null||r>maxRound)){maxRound=r;}
  });
  document.querySelectorAll('.thread[data-thread-for]').forEach(function(thread){
    var status=(thread.dataset.status||'').toLowerCase();
    var actionable=status==='open'||status==='reopened'||status==='offered'||status==='';
    var r=parseInt(thread.dataset.round||'',10);
    var isLatest=maxRound===null||!Number.isInteger(r)||r===maxRound;
    var roundOk=mode==='all'||isLatest||status==='reopened';
    var show=roundOk&&(showResolved||actionable);
    thread.classList.toggle('is-filtered',!show);
  });
}
var roundFilter=document.getElementById('round-filter');
if(roundFilter){roundFilter.addEventListener('change',applyThreadFilter);}
var showResolvedToggle=document.getElementById('show-resolved');
if(showResolvedToggle){showResolvedToggle.addEventListener('change',applyThreadFilter);}
applyThreadFilter();
document.getElementById('export-reactions').addEventListener('click',function(){
  var payload=buildPayload();
  var blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'});
  var link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download='reactions-export.json';
  link.click();
  URL.revokeObjectURL(link.href);
});
var completeButton=document.getElementById('complete-round');
if(completeButton){
  completeButton.addEventListener('click',function(){
    var status=document.getElementById('round-status');
    function show(text){if(status){status.textContent=text;}}
    if(!WRITE_TOKEN){
      show('Serve this page to complete the round here — or hand the Editor your exported JSON in chat.');
      return;
    }
    show('Completing round…');
    fetch('/complete-round',{method:'POST',headers:{'content-type':'application/json','x-write-token':WRITE_TOKEN},body:JSON.stringify(buildPayload())})
      .then(function(response){if(!response.ok){throw new Error('complete failed');}return response.json();})
      .then(function(result){
        var appliedText=result.applied&&result.applied.length?('Applied: '+result.applied.join(', ')+'. '):'';
        show('Round complete — '+appliedText+'snapshot '+result.snapshot+'. The Editor now addresses the remaining findings.');
        setSaveStatus('Saved');
      })
      .catch(function(){show('Complete round failed — use Export reactions JSON and tell the Editor in chat.');});
  });
}
`;

function diffHtml(original, candidate, fileLabel = "Piece") {
  const removed = original.split("\n");
  const added = candidate.split("\n");
  const header = [
    `<span class="diff-meta">--- a/${escapeHtml(fileLabel)}</span>`,
    `<span class="diff-meta">+++ b/${escapeHtml(fileLabel)}</span>`,
    `<span class="diff-meta">@@ -1,${removed.length} +1,${added.length} @@</span>`,
  ].join("\n");
  const del = removed
    .map((line) => `<span class="diff-del">-${escapeHtml(line)}</span>`)
    .join("\n");
  const add = added
    .map((line) => `<span class="diff-add">+${escapeHtml(line)}</span>`)
    .join("\n");
  return `<pre class="diff-block">${header}\n${del}\n${add}</pre>`;
}

function threadHtml(comment, alternatives, validations) {
  const f = comment.fields;
  const original = f["anchor-quote"] ?? "";
  const acceptHead = `<button type="button" data-action="accept-suggestion"${
    alternatives.length ? ` data-alt="${escapeHtml(alternatives[0].id)}"` : ""
  }>Accept suggestion</button>`;
  const altHtml = alternatives
    .map(
      (a) =>
        `<div class="alternative" id="${escapeHtml(a.id.toLowerCase())}"><strong>${escapeHtml(a.id)}</strong> <span class="meta">${escapeHtml(a.fields.kind ?? "")} · ${escapeHtml(a.fields.status ?? "")}</span>${diffHtml(original, candidateText(a), f["anchor-file"] ?? "Piece")}<p class="meta">Trade-off: ${escapeHtml(a.fields.tradeoff ?? "")}</p><button type="button" data-action="accept-suggestion" data-alt="${escapeHtml(a.id)}">Accept suggestion</button></div>`,
    )
    .join("\n");
  const valHtml = validations
    .map(
      (v) =>
        `<p class="meta">Validation ${escapeHtml(v.id)}: <strong>${escapeHtml(v.fields.verdict ?? "")}</strong> (${escapeHtml(v.fields.guardian ?? "")}, ${escapeHtml(v.fields["checked-version"] ?? "")})</p>${bodyHtml(v)}`,
    )
    .join("\n");
  return `
<section class="thread ${escapeHtml(f.severity ?? "")}${comment._filteredDefault ? " is-filtered" : ""}" id="thread-${escapeHtml(comment.id.toLowerCase())}" data-thread-for="${escapeHtml(comment.id)}" data-round="${escapeHtml(f.round ?? "")}" data-status="${escapeHtml(f.status ?? "")}">
  <div class="thread-head">
    <button type="button" class="thread-toggle" aria-expanded="false">${escapeHtml(f.guardian ?? "")} · ${escapeHtml(f.severity ?? "")} · ${escapeHtml(f.dimension ?? "")}</button>
    <span class="meta">${escapeHtml(comment.id)} · ${escapeHtml(f.status ?? "")}</span>
    ${acceptHead}
    <button type="button" data-action="decline">Decline</button>
    <button type="button" data-action="pin" aria-pressed="false">Pin</button>
    <button type="button" data-action="comment" aria-expanded="false">Comment</button>
  </div>
  <div class="thread-body" hidden>
    <p class="meta">${escapeHtml(f["anchor-file"] ?? "")} · ${escapeHtml(f["anchor-heading"] ?? "")}</p>
    <blockquote>${escapeHtml(original)}</blockquote>
    ${bodyHtml(comment)}
    ${altHtml}
    ${valHtml}
    <label>Your suggestion <textarea data-field="suggestion" rows="2" placeholder="your own wording, if any"></textarea></label>
    <label>Reason <input type="text" data-field="reason" placeholder="why (feeds Taste when motivated)"></label>
    <label>Comment <textarea data-field="comment" rows="2"></textarea></label>
  </div>
</section>`;
}

function standaloneAltHtml(alt) {
  const f = alt.fields;
  return `
<section class="thread standalone${alt._filteredDefault ? " is-filtered" : ""}" id="thread-${escapeHtml(alt.id.toLowerCase())}" data-thread-for="${escapeHtml(alt.id)}" data-round="${escapeHtml(f.round ?? "")}" data-status="${escapeHtml(f.status ?? "")}">
  <div class="thread-head">
    <button type="button" class="thread-toggle" aria-expanded="false">Focus · ${escapeHtml(f.kind ?? "")}</button>
    <span class="meta">${escapeHtml(alt.id)} · ${escapeHtml(f.focus ?? "")} · ${escapeHtml(f.status ?? "")}</span>
    <button type="button" data-action="accept-suggestion" data-alt="${escapeHtml(alt.id)}">Accept suggestion</button>
    <button type="button" data-action="decline">Decline</button>
    <button type="button" data-action="pin" aria-pressed="false">Pin</button>
    <button type="button" data-action="comment" aria-expanded="false">Comment</button>
  </div>
  <div class="thread-body" hidden>
    ${diffHtml(f["anchor-quote"] ?? "", candidateText(alt), f["anchor-file"] ?? "Piece")}
    <p class="meta">Trade-off: ${escapeHtml(f.tradeoff ?? "")}</p>
    <label>Your suggestion <textarea data-field="suggestion" rows="2"></textarea></label>
    <label>Reason <input type="text" data-field="reason" placeholder="why (feeds Taste when motivated)"></label>
    <label>Comment <textarea data-field="comment" rows="2"></textarea></label>
  </div>
</section>`;
}

function briefPasses(bundleDir) {
  const defaults = ["unslop", "informational"];
  const briefPath = join(bundleDir, "brief.md");
  if (!existsSync(briefPath)) return defaults;
  const text = readFileSync(briefPath, "utf8");
  const parts = text.split(/^## Pass stack\b.*$/m);
  if (parts.length < 2) return defaults;
  const section = parts[1].split(/^## /m)[0];
  const names = [];
  for (const line of section.split("\n")) {
    const item = /^\s*(?:\d+\.|[-*])\s+/.exec(line);
    if (!item) continue;
    for (const match of line.matchAll(/`([a-z][a-z0-9-]*)`/g)) names.push(match[1]);
    const token = /^\s*(?:\d+\.|[-*])\s+`?([a-z][a-z0-9-]*)/.exec(line);
    if (token) names.push(token[1]);
  }
  return [...new Set(names.filter((name) => name !== "core"))];
}

function buildHtml(pieceInput, bundleInput, token = null) {
  const piecePath = resolve(pieceInput);
  const bundleDir = resolve(bundleInput);
  const pieceText = readRequiredOrThrow(piecePath, "piece");
  const critiqueText = readRequiredOrThrow(join(bundleDir, "critique.md"), "critique.md");
  const tracePath = join(bundleDir, "trace.md");
  const traceText = existsSync(tracePath) ? readFileSync(tracePath, "utf8") : "";

  const errors = [];
  const records = parseRecords(critiqueText, {
    comment: true,
    alternative: true,
    validation: true,
    reaction: false,
  });
  const comments = records.filter((r) => r.kind === "comment");
  const alternatives = records.filter((r) => r.kind === "alternative");
  const validations = records.filter((r) => r.kind === "validation");

  for (const [kind, list] of [["comment", comments], ["alternative", alternatives], ["validation", validations]]) {
    const seen = new Set();
    for (const record of list) {
      if (seen.has(record.id)) errors.push(`duplicate ${kind} id: ${record.id}`);
      seen.add(record.id);
    }
  }
  const commentIds = new Set(comments.map((c) => c.id));
  for (const comment of comments) {
    requireFields(
      comment,
      ["guardian", "severity", "dimension", "status", "anchor-file", "anchor-heading", "anchor-quote"],
      errors,
    );
  }
  for (const alt of alternatives) {
    requireFields(alt, ["kind", "status", "tradeoff"], errors);
    if (alt.forId && !commentIds.has(alt.forId)) errors.push(`${alt.id}: targets unknown comment ${alt.forId}`);
  }
  for (const val of validations) {
    requireFields(val, ["guardian", "verdict", "checked-version"], errors);
    if (val.forId && !commentIds.has(val.forId)) errors.push(`${val.id}: targets unknown comment ${val.forId}`);
  }
  if (errors.length) throw httpError(500, errors.join("; "));

  const pieceBase = basename(piecePath);
  const claimed = [];
  const orphans = [];
  for (const comment of comments) {
    comment.range = null;
    const quote = comment.fields["anchor-quote"] ?? "";
    const fileField = comment.fields["anchor-file"] ?? "";
    const fileMatches =
      fileField === pieceBase || basename(fileField) === pieceBase || piecePath.endsWith(fileField);
    if (!fileMatches || !quote) {
      orphans.push(comment);
      continue;
    }
    const starts = allOccurrences(pieceText, quote);
    if (starts.length === 0) {
      orphans.push(comment);
      continue;
    }
    let chosen = null;
    const occurrenceRaw = Number.parseInt(comment.fields["anchor-occurrence"] ?? "", 10);
    if (Number.isInteger(occurrenceRaw) && occurrenceRaw >= 1 && occurrenceRaw <= starts.length) {
      chosen = starts[occurrenceRaw - 1];
    } else {
      chosen = starts.find(
        (s) => !claimed.some((r) => s < r.end && s + quote.length > r.start),
      );
      if (chosen === undefined) chosen = starts[0];
    }
    comment.range = { start: chosen, end: chosen + quote.length };
    claimed.push(comment.range);
  }
  for (const orphan of orphans) {
    process.stderr.write(`render-review: orphan ${orphan.id}: anchor quote not found in current Piece\n`);
  }

  const roundValues = comments
    .map((c) => Number.parseInt(c.fields.round ?? "", 10))
    .filter((n) => Number.isInteger(n));
  const latestRound = roundValues.length ? Math.max(...roundValues) : null;
  const defaultVisible = (record) => {
    const status = (record.fields.status ?? "").toLowerCase();
    if (status === "reopened") return true;
    if (status !== "open" && status !== "offered" && status !== "") return false;
    const round = Number.parseInt(record.fields.round ?? "", 10);
    return latestRound === null || !Number.isInteger(round) || round === latestRound;
  };
  for (const comment of comments) comment._filteredDefault = !defaultVisible(comment);
  for (const alt of alternatives) alt._filteredDefault = !defaultVisible(alt);

  const altByComment = new Map();
  for (const alt of alternatives) {
    if (!alt.forId) continue;
    if (!altByComment.has(alt.forId)) altByComment.set(alt.forId, []);
    altByComment.get(alt.forId).push(alt);
  }
  const valByComment = new Map();
  for (const val of validations) {
    if (!val.forId) continue;
    if (!valByComment.has(val.forId)) valByComment.set(val.forId, []);
    valByComment.get(val.forId).push(val);
  }
  const threadFor = (comment) =>
    threadHtml(comment, altByComment.get(comment.id) ?? [], valByComment.get(comment.id) ?? []);
  const pieceHtml = renderPiece(pieceText, comments, (inBlock) =>
    inBlock.map(threadFor).join("\n"),
  );
  const orphanThreads = orphans.map(threadFor).join("\n");
  const standaloneAlternatives = alternatives.filter((a) => !a.forId);
  const focusAlternativesHtml = standaloneAlternatives.length
    ? `<section class="abstracts"><h2>Focus alternatives</h2>\n${standaloneAlternatives.map(standaloneAltHtml).join("\n")}\n</section>`
    : "";

  const byGuardian = new Map();
  for (const c of comments) {
    const key = c.fields.guardian ?? "(none)";
    if (!byGuardian.has(key)) byGuardian.set(key, []);
    byGuardian.get(key).push(c);
  }
  const annotationsAbstract = [...byGuardian.entries()]
    .map(([guardian, list]) => {
      const counts = {};
      for (const c of list) counts[c.fields.status ?? "?"] = (counts[c.fields.status ?? "?"] ?? 0) + 1;
      const items = list
        .map((c) => `<li><a href="#thread-${escapeHtml(c.id.toLowerCase())}">${escapeHtml(c.id)}</a> ${escapeHtml(c.fields.severity ?? "")} · ${escapeHtml(c.fields.dimension ?? "")} · ${escapeHtml(c.fields.status ?? "")}</li>`)
        .join("");
      return `<h3>${escapeHtml(guardian)} (${list.length})</h3><p class="meta">${escapeHtml(JSON.stringify(counts))}</p><ul>${items}</ul>`;
    })
    .join("\n");

  const versionsDir = join(bundleDir, "versions");
  const versionNames = existsSync(versionsDir)
    ? readdirSync(versionsDir).filter((n) => n.endsWith(".md")).sort()
    : [];
  const versionTexts = versionNames.map((n) => readFileSync(join(versionsDir, n), "utf8"));
  const diffsAbstract = [];
  for (let v = 1; v < versionNames.length; v += 1) {
    const ops = diffLines(versionTexts[v - 1].split("\n"), versionTexts[v].split("\n"));
    const added = ops.filter(([op]) => op === "+").length;
    const removed = ops.filter(([op]) => op === "-").length;
    const shown = ops
      .slice(0, 1000)
      .map(([op, line]) =>
        op === "+" ? `<span class="add">+${escapeHtml(line)}</span>`
        : op === "-" ? `<span class="del">-${escapeHtml(line)}</span>`
        : ` ${escapeHtml(line)}`,
      )
      .join("\n");
    const truncated = ops.length > 1000 ? `\n… (${ops.length - 1000} more lines)` : "";
    diffsAbstract.push(
      `<details><summary>${escapeHtml(versionNames[v - 1])} → ${escapeHtml(versionNames[v])} (+${added} −${removed})</summary><pre>${shown}${truncated}</pre></details>`,
    );
  }
  const versionsAbstract = versionNames.length
    ? `<ul>${versionNames.map((n, idx) => `<li>${escapeHtml(n)} — ${versionTexts[idx].split("\n").length} lines</li>`).join("")}</ul>`
    : "<p>No version snapshots.</p>";

  const reactions = parseRecords(traceText, {
    comment: false,
    alternative: false,
    validation: false,
    reaction: true,
  });
  const traceAbstract = reactions.length
    ? `<ul>${reactions
        .map((r) => `<li>${escapeHtml(r.id)} — ${escapeHtml(r.fields.target ?? "")} ${escapeHtml(r.fields.decision ?? "")} <span class="meta">${escapeHtml(r.fields.reason ?? "")}</span></li>`)
        .join("")}</ul>`
    : "<p>No recorded Reactions.</p>";

  const passButtons = briefPasses(bundleDir)
    .map(
      (pass) =>
        `<button type="button" data-pass-request="${escapeHtml(pass)}" disabled>@${escapeHtml(pass)} on selection</button>`,
    )
    .join("");
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Review: ${escapeHtml(pieceBase)}</title>
<style>${CSS}</style>
</head>
<body>
<header><h1>Review: <span id="piece-name">${escapeHtml(pieceBase)}</span></h1>
<p class="meta">Generated projection of the writing Bundle. Markdown records are canonical; do not edit this file.</p>
<button id="export-reactions" type="button">Export reactions JSON</button>
<button id="complete-round" type="button">Complete round</button>
<span id="save-status" role="status"></span> <span id="round-status" role="status"></span>
<div class="selection-bar" id="selection-bar">
  <span id="selection-quote">Select text in the Piece to comment on it or request a Pass.</span>
  <input type="text" id="selection-comment-text" placeholder="Comment on selection">
  <button type="button" id="add-selection-comment" disabled>Add selection comment</button>
  ${passButtons}
  <select id="quick-action" aria-label="Quick action for selection">
    <option value="review-line">Review line</option>
    <option value="find-alternatives">Find alternatives</option>
    <option value="unslop">Unslop</option>
    <option value="rewrite">Rewrite</option>
    <option value="shorten">Shorten</option>
    <option value="expand">Expand</option>
    <option value="check-grounding">Check grounding</option>
  </select>
  <button type="button" id="run-quick-action" disabled>Run on selection</button>
  <ul id="selection-list"></ul>
</div>
<div class="filter-bar">
  <label>Round <select id="round-filter"><option value="latest">Latest round</option><option value="all">All rounds</option></select></label>
  <label><input type="checkbox" id="show-resolved"> Show accepted/applied</label>
</div></header>
<main>
<article class="piece">
${pieceHtml}
</article>
${focusAlternativesHtml}
<section class="abstracts">
<h2>Orphans (${orphans.length})</h2>
${orphanThreads || "<p>None.</p>"}
<details><summary><strong>Abstract — annotations</strong> (${comments.length})</summary>
${annotationsAbstract || "<p>No Comments.</p>"}</details>
<details><summary><strong>Abstract — diffs</strong></summary>
${diffsAbstract.join("\n") || "<p>Needs at least two version snapshots.</p>"}</details>
<details><summary><strong>Abstract — versions</strong> (${versionNames.length})</summary>
${versionsAbstract}</details>
<details><summary><strong>Trace Reactions</strong> (${reactions.length})</summary>
${traceAbstract}</details>
</section>
</main>
<script>${JS}</script>
</body>
</html>
`;

  let servedHtml = html;
  if (token) {
    servedHtml = html.replace(
      "<script>",
      `<script>window.__WRITE_TOKEN__=${JSON.stringify(token)};</script>\n<script>`,
    );
  }
  return {
    html: servedHtml,
    comments: comments.length,
    alternatives: alternatives.length,
    validations: validations.length,
    orphans: orphans.length,
  };
}

function render(args) {
  if (!args.piece || !args.bundle) fail("render requires --piece and --bundle");
  const bundleDir = resolve(args.bundle);
  let built;
  try {
    built = buildHtml(args.piece, args.bundle);
  } catch (error) {
    fail(error.message);
  }
  const outPath = resolve(args.out ?? join(bundleDir, "review.html"));
  if (args.check) {
    process.stdout.write(
      `render-review check: ok (${built.comments} comments, ${built.alternatives} alternatives, ${built.validations} validations, ${built.orphans} orphan(s))\n`,
    );
    return;
  }
  mkdirSync(resolve(outPath, ".."), { recursive: true });
  writeFileSync(outPath, built.html);
  process.stdout.write(
    `render-review: wrote ${outPath} (${built.comments} comments, ${built.orphans} orphan(s))\n`,
  );
}

function oneLine(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function importPayload(payload, bundleDirInput) {
  const bundleDir = resolve(bundleDirInput);
  if (!payload || typeof payload !== "object" || payload.schemaVersion !== SCHEMA_VERSION || !Array.isArray(payload.reactions)) {
    throw httpError(400, `reactions export must have schemaVersion ${SCHEMA_VERSION} and a reactions array`);
  }
  const reactions = payload.reactions.map((r, index) => {
    if (!r || typeof r !== "object" || typeof r.decision !== "string" || r.decision.trim() === "") {
      throw httpError(400, `reaction ${index} is missing a decision`);
    }
    return {
      target: r.target ? String(r.target) : null,
      decision: r.decision.trim(),
      alternativeId: r.alternativeId ? String(r.alternativeId) : null,
      pin: r.pin === true,
      reason: oneLine(r.reason),
      comment: oneLine(r.comment),
      suggestion: oneLine(r.suggestion),
    };
  });
  if (payload.passRequests !== undefined && !Array.isArray(payload.passRequests)) {
    throw httpError(400, "reactions export passRequests must be an array");
  }
  if (payload.selectionComments !== undefined && !Array.isArray(payload.selectionComments)) {
    throw httpError(400, "reactions export selectionComments must be an array");
  }
  const passRequests = (payload.passRequests ?? []).map((r, index) => {
    if (!r || typeof r !== "object" || !oneLine(r.pass) || !String(r.quote ?? "").trim()) {
      throw httpError(400, `passRequest ${index} needs pass and quote`);
    }
    return { pass: oneLine(r.pass), quote: String(r.quote).trim(), heading: oneLine(r.heading) };
  });
  const selectionComments = (payload.selectionComments ?? []).map((r, index) => {
    if (!r || typeof r !== "object" || !String(r.quote ?? "").trim() || !oneLine(r.comment)) {
      throw httpError(400, `selectionComment ${index} needs quote and comment`);
    }
    return {
      quote: String(r.quote).trim(),
      heading: oneLine(r.heading),
      comment: oneLine(r.comment),
    };
  });
  const entries = [
    ...reactions.map((r) => ({ entryType: "reaction", ...r })),
    ...passRequests.map((r) => ({ entryType: "pass-request", ...r })),
    ...selectionComments.map((r) => ({ entryType: "selection-comment", ...r })),
  ];
  const fingerprint = (r) =>
    createHash("sha256")
      .update(
        JSON.stringify(
          r.entryType === "reaction"
            ? !r.pin && !r.suggestion
              ? // Pre-pin/suggestion fingerprint shape: keep old exports idempotent.
                [r.target, r.decision, r.alternativeId, r.reason, r.comment]
              : ["reaction", r.target, r.decision, r.alternativeId, r.pin, r.reason, r.comment, r.suggestion]
            : r.entryType === "pass-request"
              ? ["pass-request", r.pass, r.quote, r.heading]
              : ["selection-comment", r.quote, r.heading, r.comment],
        ),
      )
      .digest("hex");

  const tracePath = join(bundleDir, "trace.md");
  let trace = existsSync(tracePath) ? readFileSync(tracePath, "utf8") : "";
  const existing = new Set(
    [...trace.matchAll(/fingerprint:\s*([a-f0-9]{64})/g)].map((m) => m[1]),
  );
  let nextSeq =
    Math.max(
      0,
      ...[...trace.matchAll(/^## R-IMP-(\d+)\s*$/gm)].map((m) => Number.parseInt(m[1], 10)),
    ) + 1;

  const fresh = [];
  for (const entry of entries) {
    const fp = fingerprint(entry);
    if (existing.has(fp)) continue;
    existing.add(fp);
    fresh.push({ ...entry, fingerprint: fp, id: `R-IMP-${String(nextSeq).padStart(3, "0")}` });
    nextSeq += 1;
  }
  if (fresh.length === 0) {
    return { imported: 0, duplicates: entries.length };
  }

  if (!trace.endsWith("\n") && trace !== "") trace += "\n";
  trace += "\n## HTML reactions import\n";
  for (const r of fresh) {
    trace += `\n## ${r.id}\n`;
    trace += `- actor: human\n`;
    trace += `- type: ${r.entryType}\n`;
    if (r.entryType === "pass-request") {
      trace += `- pass: ${r.pass}\n`;
      trace += `- anchor-quote: ${JSON.stringify(r.quote)}\n`;
      trace += `- anchor-heading: ${r.heading}\n`;
    } else if (r.entryType === "selection-comment") {
      trace += `- anchor-quote: ${JSON.stringify(r.quote)}\n`;
      trace += `- anchor-heading: ${r.heading}\n`;
      trace += `- comment: ${r.comment}\n`;
    } else {
      trace += `- target: ${r.target ?? "none"}\n`;
      trace += `- decision: ${oneLine(r.decision)}\n`;
      if (r.alternativeId) trace += `- alternative: ${oneLine(r.alternativeId)}\n`;
      if (r.pin) trace += `- pin: true\n`;
      trace += `- reason: ${r.reason}\n`;
      if (r.comment) trace += `- comment: ${r.comment}\n`;
      if (r.suggestion) trace += `- suggestion: ${r.suggestion}\n`;
    }
    trace += `- source: html-import\n`;
    trace += `- fingerprint: ${r.fingerprint}\n`;
  }
  writeFileSync(tracePath, trace);
  return { imported: fresh.length, duplicates: entries.length - fresh.length };
}


function importReactions(args) {
  if (!args.bundle || !args.file) fail("import requires --bundle and --file");
  let payload;
  try {
    payload = JSON.parse(readRequired(resolve(args.file), "reactions export"));
  } catch {
    fail("reactions export is not valid JSON");
  }
  let result;
  try {
    result = importPayload(payload, args.bundle);
  } catch (error) {
    fail(error.message);
  }
  if (result.imported === 0) {
    process.stdout.write("render-review import: 0 imported, all duplicates\n");
  } else {
    process.stdout.write(
      `render-review import: imported ${result.imported} reaction(s), skipped ${result.duplicates} duplicate(s)\n`,
    );
  }
}
function allocateImportId(trace) {
  const max = Math.max(
    0,
    ...[...trace.matchAll(/^## R-IMP-(\d+)\s*$/gm)].map((m) => Number.parseInt(m[1], 10)),
  );
  return `R-IMP-${String(max + 1).padStart(3, "0")}`;
}

function appendTraceSection(bundleDir, section) {
  const tracePath = join(resolve(bundleDir), "trace.md");
  let trace = existsSync(tracePath) ? readFileSync(tracePath, "utf8") : "";
  if (trace !== "" && !trace.endsWith("\n")) trace += "\n";
  trace += `\n${section.trim()}\n`;
  writeFileSync(tracePath, trace);
  return trace;
}

function applySuggestion(pieceInput, bundleInput, alternativeId) {
  if (!alternativeId || typeof alternativeId !== "string") {
    throw httpError(400, "apply-suggestion requires alternativeId");
  }
  const piecePath = resolve(pieceInput);
  const bundleDir = resolve(bundleInput);
  const critiqueText = readRequiredOrThrow(join(bundleDir, "critique.md"), "critique.md");
  const records = parseRecords(critiqueText, {
    comment: true,
    alternative: true,
    validation: false,
    reaction: false,
  });
  const alt = records.find((r) => r.kind === "alternative" && r.id === alternativeId);
  if (!alt) throw httpError(404, `unknown alternative: ${alternativeId}`);
  const comment = alt.forId
    ? records.find((r) => r.kind === "comment" && r.id === alt.forId)
    : null;
  if (alt.forId && !comment) throw httpError(404, `unknown comment: ${alt.forId}`);
  const quote = comment?.fields["anchor-quote"] ?? alt.fields["anchor-quote"] ?? "";
  const candidate = candidateText(alt);
  if (!quote || !candidate) throw httpError(400, `${alternativeId} has no anchor quote or candidate text`);
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(["direct-apply", alternativeId, quote, candidate]))
    .digest("hex");
  const tracePath = join(bundleDir, "trace.md");
  const trace = existsSync(tracePath) ? readFileSync(tracePath, "utf8") : "";
  if (trace.includes(fingerprint)) return { alreadyApplied: true, alternativeId };
  const pieceText = readRequiredOrThrow(piecePath, "piece");
  const starts = allOccurrences(pieceText, quote);
  if (starts.length === 0) {
    throw httpError(409, `${alternativeId}: anchor quote no longer in the Piece`);
  }
  const occurrence = Number.parseInt(comment?.fields["anchor-occurrence"] ?? "", 10);
  const at =
    Number.isInteger(occurrence) && occurrence >= 1 && occurrence <= starts.length
      ? starts[occurrence - 1]
      : starts[0];
  writeFileSync(piecePath, pieceText.slice(0, at) + candidate + pieceText.slice(at + quote.length));
  const id = allocateImportId(trace);
  appendTraceSection(
    bundleDir,
    `## ${id}
- actor: human
- type: direct-apply
- target: ${alt.forId ?? "none"}
- applied-alternative: ${alternativeId}
- anchor-quote: ${JSON.stringify(quote)}
- source: html-apply
- fingerprint: ${fingerprint}`,
  );
  return { applied: true, alternativeId };
}

function completeRound(payload, pieceInput, bundleInput) {
  const piecePath = resolve(pieceInput);
  const bundleDir = resolve(bundleInput);
  let imported = { imported: 0, duplicates: 0 };
  if (payload && Array.isArray(payload.reactions)) {
    imported = importPayload(payload, bundleDir);
  }
  const applied = [];
  const alreadyApplied = [];
  const errors = [];
  for (const reaction of payload?.reactions ?? []) {
    if (reaction?.decision !== "accept" || !reaction?.alternativeId) continue;
    try {
      const result = applySuggestion(piecePath, bundleDir, reaction.alternativeId);
      if (result.alreadyApplied) alreadyApplied.push(reaction.alternativeId);
      else applied.push(reaction.alternativeId);
    } catch (error) {
      errors.push(`${reaction.alternativeId}: ${error.message}`);
    }
  }
  const versionsDir = join(bundleDir, "versions");
  mkdirSync(versionsDir, { recursive: true });
  const numbers = readdirSync(versionsDir)
    .map((name) => /^v(\d+)-/.exec(name)?.[1])
    .filter(Boolean)
    .map((n) => Number.parseInt(n, 10));
  const snapshotName = `v${String(Math.max(0, ...numbers) + 1).padStart(3, "0")}-complete-round.md`;
  writeFileSync(join(versionsDir, snapshotName), readRequiredOrThrow(piecePath, "piece"));
  appendTraceSection(
    bundleDir,
    `## Complete round — versions/${snapshotName}
- imported: ${imported.imported}
- applied: ${applied.length ? applied.join(", ") : "none"}
- already-applied: ${alreadyApplied.length ? alreadyApplied.join(", ") : "none"}${errors.length ? `\n- errors: ${oneLine(errors.join("; "))}` : ""}
- snapshot: versions/${snapshotName}
- source: html-complete-round`,
  );
  return {
    snapshot: `versions/${snapshotName}`,
    applied,
    alreadyApplied,
    errors,
    imported: imported.imported,
    duplicates: imported.duplicates,
  };
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw httpError(413, "request body too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw httpError(400, "request body is not valid JSON");
  }
}

function serve(args) {
  if (!args.piece || !args.bundle) fail("serve requires --piece and --bundle");
  const piecePath = resolve(args.piece);
  const bundleDir = resolve(args.bundle);
  const port = args.port === undefined ? 8765 : Number.parseInt(args.port, 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail("serve --port must be 0-65535");
  const token = randomBytes(24).toString("hex");
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/healthz") {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("ok");
        return;
      }
      if (req.method === "GET" && url.pathname === "/") {
        const built = buildHtml(piecePath, bundleDir, token);
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(built.html);
        return;
      }
      if (req.method === "POST" && ["/reactions", "/apply-suggestion", "/complete-round"].includes(url.pathname)) {
        if (req.headers["x-write-token"] !== token) throw httpError(401, "bad write token");
        if (!String(req.headers["content-type"] ?? "").includes("application/json")) {
          throw httpError(400, "content-type must be application/json");
        }
        const body = await readJsonBody(req);
        if (url.pathname === "/reactions") {
          sendJson(res, 200, importPayload(body, bundleDir));
        } else if (url.pathname === "/apply-suggestion") {
          sendJson(res, 200, applySuggestion(piecePath, bundleDir, body.alternativeId));
        } else {
          sendJson(res, 200, completeRound(body, piecePath, bundleDir));
        }
        return;
      }
      throw httpError(404, "not found");
    } catch (error) {
      sendJson(res, error.status ?? 500, { error: error.message });
    }
  });
  server.on("error", (error) => {
    fail(
      error.code === "EADDRINUSE"
        ? `port ${port} is already in use — stop the other review server or pass --port <n>`
        : error.message,
    );
  });
  server.listen(port, "127.0.0.1", () => {
    const address = server.address();
    process.stdout.write(`serve: http://127.0.0.1:${address.port}/\n`);
  });
}

const args = parseArgs(process.argv.slice(2));
const command = args._[0];
if (command === "render") {
  render(args);
} else if (command === "import") {
  importReactions(args);
} else if (command === "serve") {
  serve(args);
} else {
  fail(
    "usage: render-review.mjs render --piece <piece.md> --bundle <bundle-dir> [--out <file>] [--check]\n" +
      "       render-review.mjs import --bundle <bundle-dir> --file <reactions-export.json>\n" +
      "       render-review.mjs serve --piece <piece.md> --bundle <bundle-dir> [--port N]",
  );
}
