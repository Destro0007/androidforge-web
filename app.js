// AndroidForge web app: GitHub repos, code editing, pasted AI code and APK builds on GitHub Actions.
// Runs entirely in the browser. The GitHub token is kept in this browser's localStorage only.
{
const API = 'https://api.github.com';
const WORKFLOW = 'androidforge-build.yml';
const view = document.getElementById('view');
const S = {
  token: load('af_token'),
  user: null,
  repo: load('af_repo') ? JSON.parse(load('af_repo')) : null,  // {owner, name, branch}
  path: '',
  file: null,                                                  // {path, sha, text}
  tree: null,
};

function load(k) { try { return localStorage.getItem(k); } catch { return null; } }
function save(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = sel => view.querySelector(sel);

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), 3500);
}

async function gh(path, opts = {}) {
  const res = await fetch(path.startsWith('http') ? path : API + path, {
    ...opts,
    headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
               Authorization: 'Bearer ' + S.token, ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) },
  });
  if (res.status === 204) return null;
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) {
    const err = new Error((data && data.message) || ('GitHub answered ' + res.status));
    err.status = res.status; throw err;
  }
  return data;
}

const enc = s => { const b = new TextEncoder().encode(s); let r = ''; for (let i = 0; i < b.length; i += 0x8000) r += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(r); };
const dec = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), c => c.charCodeAt(0)));
const ago = iso => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 60 ? m + ' min ago' : m < 2880 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' days ago'; };
const repoPath = () => `/repos/${encodeURIComponent(S.repo.owner)}/${encodeURIComponent(S.repo.name)}`;

function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.l = btn.textContent; btn.textContent = label || 'Working…'; btn.disabled = true; }
  else { btn.textContent = btn.dataset.l || btn.textContent; btn.disabled = false; }
}

// --- routing ---------------------------------------------------------------------------------
const views = { repos: showRepos, repo: showRepo, edit: showEdit, paste: showPaste, builds: showBuilds, settings: showSettings };
async function route() {
  const name = (location.hash || '#repos').slice(1);
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === name || (name !== 'builds' && name !== 'settings' && a.dataset.nav === 'repos')));
  if (!S.token) return showSignin();
  if (!S.user) {
    try { S.user = await gh('/user'); }
    catch (e) { if (e.status === 401) { save('af_token', null); S.token = null; toast('That token was not accepted'); return showSignin(); } return fail(e); }
  }
  try { await (views[name] || showRepos)(); } catch (e) { fail(e); }
}
function go(name) { if (location.hash === '#' + name) route(); else location.hash = name; }
function fail(e) { view.insertAdjacentHTML('afterbegin', `<div class="notice bad">${esc(e.message)}</div>`); }
addEventListener('hashchange', route);

// --- sign in ---------------------------------------------------------------------------------
function showSignin() {
  view.innerHTML = document.getElementById('t-signin').innerHTML;
  $('#signin').addEventListener('submit', e => {
    e.preventDefault();
    S.token = $('#token').value.trim(); save('af_token', S.token); S.user = null; route();
  });
}

// --- repositories ----------------------------------------------------------------------------
async function showRepos() {
  view.innerHTML = `<section class="card"><div class="row"><h2 class="grow">Your repositories</h2>
      <span class="mute">${esc(S.user.login)}</span></div>
      <input id="q" placeholder="Search repositories" aria-label="Search repositories">
      <ul class="list" id="repos"><li class="mute item">Loading…</li></ul></section>
    <section class="card"><h2>New private repository</h2>
      <form id="new" class="row"><input id="nname" class="grow" placeholder="my-new-app" required aria-label="Repository name">
      <button>Create</button></form></section>`;
  let repos = [];
  for (let page = 1; page <= 5; page++) {
    const chunk = await gh(`/user/repos?per_page=100&sort=updated&page=${page}`);
    repos = repos.concat(chunk);
    if (chunk.length < 100) break;
  }
  const draw = () => {
    const q = $('#q').value.toLowerCase();
    const shown = repos.filter(r => r.full_name.toLowerCase().includes(q));
    $('#repos').innerHTML = shown.map((r, i) => `<li><button class="item" data-i="${repos.indexOf(r)}">
        <span><span class="name">${esc(r.name)}</span> ${r.private ? '<span class="pill">private</span>' : ''}<br>
        <span class="mute">${esc(r.description || r.full_name)}</span></span>
        <span class="meta">${esc(ago(r.pushed_at || r.updated_at))}</span></button></li>`).join('') ||
      '<li class="mute item">No repositories match.</li>';
  };
  draw();
  $('#q').addEventListener('input', draw);
  $('#repos').addEventListener('click', e => {
    const b = e.target.closest('[data-i]'); if (!b) return;
    const r = repos[+b.dataset.i];
    openRepo({ owner: r.owner.login, name: r.name, branch: r.default_branch || 'main' });
  });
  $('#new').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.submitter; busy(btn, true, 'Creating…');
    try {
      const r = await gh('/user/repos', { method: 'POST', body: JSON.stringify({ name: $('#nname').value.trim(), private: true, auto_init: true }) });
      toast('Created ' + r.full_name);
      openRepo({ owner: r.owner.login, name: r.name, branch: r.default_branch || 'main' });
    } catch (err) { busy(btn, false); toast(err.message); }
  });
}

