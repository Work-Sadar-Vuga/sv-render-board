// S+V Render Board — Miro Web SDK v2
// Builds the standard render-board structure and drops tool markers.
// Rendering itself is still run from Claude ("run row 3").

(() => {
'use strict';
const { board } = miro;

// ---------- Standards (board units) ----------
const IMG_W = 4800;          // render width used by the Claude skill
const IMG_H = 2036;          // 21:9 render height
const COL_PITCH = IMG_W + 200;   // one round column = image + 200 gap
const ROW_PITCH = IMG_H + 700;   // one view row
const PAD = 1000;            // inner frame padding
const TAG_BAND = 1600;       // space above rows for the R# tags
const GAP = 2500;            // gap between the main blocks

const C = {
  ink: '#191812',
  white: '#ffffff',
  beige: '#f8d3aa',
  beigeDark: '#e8b98a',
  orange: '#ff9f5a',
  tag: '#fbc9a1',
  green: '#aeefc8',
  greenDark: '#10703a',
  red: '#e0201b',
  blue: '#c9dbfb',
  yellow: '#fbe59a',
  triangle: '#9fe3b5',
  grey: '#8c8b86',
};

const pad2 = (n) => String(n).padStart(2, '0');
const setStatus = (t) => { document.getElementById('status').textContent = t; };

// ---------- Helpers ----------
// Miro positions are item centres; these helpers work from the top-left.
async function frame(title, left, top, w, h, fill, meta) {
  const f = await board.createFrame({
    title, x: left + w / 2, y: top + h / 2, width: w, height: h,
    style: { fillColor: fill },
  });
  return f;
}

async function shape(parent, opts) {
  const { left, top, w, h, ...rest } = opts;
  const s = await board.createShape({ x: left + w / 2, y: top + h / 2, width: w, height: h, ...rest });
  if (parent) await parent.add(s);
  return s;
}

async function text(parent, content, left, top, w, style = {}) {
  const t = await board.createText({
    content, x: left + w / 2, y: top, width: w,
    style: { color: C.ink, fontSize: 160, textAlign: 'left', ...style },
  });
  if (parent) await parent.add(t);
  return t;
}

function box(fill, border, content, fontColor = C.ink, fontSize = 140) {
  return {
    shape: 'rectangle', content,
    style: {
      fillColor: fill, borderColor: border, borderWidth: 4,
      color: fontColor, fontSize, textAlign: 'center', textAlignVertical: 'middle',
    },
  };
}

const leftOf = (item) => item.x - item.width / 2;
const topOf = (item) => item.y - item.height / 2;

const TITLES = { guidelines: 'GENERAL / PROJECT GUIDELINES', references: 'REFERENCE IMAGES',
  views: 'VIEWS', output: 'RENDERS TOOL OUTPUT' };
const plain = (html) => String(html || '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').trim();

// Find the structure by frame titles, and read rows / rounds / code from what is on the board.
async function findFrames() {
  const frames = await board.get({ type: 'frame' });
  const out = {};
  for (const [role, title] of Object.entries(TITLES)) {
    const f = frames.filter((x) => plain(x.title).toUpperCase() === title).pop();
    if (f) out[role] = { item: f, meta: {} };
  }
  if (out.output) {
    const kids = await out.output.item.getChildren();
    let rounds = 0, rows = 0, code = 'PRJ';
    for (const k of kids) {
      const t = plain(k.content);
      const r = t.match(/^R(\d+)$/);
      if (r) rounds = Math.max(rounds, +r[1]);
      const row = t.match(/^(.*) · ROW (\d+) · RHINO CAPTURE$/);
      if (row) { code = row[1]; rows = Math.max(rows, +row[2]); }
    }
    out.output.meta = { code, rows, rounds };
    if (out.views) out.views.meta = { code, rows };
  }
  return out;
}

// Grow a frame while keeping its top-left corner fixed.
async function resize(f, w, h) {
  const l = leftOf(f), t = topOf(f);
  f.width = w; f.height = h;
  f.x = l + w / 2; f.y = t + h / 2;
  await f.sync();
}

// ---------- Rows and rounds ----------
async function addRow(views, output, n) {
  const vTop = topOf(views.item), vLeft = leftOf(views.item);
  const oTop = topOf(output.item), oLeft = leftOf(output.item);
  const rowTop = TAG_BAND + (n - 1) * ROW_PITCH;
  const code = output.meta.code;

  // Views column: number + key plan slot
  const num = await text(views.item, String(n), vLeft + 500, vTop + rowTop + IMG_H / 2, 700,
    { fontSize: 288, textAlign: 'center' });

  const plan = await shape(views.item, {
    left: vLeft + 1500, top: vTop + rowTop, w: 2800, h: IMG_H,
    ...box(C.white, C.beigeDark, `KEY PLAN · ROW ${pad2(n)}`, C.grey, 110),
  });

  // Output: base slot for the Rhino capture (column 0)
  const slot = await shape(output.item, {
    left: oLeft + PAD, top: oTop + rowTop, w: IMG_W, h: IMG_H,
    shape: 'rectangle',
    content: `${code} · ROW ${pad2(n)} · RHINO CAPTURE`,
    style: {
      fillColor: 'transparent', borderColor: C.greenDark, borderWidth: 8, borderStyle: 'dashed',
      color: C.greenDark, fontSize: 160, textAlign: 'center', textAlignVertical: 'middle',
    },
  });
}

async function addRoundTag(output, r) {
  const oTop = topOf(output.item), oLeft = leftOf(output.item);
  const colLeft = oLeft + PAD + r * COL_PITCH;
  const tag = await shape(output.item, {
    left: colLeft + IMG_W / 2 - 700, top: oTop + 500, w: 1400, h: 700,
    ...box(C.tag, C.tag, `R${r}`, C.ink, 220),
  });
}

const viewsHeight = (rows) => TAG_BAND + rows * ROW_PITCH + PAD;
const outputWidth = (rounds) => PAD * 2 + (rounds + 1) * COL_PITCH;

// ---------- New project ----------
async function newProject() {
  const code = (document.getElementById('code').value || 'PRJ').trim().toUpperCase();
  const rows = Math.max(1, Math.min(30, parseInt(document.getElementById('views').value, 10) || 5));

  const existing = await findFrames();
  if (existing.output && !newProject.armed) {
    newProject.armed = true;
    setStatus('This board already has a render structure. Click again to create a second one.');
    return;
  }
  newProject.armed = false;

  setStatus('Building structure…');
  // Start to the right of everything already on the board, so nothing overlaps.
  const vp = await board.viewport.get();
  let x = vp.x + 2000, y = vp.y + 2000;   // top-left of the whole layout
  const existingFrames = await board.get({ type: 'frame' });
  if (existingFrames.length) {
    const right = Math.max(...existingFrames.map((f) => f.x + f.width / 2));
    const topMost = Math.min(...existingFrames.map((f) => f.y - f.height / 2));
    x = Math.max(x, right + 2 * GAP);
    y = topMost;
  }

  // 1. Guidelines + legend
  const gW = 9000, gH = 15500;
  const g = await frame('GENERAL / PROJECT GUIDELINES', x, y, gW, gH, C.white,
    { role: 'guidelines', code });
  await text(g, `<p><strong>PROJECT ${code}</strong></p>`, x + PAD, y + 900, gW - 2 * PAD, { fontSize: 288 });
  await text(g, '<p><strong>LOOK RULES</strong></p><p>Materials: …</p><p>Planting: …</p><p>People: …</p><p>Light / time of day: …</p><p>Context: …</p>',
    x + PAD, y + 2600, gW - 2 * PAD, { fontSize: 180 });

  let ly = y + 5600;
  await text(g, '<p><strong>RENDERS TOOL LANGUAGE</strong></p>', x + PAD, ly, gW - 2 * PAD, { fontSize: 200 });
  ly += 600;
  const legend = [
    [C.white, C.grey, 'PROMPT / TEXT GUIDELINES', C.ink],
    [C.beige, C.beigeDark, 'BASE INPUTS FOR THE TOOL', C.ink],
    [C.greenDark, C.greenDark, 'OUTPUT FROM THE TOOL', C.white],
    [C.white, C.red, 'OUTPUT COMMENTS', C.red],
    [C.blue, '#8fb0e8', 'DEVELOPMENT OF TOOL COMMENTS', C.ink],
  ];
  for (const [fill, border, label, font] of legend) {
    await shape(g, { left: x + PAD, top: ly, w: 4200, h: 650, ...box(fill, border, label, font, 120) });
    ly += 850;
  }
  const notes = [
    ['triangle', C.triangle, 'Base image for ComfyUI. Rounds run in 2K.'],
    ['star', C.yellow, 'FINAL IMAGE. Rendered in 4K from the Rhino capture.'],
    ['circle', 'transparent', 'Comments always in red: shape, outline or text. No pencil.'],
  ];
  ly += 200;
  for (const [shp, fill, label] of notes) {
    await shape(g, {
      left: x + PAD, top: ly, w: shp === 'circle' ? 1100 : 800, h: shp === 'circle' ? 500 : 750,
      shape: shp, content: '',
      style: { fillColor: fill, borderColor: C.red, borderWidth: 8 },
    });
    await text(g, label, x + PAD + 1500, ly + 375, gW - 2 * PAD - 1500, { fontSize: 140 });
    ly += 1100;
  }
  await text(g, 'Do materials and shapes first; add the general ambience once those are approved.',
    x + PAD, ly + 200, gW - 2 * PAD, { fontSize: 140, color: C.grey });

  // 2. Reference images
  x += gW + GAP;
  const rW = 15000, rH = 10000;
  const ref = await frame('REFERENCE IMAGES', x, y, rW, rH, C.beige, { role: 'references', code });
  await shape(ref, { left: x + 600, top: y + 600, w: 4000, h: 1100, ...box(C.orange, C.orange, 'MATERIALS', C.ink, 160) });
  await shape(ref, { left: x + 4900, top: y + 600, w: 4000, h: 1100, ...box(C.orange, C.orange, 'AMBIENCE', C.ink, 160) });

  // 3. Views column + 4. Renders tool output
  x += rW + GAP;
  const vW = 4800;
  const vH = viewsHeight(rows);
  const viewsF = await frame('VIEWS', x, y, vW, vH, C.beige, { role: 'views', code, rows });
  const outF = await frame('RENDERS TOOL OUTPUT', x + vW, y, outputWidth(1), vH, C.green,
    { role: 'output', code, rows, rounds: 1 });

  const views = { item: viewsF, meta: { role: 'views', code, rows } };
  const output = { item: outF, meta: { role: 'output', code, rows, rounds: 1 } };
  for (let n = 1; n <= rows; n++) {
    setStatus(`Row ${n} of ${rows}…`);
    await addRow(views, output, n);
  }
  await addRoundTag(output, 1);

  await board.viewport.zoomTo([g, ref, viewsF, outF]);
  setStatus(`Done: ${code}, ${rows} views, round R1 ready.`);
}

// ---------- Add view ----------
async function addView() {
  const f = await findFrames();
  if (!f.views || !f.output) { setStatus('No render structure on this board yet.'); return; }
  const n = (f.output.meta.rows || 0) + 1;
  const h = viewsHeight(n);
  await resize(f.views.item, f.views.item.width, h);
  await resize(f.output.item, f.output.item.width, h);
  await addRow(f.views, f.output, n);
  setStatus(`Row ${n} added.`);
}

// ---------- New round ----------
async function newRound() {
  const f = await findFrames();
  if (!f.output) { setStatus('No render structure on this board yet.'); return; }
  const r = (f.output.meta.rounds || 0) + 1;
  const w = outputWidth(r);
  if (f.output.item.width < w) await resize(f.output.item, w, f.output.item.height);
  await addRoundTag(f.output, r);
  setStatus(`Round R${r} added.`);
}

// ---------- Markers (drag and drop) ----------
async function dropMarker(type, x, y) {
  const base = { x, y };
  let item;
  switch (type) {
    case 'base':
      item = await board.createShape({ ...base, shape: 'triangle', width: 500, height: 450, content: '',
        style: { fillColor: C.triangle, borderColor: C.red, borderWidth: 8 } });
      break;
    case 'final':
      item = await board.createShape({ ...base, shape: 'star', width: 750, height: 720, content: 'FINAL IMAGE',
        style: { fillColor: C.yellow, borderColor: C.red, borderWidth: 8, color: C.ink, fontSize: 72,
          textAlign: 'center', textAlignVertical: 'middle' } });
      break;
    case 'ellipse':
      item = await board.createShape({ ...base, shape: 'circle', width: 1400, height: 600, content: '',
        style: { fillColor: 'transparent', borderColor: C.red, borderWidth: 12 } });
      break;
    case 'arrow':
      item = await board.createShape({ ...base, shape: 'right_arrow', width: 900, height: 300, content: '',
        style: { fillColor: C.red, borderColor: C.red, borderWidth: 2 } });
      break;
    case 'text':
      item = await board.createText({ ...base, width: 1800, content: 'Comment…',
        style: { color: C.red, fontSize: 120, textAlign: 'left' } });
      break;
    case 'refbox':
      item = await board.createShape({ ...base, shape: 'rectangle', width: 1400, height: 900,
        content: 'Paste reference image here + write the comment',
        style: { fillColor: 'transparent', borderColor: C.red, borderWidth: 8, borderStyle: 'dashed',
          color: C.red, fontSize: 72, textAlign: 'center', textAlignVertical: 'bottom' } });
      break;
    default:
      return;
  }

  // Put the marker inside the output frame when dropped there, so Claude finds it.
  const frames = await board.get({ type: 'frame' });
  const o = frames.filter((x) => plain(x.title).toUpperCase() === TITLES.output).pop();
  if (o) {
    if (x > leftOf(o) && x < leftOf(o) + o.width && y > topOf(o) && y < topOf(o) + o.height) await o.add(item);
  }
}

board.ui.on('drop', async ({ x, y, target }) => {
  try { await dropMarker(target.dataset.marker, x, y); }
  catch (e) { setStatus('Could not add marker: ' + e.message); }
});

// ---------- Wire buttons ----------
function wire(id, fn) {
  const b = document.getElementById(id);
  b.addEventListener('click', async () => {
    b.disabled = true;
    try { await fn(); }
    catch (e) { console.error(e); setStatus('Error: ' + e.message); }
    finally { b.disabled = false; }
  });
}
wire('btn-new', newProject);
wire('btn-view', addView);
wire('btn-round', newRound);

})();