function openRepo(r) { S.repo = r; S.path = ''; S.tree = null; save('af_repo', JSON.stringify(r)); go('repo'); }

async function loadTree(force) {
  if (S.tree && !force) return S.tree;
  try {
    const t = await gh(`${repoPath()}/git/trees/${encodeURIComponent(S.repo.branch)}?recursive=1`);
    S.tree = t.tree; S.treeTruncated = t.truncated;
  } catch (e) {
    if (e.status === 409 || e.status === 404) { S.tree = []; } else throw e;   // empty repository
  }
  return S.tree;
}

async function showRepo() {
  if (!S.repo) return go('repos');
  view.innerHTML = `<section class="card"><div class="row"><h2 class="grow">${esc(S.repo.name)}</h2>
      <select id="branch" aria-label="Branch" style="width:auto"></select></div>
      <div class="row" style="margin-top:8px">
        <button id="build">Build APK</button>
        <button class="ghost" id="paste">Paste AI code</button>
        <button class="ghost" id="newf">New file</button>
      </div></section>
    <section class="card"><div class="crumbs" id="crumbs"></div><ul class="list" id="files"><li class="mute item">Loading…</li></ul></section>
    <section class="card"><h2>Recent changes</h2><ul class="list" id="commits"><li class="mute item">Loading…</li></ul></section>`;
  $('#paste').onclick = () => go('paste');
  $('#build').onclick = e => startBuild(e.target);
  $('#newf').onclick = () => {
    const name = (S.path ? S.path + '/' : '') + 'NewFile.kt';
    S.file = { path: name, sha: null, text: '', isNew: true }; go('edit');
  };
  gh(`${repoPath()}/branches?per_page=100`).then(bs => {
    const sel = $('#branch'); if (!sel) return;
    const names = bs.length ? bs.map(b => b.name) : [S.repo.branch];
    sel.innerHTML = names.map(n => `<option ${n === S.repo.branch ? 'selected' : ''}>${esc(n)}</option>`).join('');
    sel.onchange = () => { S.repo.branch = sel.value; save('af_repo', JSON.stringify(S.repo)); S.tree = null; S.path = ''; showRepo(); };
  }).catch(() => {});
  gh(`${repoPath()}/commits?per_page=8&sha=${encodeURIComponent(S.repo.branch)}`).then(cs => {
    if (!$('#commits')) return;
    $('#commits').innerHTML = cs.map(c => `<li class="item"><span><span class="name">${esc(c.commit.message.split('\n')[0])}</span><br>
      <span class="mute mono">${esc(c.sha.slice(0, 7))} · ${esc(c.commit.author.name)}</span></span>
      <span class="meta">${esc(ago(c.commit.author.date))}</span></li>`).join('') || '<li class="mute item">No commits yet.</li>';
  }).catch(() => { if ($('#commits')) $('#commits').innerHTML = '<li class="mute item">No commits yet.</li>'; });
  await drawFiles();
}

async function drawFiles() {
  const tree = await loadTree();
  const base = S.path ? S.path + '/' : '';
  const kids = new Map();
  for (const n of tree) {
    if (!n.path.startsWith(base)) continue;
    const rest = n.path.slice(base.length);
    if (!rest) continue;
    const top = rest.split('/')[0];
    const type = rest.includes('/') ? 'tree' : n.type;
    if (!kids.has(top) || type === 'tree') kids.set(top, type);
  }
  const items = [...kids].sort((a, b) => (a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] === 'tree' ? -1 : 1));
  const parts = S.path ? S.path.split('/') : [];
  $('#crumbs').innerHTML = `<button class="ghost" data-p="">${esc(S.repo.name)}</button>` +
    parts.map((p, i) => `<span>/</span><button class="ghost" data-p="${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</button>`).join('');
  $('#crumbs').onclick = e => { const b = e.target.closest('[data-p]'); if (b) { S.path = b.dataset.p; drawFiles(); } };
  $('#files').innerHTML = items.map(([name, type]) => `<li><button class="item" data-n="${esc(name)}" data-t="${type}">
      <span class="name mono">${type === 'tree' ? '▸ ' : ''}${esc(name)}</span></button></li>`).join('') ||
    '<li class="mute item">This folder is empty. Use Paste AI code or New file to add code.</li>';
  if (S.treeTruncated) $('#files').insertAdjacentHTML('beforeend', '<li class="mute item">This repository is very large; some files are not listed.</li>');
  $('#files').onclick = async e => {
    const b = e.target.closest('[data-n]'); if (!b) return;
    const p = base + b.dataset.n;
    if (b.dataset.t === 'tree') { S.path = p; return drawFiles(); }
    b.disabled = true;
    try {
      const f = await gh(`${repoPath()}/contents/${p.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(S.repo.branch)}`);
      if (f.size > 900000 || !f.content) { toast('This file is too large or binary to edit here'); b.disabled = false; return; }
      S.file = { path: p, sha: f.sha, text: dec(f.content) }; go('edit');
    } catch (err) { toast(err.message); b.disabled = false; }
  };
}

// --- editing -----------------------------------------------------------------------------------
function showEdit() {
  if (!S.repo || !S.file) return go('repo');
  view.innerHTML = `<section class="card">
      <label for="fpath">File</label><input id="fpath" class="mono" value="${esc(S.file.path)}" ${S.file.isNew ? '' : 'readonly'}>
      <label for="code">Code</label><textarea id="code" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea>
      <label for="msg">What changed</label><input id="msg" placeholder="Fix login screen">
      <div class="row" style="margin-top:12px"><button id="savef">Save to GitHub</button><button class="ghost" id="back">Back</button></div>
    </section>`;
  $('#code').value = S.file.text;
  $('#code').addEventListener('keydown', e => {
    if (e.key === 'Tab') { e.preventDefault(); const t = e.target, s = t.selectionStart; t.setRangeText('    ', s, t.selectionEnd, 'end'); }
  });
  $('#back').onclick = () => go('repo');
  $('#savef').onclick = async e => {
    const path = $('#fpath').value.trim().replace(/^\/+/, '');
    if (!path) return toast('Give the file a name');
    busy(e.target, true, 'Saving…');
    try {
      const r = await gh(`${repoPath()}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, {
        method: 'PUT',
        body: JSON.stringify({ message: $('#msg').value.trim() || `Update ${path}`, content: enc($('#code').value),
                               branch: S.repo.branch, ...(S.file.sha ? { sha: S.file.sha } : {}) }),
      });
      S.file = { path, sha: r.content.sha, text: $('#code').value }; S.tree = null;
      toast('Saved ' + path); busy(e.target, false);
    } catch (err) { busy(e.target, false); toast(err.status === 409 ? 'This file changed on GitHub since you opened it. Go back and open it again.' : err.message); }
  };
}

// --- pasted AI code ------------------------------------------------------------------------
// Accepts files marked as "=== path ===" lines, "File: path" lines before a code block, or a code block
// whose first line is a comment naming the file ("// app/src/main/.../MainActivity.kt").
function parsePasted(text) {
  const files = [];
  const lines = text.replace(/\r/g, '').split('\n');
  let cur = null, inFence = false, pending = null;
  const pathRe = /([\w.\-]+\/)*[\w.\-]+\.(kts?|java|xml|gradle|properties|json|pro|txt|md|toml|yml|yaml|html|css|js|py|sh)$/;
  const flush = () => { if (cur) { files.push({ path: cur.path, content: cur.lines.join('\n').replace(/\n+$/, '') + '\n' }); cur = null; } };
  for (const line of lines) {
    const marker = line.match(/^={3,}\s*(.+?)\s*={3,}\s*$/);
    if (marker && !inFence) { flush(); cur = { path: marker[1].trim(), lines: [] }; continue; }
    const fence = line.match(/^```/);
    if (fence) {
      if (!inFence) {
        inFence = true;
        const label = line.replace(/^```\w*\s*/, '').trim();
        if (pathRe.test(label)) { flush(); cur = { path: label, lines: [] }; }
        else if (pending) { flush(); cur = { path: pending, lines: [] }; }
        else if (!cur) { cur = { path: null, lines: [] }; }
        pending = null;
        continue;
      } else {
        inFence = false;
        if (cur && cur.path) flush(); else cur = null;
        continue;
      }
    }
    if (!inFence && !cur) {
      const named = line.match(/^\s*(?:#+\s*|\*\*|File:\s*|Path:\s*)*`?([\w.\-/]+\.[\w]+)`?\*?\*?:?\s*$/i);
      if (named && pathRe.test(named[1])) { pending = named[1]; continue; }
    }
    if (cur) {
      if (cur.path === null) {
        const c = line.match(/^\s*(?:\/\/|#|<!--)\s*(?:File:\s*)?([\w.\-/]+\.\w+)\s*(?:-->)?\s*$/i);
        if (c && pathRe.test(c[1])) { cur.path = c[1]; continue; }
      }
      cur.lines.push(line);
    }
  }
  flush();
  return files.filter(f => f.path && !f.path.includes('..') && !f.path.startsWith('/'));
}

function showPaste() {
  if (!S.repo) return go('repos');
  view.innerHTML = `<section class="card"><h2>Paste AI-written code</h2>
      <p class="hint">Paste the answer from Claude or ChatGPT. Each file needs its path, for example a line
      <span class="mono">=== app/src/main/java/com/me/app/MainActivity.kt ===</span> before it, or the path written just above its code block.
      Everything is saved to ${esc(S.repo.name)} as one change.</p>
      <textarea id="paste" spellcheck="false" placeholder="=== settings.gradle.kts ===&#10;rootProject.name = &quot;MyApp&quot;&#10;include(&quot;:app&quot;)"></textarea>
      <div class="row" style="margin-top:12px"><button id="check">Check files</button><button class="ghost" id="back">Back</button></div>
      <div id="out"></div></section>`;
  $('#back').onclick = () => go('repo');
  $('#check').onclick = () => {
    const files = parsePasted($('#paste').value);
    const issues = checkAndroidProject(files);
    $('#out').innerHTML = files.length ? `<h2 style="margin-top:16px">${files.length} files found</h2>
        <ul class="list">${files.map(f => `<li class="item"><span class="mono">${esc(f.path)}</span><span class="meta">${f.content.split('\n').length} lines</span></li>`).join('')}</ul>
        ${issues.map(i => `<div class="notice">${esc(i)}</div>`).join('')}
        <label for="cmsg">What changed</label><input id="cmsg" value="Add code from AI">
        <div class="row" style="margin-top:12px"><button id="commit">Save all and build APK</button><button class="ghost" id="commitOnly">Save only</button></div>`
      : '<div class="notice bad">No files with paths were found. Add a line like === path/to/File.kt === before each file.</div>';
    const doCommit = async (btn, build) => {
      busy(btn, true, 'Saving…');
      try {
        await commitFiles(files, $('#cmsg').value.trim() || 'Add code from AI');
        toast(`Saved ${files.length} files`); S.tree = null;
        if (build) { await startBuild(null); } else go('repo');
      } catch (err) { busy(btn, false); toast(err.message); }
    };
    if (files.length) {
      $('#commit').onclick = e => doCommit(e.target, true);
      $('#commitOnly').onclick = e => doCommit(e.target, false);
    }
  };
}

// Quick checks so a build does not fail on something we can see now.
function checkAndroidProject(files) {
  const have = new Set(files.map(f => f.path));
  const tree = new Set((S.tree || []).map(n => n.path));
  const exists = p => have.has(p) || tree.has(p);
  const out = [];
  if (!['settings.gradle.kts', 'settings.gradle'].some(exists)) out.push('No settings.gradle(.kts) at the top of the project yet: the build needs one.');
  if (!['app/build.gradle.kts', 'app/build.gradle'].some(exists)) out.push('No app/build.gradle(.kts) yet: the build needs one.');
  if (!exists('app/src/main/AndroidManifest.xml')) out.push('No app/src/main/AndroidManifest.xml yet: the build needs one.');
  for (const f of files) {
    const opens = (f.content.match(/[{(\[]/g) || []).length, closes = (f.content.match(/[})\]]/g) || []).length;
    if (/\.(kt|kts|java)$/.test(f.path) && Math.abs(opens - closes) > 0) out.push(`${f.path} has ${opens} opening and ${closes} closing brackets; the AI answer may be cut off.`);
    if (/\.\.\.\s*$|\/\/ \.\.\.|rest of (the )?code/i.test(f.content)) out.push(`${f.path} looks shortened ("..."): ask the AI for the whole file.`);
  }
  return out;
}

async function commitFiles(files, message) {
  const rp = repoPath(), branch = encodeURIComponent(S.repo.branch);
  let head;
  try { head = await gh(`${rp}/git/ref/heads/${branch}`); }
  catch (e) {
    if (e.status !== 409 && e.status !== 404) throw e;
    // Empty repository: the first file goes through the contents API, which creates the branch.
    const first = files[0];
    await gh(`${rp}/contents/${first.path.split('/').map(encodeURIComponent).join('/')}`, { method: 'PUT',
      body: JSON.stringify({ message, content: enc(first.content), branch: S.repo.branch }) });
    files = files.slice(1);
    if (!files.length) return;
    head = await gh(`${rp}/git/ref/heads/${branch}`);
  }
  const parent = await gh(`${rp}/git/commits/${head.object.sha}`);
  const tree = await gh(`${rp}/git/trees`, { method: 'POST', body: JSON.stringify({
    base_tree: parent.tree.sha,
    tree: files.map(f => ({ path: f.path, mode: '100644', type: 'blob', content: f.content })) }) });
  const commit = await gh(`${rp}/git/commits`, { method: 'POST', body: JSON.stringify({ message, tree: tree.sha, parents: [head.object.sha] }) });
  await gh(`${rp}/git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha: commit.sha }) });
}

// --- builds ------------------------------------------------------------------------------------
async function ensureWorkflow() {
  const p = `${repoPath()}/contents/.github/workflows/${WORKFLOW}`;
  try { await gh(`${p}?ref=${encodeURIComponent(S.repo.branch)}`); return false; }
  catch (e) { if (e.status !== 404) throw e; }
  const yml = await (await fetch(WORKFLOW)).text();
  await gh(p, { method: 'PUT', body: JSON.stringify({ message: 'Add AndroidForge build', content: enc(yml), branch: S.repo.branch }) });
  return true;
}

async function startBuild(btn) {
  busy(btn, true, 'Starting…');
  try {
    if (await ensureWorkflow()) { toast('Added the build setup to this repo'); await new Promise(r => setTimeout(r, 3000)); }
    await gh(`${repoPath()}/actions/workflows/${WORKFLOW}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: S.repo.branch }) });
    toast('Build started');
    go('builds');
  } catch (e) {
    busy(btn, false);
    toast(e.status === 403 || e.status === 404 ? 'GitHub refused: give the token Actions and Workflows write access for this repo' : e.message);
  }
}

let pollTimer;
async function showBuilds() {
  clearTimeout(pollTimer);
  if (!S.repo) { view.innerHTML = '<section class="card"><h2>Builds</h2><p class="mute">Open a repository first.</p></section>'; return; }
  view.innerHTML = `<section class="card"><div class="row"><h2 class="grow">Builds · ${esc(S.repo.name)}</h2>
      <button class="ghost" id="again">Build again</button></div><ul class="list" id="runs"><li class="mute item">Loading…</li></ul></section>`;
  $('#again').onclick = e => startBuild(e.target);
  await drawRuns();
}

async function drawRuns() {
  let runs;
  try { runs = (await gh(`${repoPath()}/actions/workflows/${WORKFLOW}/runs?per_page=10`)).workflow_runs; }
  catch (e) { if (e.status === 404) { $('#runs').innerHTML = '<li class="mute item">No builds yet. Tap Build APK on the repository page.</li>'; return; } throw e; }
  if (!$('#runs')) return;
  $('#runs').innerHTML = runs.map(r => {
    const st = r.status === 'completed' ? r.conclusion : r.status;
    return `<li style="padding:12px 0"><div class="row"><span class="pill ${esc(st)}">${esc(st)}</span>
      <span class="grow mono">#${r.run_number} · ${esc(r.head_sha.slice(0, 7))}</span><span class="meta">${esc(ago(r.created_at))}</span></div>
      <div id="run-${r.id}"></div>
      <div class="row" style="margin-top:8px">
        ${r.conclusion === 'success' ? `<button data-apk="${r.id}">Get APK</button>` : ''}
        <button class="ghost" data-steps="${r.id}">Details</button>
        <a href="${esc(r.html_url)}" target="_blank" rel="noopener">Open on GitHub</a></div></li>`;
  }).join('') || '<li class="mute item">No builds yet.</li>';
  $('#runs').onclick = e => {
    const a = e.target.closest('[data-apk]'), s = e.target.closest('[data-steps]');
    if (a) getApk(+a.dataset.apk, a); if (s) runDetails(+s.dataset.steps);
  };
  if (runs.some(r => r.status !== 'completed')) pollTimer = setTimeout(() => location.hash === '#builds' && drawRuns().catch(() => {}), 10000);
  runs.filter(r => r.conclusion === 'failure').slice(0, 1).forEach(r => runDetails(r.id));
}

async function runDetails(id) {
  const box = document.getElementById('run-' + id); if (!box) return;
  const { jobs } = await gh(`${repoPath()}/actions/runs/${id}/jobs`);
  const failed = jobs.filter(j => j.conclusion === 'failure');
  const notStarted = failed.length > 0 && failed.every(j => !j.runner_name && !(j.steps || []).length);
  box.innerHTML = notStarted
    ? `<div class="notice">GitHub did not start this build. That happens when your account has used its free Actions minutes
       for the month or has a payment problem. Check github.com → Settings → Billing and plans → Usage. Builds start again when
       the minutes reset or the payment is fixed.</div>`
    : jobs.map(j => `<ol class="steps">${(j.steps || []).map(s => `<li>${esc(s.name)} · <span class="pill ${esc(s.conclusion || s.status)}">${esc(s.conclusion || s.status)}</span></li>`).join('')}</ol>`).join('');
}

async function getApk(runId, btn) {
  busy(btn, true, 'Downloading…');
  try {
    const { artifacts } = await gh(`${repoPath()}/actions/runs/${runId}/artifacts`);
    const art = artifacts.find(a => a.name === 'apk') || artifacts[0];
    if (!art) throw new Error('This build kept no files');
    if (art.expired) throw new Error('This APK has expired; build again');
    const res = await fetch(art.archive_download_url, { headers: { Authorization: 'Bearer ' + S.token } });
    if (!res.ok) throw new Error('Download refused (' + res.status + ')');
    const zip = await JSZip.loadAsync(await res.blob());
    const links = [];
    for (const name of Object.keys(zip.files)) {
      if (!/\.(apk|aab)$/.test(name)) continue;
      const blob = new Blob([await zip.files[name].async('uint8array')], { type: 'application/vnd.android.package-archive' });
      links.push(`<a href="${URL.createObjectURL(blob)}" download="${esc(name.split('/').pop())}">${esc(name.split('/').pop())}</a> (${(blob.size / 1048576).toFixed(1)} MB)`);
    }
    document.getElementById('run-' + runId).innerHTML = `<div class="notice">Tap to save, then open the file to install: ${links.join('<br>')}</div>`;
    busy(btn, false);
  } catch (e) {
    busy(btn, false);
    document.getElementById('run-' + runId).innerHTML = `<div class="notice">${esc(e.message)}. You can also download it from the build's page on GitHub (Open on GitHub, then Artifacts).</div>`;
  }
}

// --- settings ----------------------------------------------------------------------------------
function showSettings() {
  view.innerHTML = `<section class="card"><h2>Account</h2>
      <p>Signed in to GitHub as <b>${esc(S.user.login)}</b>. The token is stored only in this browser.</p>
      <button class="ghost" id="out">Sign out</button></section>
    <section class="card"><h2>Where builds run</h2>
      <p class="mute">A browser cannot compile Android apps, so Build APK runs the build on GitHub Actions inside your own
      repository, using your account's free Actions minutes. The first build in a repo adds one file,
      <span class="mono">.github/workflows/${WORKFLOW}</span>. APK files are kept for 14 days.</p></section>`;
  $('#out').onclick = () => { save('af_token', null); save('af_repo', null); S.token = null; S.user = null; S.repo = null; go('repos'); };
}

route();
}
