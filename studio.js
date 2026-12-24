// Creatively Grow studio: gallery admin.
// The password is kept in sessionStorage and sent as a header; every
// privileged call is checked server-side.
const API = '/api/studio';
let KEY = sessionStorage.getItem('cg_studio_key') || '';
let CURRENT = null;
let PHOTO_BASE = '';

const $ = (id) => document.getElementById(id);

async function api(action, { method = 'GET', body, query = '' } = {}) {
  const res = await fetch(`${API}?action=${action}${query}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Studio-Key': KEY },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) { logout(); throw new Error('unauthorized'); }
  return res.json();
}

function logout() {
  sessionStorage.removeItem('cg_studio_key');
  KEY = '';
  $('app').hidden = true;
  $('login').style.display = 'flex';
}

// ---------- auth ----------
async function tryLogin(pw) {
  KEY = pw;
  const res = await fetch(`${API}?action=check`, { headers: { 'X-Studio-Key': pw } });
  if (!res.ok) { KEY = ''; return false; }
  sessionStorage.setItem('cg_studio_key', pw);
  return true;
}

$('loginBtn').addEventListener('click', async () => {
  const pw = $('pw').value.trim();
  if (!pw) return;
  $('loginError').textContent = '';
  if (await tryLogin(pw)) { showApp(); }
  else { $('loginError').textContent = 'Wrong password.'; }
});
$('pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('loginBtn').click(); });

function showApp() {
  $('login').style.display = 'none';
  $('app').hidden = false;
  loadGalleries();
}

// ---------- galleries ----------
async function loadGalleries() {
  const { galleries, photoBase } = await api('list');
  PHOTO_BASE = photoBase || '';
  const list = $('galleryList');
  list.innerHTML = '';
  $('emptyMsg').hidden = galleries && galleries.length;
  (galleries || []).forEach((g) => {
    const row = document.createElement('button');
    row.className = 'st-row';
    row.innerHTML = `
      <div class="st-row-main">
        <div class="st-tile">${logoHtml(g)}</div>
        <div>
          <strong>${escapeHtml(g.client_name)}</strong>
          <span>${g.title ? escapeHtml(g.title) + ' · ' : ''}${countLabel(g)}</span>
        </div>
      </div>
      <span class="st-row-go">&rarr;</span>`;
    row.addEventListener('click', () => openGallery(g));
    list.appendChild(row);
  });
}

// The client's logo, or their initial when none is set.
function logoHtml(g) {
  return g.logo_path
    ? `<img src="${PHOTO_BASE}${escapeHtml(g.logo_path)}" alt="">`
    : `<b>${escapeHtml((g.client_name || '?').trim().charAt(0).toUpperCase())}</b>`;
}

function renderLogoEdit() {
  $('logoTile').innerHTML = logoHtml(CURRENT);
  $('logoAddText').textContent = CURRENT.logo_path ? 'Change logo' : 'Add logo';
  $('logoRemove').hidden = !CURRENT.logo_path;
}

function logoSay(msg, bad) {
  $('logoMsg').textContent = msg || '';
  $('logoMsg').classList.toggle('is-bad', Boolean(bad));
}

// Same route a video poster takes: straight to storage under thumbs/, then the
// path is saved on the gallery. Sending null clears it.
async function saveLogo(path) {
  const r = await api('set-logo', { method: 'POST', body: { galleryId: CURRENT.id, path } });
  if (r.error) throw new Error(r.error);
  CURRENT.logo_path = path;
  renderLogoEdit();
}

$('logoFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file || !CURRENT) return;
  logoSay('Uploading logo…');
  try {
    const init = await api('photo-upload-init', { method: 'POST', body: {
      filename: file.name, galleryId: CURRENT.id, kind: 'thumb',
    }});
    if (!init || !init.uploadUrl) throw new Error('init failed');
    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', init.uploadUrl);
      xhr.setRequestHeader('Content-Type', file.type);
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300) ? resolve() : reject(new Error('upload ' + xhr.status));
      xhr.onerror = () => reject(new Error('network'));
      xhr.send(file);
    });
    await saveLogo(init.path);
    logoSay('');
  } catch (err) {
    console.error(err);
    logoSay('That logo did not save.', true);
  } finally {
    e.target.value = '';
  }
});

$('logoRemove').addEventListener('click', async () => {
  if (!CURRENT) return;
  logoSay('');
  try { await saveLogo(null); }
  catch (err) { console.error(err); logoSay('Could not remove the logo.', true); }
});

function openGallery(g) {
  CURRENT = g;
  $('listView').hidden = true;
  $('detailView').hidden = false;
  $('detailName').textContent = g.client_name;
  logoSay('');
  renderLogoEdit();
  $('shareLink').value = `${location.origin}/s?c=${g.slug}`;
  $('uploads').innerHTML = '';
  loadVideos();
  loadPhotos();
}

$('backBtn').addEventListener('click', () => {
  $('detailView').hidden = true;
  $('listView').hidden = false;
  CURRENT = null;
  loadGalleries();
});

$('copyBtn').addEventListener('click', () => {
  $('shareLink').select();
  navigator.clipboard.writeText($('shareLink').value);
  $('copyBtn').textContent = 'Copied';
  setTimeout(() => ($('copyBtn').textContent = 'Copy'), 1600);
});

// Open the client link exactly as the client sees it.
$('previewBtn').addEventListener('click', () => {
  if (CURRENT) window.open(`/s?c=${encodeURIComponent(CURRENT.slug)}`, '_blank', 'noopener');
});

// ---------- new gallery ----------
$('newBtn').addEventListener('click', () => $('newModal').classList.add('is-open'));
$('newClose').addEventListener('click', () => $('newModal').classList.remove('is-open'));
$('newModal').addEventListener('click', (e) => { if (e.target === $('newModal')) $('newModal').classList.remove('is-open'); });

$('createBtn').addEventListener('click', async () => {
  const clientName = $('clientName').value.trim();
  if (!clientName) { $('createError').textContent = 'Client name is required.'; return; }
  $('createBtn').disabled = true;
  try {
    const { gallery, error } = await api('create', { method: 'POST', body: {
      clientName, title: $('galTitle').value.trim(), note: $('galNote').value.trim(),
    }});
    if (error) throw new Error(error);
    $('newModal').classList.remove('is-open');
    $('clientName').value = $('galTitle').value = $('galNote').value = '';
    openGallery({ ...gallery, videoCount: 0, photoCount: 0 });
  } catch (e) {
    $('createError').textContent = 'Could not create that gallery.';
  } finally {
    $('createBtn').disabled = false;
  }
});

// ---------- videos ----------
// The rendered order is the saved order, so the arrows only ever swap two
// neighbours and then write the whole list back as 0..n-1.
let VIDEOS = [];

async function loadVideos() {
  if (!CURRENT) return;
  const { videos, libraryId } = await api('videos', { query: `&galleryId=${CURRENT.id}` });
  VIDEOS = videos || [];
  renderVideos(libraryId);
}

function renderVideos(libraryId) {
  const wrap = $('videoList');
  wrap.innerHTML = '';
  VIDEOS.forEach((v, i) => {
    const card = document.createElement('div');
    card.className = 'st-video';
    // The poster is cache-busted on upload, so the iframe is left alone and
    // simply picks up whatever thumbnail Bunny is serving for this video.
    card.innerHTML = `
      <div class="st-video-frame">
        <iframe src="https://iframe.mediadelivery.net/embed/${libraryId}/${v.bunny_guid}?autoplay=false&preload=false"
          loading="lazy" allow="encrypted-media;picture-in-picture;fullscreen" allowfullscreen></iframe>
      </div>
      <div class="st-video-meta">
        <div class="st-move">
          <button class="st-move-btn" data-dir="-1" ${i === 0 ? 'disabled' : ''} title="Move up">&uarr;</button>
          <button class="st-move-btn" data-dir="1" ${i === VIDEOS.length - 1 ? 'disabled' : ''} title="Move down">&darr;</button>
        </div>
        <input class="st-title-input" type="text" value="${escapeHtml(v.title || '')}"
          placeholder="Untitled" maxlength="200">
        <button class="st-share-btn" type="button">Copy link</button>
        <button class="st-thumb-btn" type="button">Thumbnail</button>
        <label class="st-thumb-btn st-replace-btn">Replace<input type="file" accept="video/*" hidden></label>
        <button class="st-remove">Remove</button>
      </div>
      <p class="st-video-note"></p>`;

    const note = card.querySelector('.st-video-note');
    const say = (msg, bad) => {
      note.textContent = msg || '';
      note.classList.toggle('is-bad', Boolean(bad));
    };

    card.querySelectorAll('.st-move-btn').forEach((b) => {
      b.addEventListener('click', () => moveVideo(i, Number(b.dataset.dir), libraryId));
    });

    // Save on blur or Enter. Escape puts the old title back.
    const input = card.querySelector('.st-title-input');
    let saved = v.title || '';
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
      if (e.key === 'Escape') { input.value = saved; input.blur(); }
    });
    input.addEventListener('blur', async () => {
      const title = input.value.trim();
      if (title === saved) return;
      try {
        const r = await api('rename-video', { method: 'POST', body: { id: v.id, title } });
        if (r.error) throw new Error(r.error);
        saved = title;
        v.title = title;
        say('Saved');
        setTimeout(() => say(''), 1500);
      } catch (err) {
        console.error(err);
        input.value = saved;
        say('Could not rename that video.', true);
      }
    });

    // One video's own share link. Same page as the gallery, scoped to this film.
    const share = card.querySelector('.st-share-btn');
    share.addEventListener('click', async () => {
      // Keyed to the row, not the Bunny guid: the row survives the video file
      // being replaced, so a link already sent keeps working.
      const link = `${location.origin}/v?c=${encodeURIComponent(CURRENT.slug)}`
        + `&g=${encodeURIComponent(v.id)}`;
      try {
        await navigator.clipboard.writeText(link);
        share.textContent = 'Copied';
      } catch (err) {
        // Clipboard access can be refused; showing the link still lets it be copied.
        console.error(err);
        share.textContent = 'Copied';
        prompt('Copy this link:', link);
      }
      setTimeout(() => (share.textContent = 'Copy link'), 1600);
    });

    card.querySelector('.st-thumb-btn').addEventListener('click', () => openThumb(v, say));

    // The input is reset only once the upload is done. Clearing it up front —
    // as this used to — drops the browser's handle on the file, and the uploader
    // reads a large video in chunks over minutes, so it was left reading a file
    // it no longer had access to. Bunny received the created video and no bytes.
    const replaceInput = card.querySelector('.st-replace-btn input');
    replaceInput.addEventListener('change', () => {
      const file = replaceInput.files && replaceInput.files[0];
      if (!file) return;
      if (!confirm(`Replace this video with "${file.name}"? The title, its place in `
        + 'the gallery, and any link you have already sent all stay the same.')) {
        replaceInput.value = '';
        return;
      }
      // A second replace on the same card while one is in flight just creates
      // another empty video in Bunny, so the control locks until it finishes.
      const label = replaceInput.closest('.st-replace-btn');
      if (label.classList.contains('is-busy')) return;
      replaceVideo(v, file, say, label).finally(() => { replaceInput.value = ''; });
    });

    card.querySelector('.st-remove').addEventListener('click', async () => {
      if (!confirm('Remove this video from the gallery?')) return;
      await api('remove-video', { method: 'POST', body: { id: v.id } });
      loadVideos();
    });

    wrap.appendChild(card);
  });
}

async function moveVideo(index, dir, libraryId) {
  const to = index + dir;
  if (to < 0 || to >= VIDEOS.length) return;
  const before = VIDEOS.slice();
  [VIDEOS[index], VIDEOS[to]] = [VIDEOS[to], VIDEOS[index]];
  renderVideos(libraryId);
  try {
    const r = await api('reorder-videos', { method: 'POST', body: { ids: VIDEOS.map((v) => v.id) } });
    if (r.error) throw new Error(r.error);
  } catch (err) {
    // The client gallery reads the saved order, so a failed write must not
    // leave the studio showing an order that was never stored.
    console.error(err);
    VIDEOS = before;
    renderVideos(libraryId);
    alert('That order could not be saved. Try again.');
  }
}

// Swap the file behind an existing video. A new Bunny video is uploaded (Bunny
// will not overwrite one) and its guid takes over this row, so the title, the
// position and every share link already sent are all unaffected.
// The same prominent progress row a normal upload gets. A replace used to
// report only into the small note under the card, so a large file looked like
// nothing was happening — and a reload part-way through aborts the upload and
// leaves Bunny holding a created video with no bytes in it.
function progressRow(name) {
  const row = document.createElement('div');
  row.className = 'st-upload';
  row.innerHTML = `<span class="st-upload-name">${escapeHtml(name)}</span>
    <div class="st-bar"><div class="st-bar-fill"></div></div>
    <span class="st-upload-pct">0%</span>`;
  $('uploads').appendChild(row);
  row.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const fill = row.querySelector('.st-bar-fill');
  const pct = row.querySelector('.st-upload-pct');
  return {
    set(p) { fill.style.width = p + '%'; pct.textContent = p + '%'; },
    done(text) { pct.textContent = text; row.classList.add('is-done'); setTimeout(() => row.remove(), 2500); },
    fail(text) { pct.textContent = text; row.classList.add('is-failed'); },
  };
}

async function replaceVideo(video, file, say, button) {
  const bar = progressRow(`Replacing "${video.title || 'video'}" with ${file.name}`);
  if (button) button.classList.add('is-busy');
  say('Uploading replacement…');
  try {
    const title = video.title || file.name.replace(/\.[^.]+$/, '');
    const auth = await api('upload-init', { method: 'POST', body: { title } });
    if (!auth || !auth.guid) throw new Error('init failed');

    await new Promise((resolve, reject) => {
      const upload = new tus.Upload(file, {
        endpoint: auth.endpoint,
        retryDelays: [0, 3000, 6000, 12000, 24000],
        headers: {
          AuthorizationSignature: auth.signature,
          AuthorizationExpire: String(auth.expiration),
          VideoId: auth.guid,
          LibraryId: String(auth.libraryId),
        },
        metadata: { filetype: file.type, title },
        onError: reject,
        onProgress: (sent, total) => bar.set(Math.round((sent / total) * 100)),
        onSuccess: resolve,
      });
      upload.start();
    });

    bar.set(100);
    const r = await api('replace-video', { method: 'POST', body: { id: video.id, guid: auth.guid } });
    if (r.error) throw new Error(r.error);
    bar.done('Replaced');
    say(r.thumbnailCarried
      ? 'Replaced. Your thumbnail was kept; it may take a few minutes to encode.'
      : 'Replaced. It may take a few minutes to encode.');
    setTimeout(() => loadVideos(), 2500);
  } catch (err) {
    console.error(err);
    // Say what actually failed. A bare "did not go through" left no way to tell
    // a rejected upload from a rejected swap without digging in the console.
    const detail = String((err && (err.message || err)) || '').slice(0, 140);
    bar.fail('Failed');
    say(`Replacement failed: ${detail || 'unknown error'}. The original is untouched.`, true);
  } finally {
    if (button) button.classList.remove('is-busy');
  }
}

// ---------- thumbnail picker ----------
// Bunny has no "set the thumbnail to this timestamp" API, so the frame is
// captured here: the MP4 is scrubbed in a <video>, the current frame is drawn
// to a canvas, and the result is uploaded exactly like a chosen image would be.
let THUMB = null; // { video, say }

function closeThumb() {
  const el = $('thumbVideo');
  el.pause();
  el.removeAttribute('src');
  el.load();
  $('thumbModal').classList.remove('is-open');
  THUMB = null;
}

$('thumbClose').addEventListener('click', closeThumb);
$('thumbModal').addEventListener('click', (e) => { if (e.target === $('thumbModal')) closeThumb(); });

async function openThumb(video, say) {
  THUMB = { video, say };
  const el = $('thumbVideo');
  const msg = $('thumbMsg');
  $('thumbError').textContent = '';
  msg.textContent = 'Loading video…';
  $('useFrameBtn').disabled = true;
  $('thumbModal').classList.add('is-open');

  try {
    const r = await api('video-src', { query: `&guid=${encodeURIComponent(video.bunny_guid)}` });
    if (!r || !r.url) throw new Error(r && r.error ? r.error : 'no source');
    el.src = r.url;
    el.onloadeddata = () => {
      msg.textContent = '';
      $('useFrameBtn').disabled = false;
    };
    el.onerror = () => { msg.textContent = 'That video would not load. You can still upload an image.'; };
  } catch (err) {
    console.error(err);
    // Uploading an image still works, so the picker stays open and says so.
    msg.textContent = String(err.message) === 'still encoding'
      ? 'This video is still processing. You can upload an image instead.'
      : 'Could not load the video. You can upload an image instead.';
  }
}

$('useFrameBtn').addEventListener('click', () => {
  if (!THUMB) return;
  const el = $('thumbVideo');
  if (!el.videoWidth) { $('thumbError').textContent = 'No frame to capture yet.'; return; }

  // Cap the long edge so a 4K frame does not become a huge poster upload.
  const scale = Math.min(1, 1280 / el.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(el.videoWidth * scale);
  canvas.height = Math.round(el.videoHeight * scale);
  canvas.getContext('2d').drawImage(el, 0, 0, canvas.width, canvas.height);

  canvas.toBlob((blob) => {
    if (!blob) {
      // Almost always the cross-origin rule: the canvas is tainted and unreadable.
      $('thumbError').textContent = 'That frame could not be captured. Try uploading an image.';
      return;
    }
    const { video, say } = THUMB;
    closeThumb();
    setThumbnail(video, new File([blob], 'frame.jpg', { type: 'image/jpeg' }), say);
  }, 'image/jpeg', 0.9);
});

$('thumbFile').addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file || !THUMB) return;
  const { video, say } = THUMB;
  closeThumb();
  // Reset only after the upload, for the same reason as the replace input above.
  setThumbnail(video, file, say).finally(() => { e.target.value = ''; });
});

// Upload the poster to the same storage the photos use, then hand Bunny the
// public URL. Bunny fetches it and serves it as the player thumbnail, so the
// client gallery needs no change.
async function setThumbnail(video, file, say) {
  say('Uploading thumbnail…');
  try {
    const init = await api('photo-upload-init', { method: 'POST', body: {
      filename: file.name, galleryId: CURRENT.id, kind: 'thumb',
    }});
    if (!init || !init.uploadUrl) throw new Error('init failed');

    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', init.uploadUrl);
      xhr.setRequestHeader('Content-Type', file.type);
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300) ? resolve() : reject(new Error('upload ' + xhr.status));
      xhr.onerror = () => reject(new Error('network'));
      xhr.send(file);
    });

    const r = await api('set-thumbnail', { method: 'POST', body: {
      guid: video.bunny_guid, path: init.path, id: video.id,
    }});
    if (r.error) throw new Error(r.error);
    say('Thumbnail updated. It can take a minute to show everywhere.');
    setTimeout(() => say(''), 6000);
  } catch (err) {
    console.error(err);
    say('That thumbnail did not save.', true);
  }
}

// ---------- upload ----------
const dz = $('dropzone');
['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => {
  e.preventDefault(); dz.classList.add('is-over');
}));
['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => {
  e.preventDefault(); dz.classList.remove('is-over');
}));
dz.addEventListener('drop', (e) => handleFiles(e.dataTransfer.files));
$('fileInput').addEventListener('change', (e) => handleFiles(e.target.files));

function handleFiles(files) {
  [...files].forEach((f) => {
    if (f.type.startsWith('video/')) uploadOne(f);
    else if (f.type.startsWith('image/')) uploadPhoto(f);
  });
}

async function uploadPhoto(file) {
  const row = document.createElement('div');
  row.className = 'st-upload';
  row.innerHTML = `<span class="st-upload-name">${escapeHtml(file.name)}</span>
    <div class="st-bar"><div class="st-bar-fill"></div></div>
    <span class="st-upload-pct">0%</span>`;
  $('uploads').appendChild(row);
  const fill = row.querySelector('.st-bar-fill');
  const pct = row.querySelector('.st-upload-pct');

  try {
    const title = file.name.replace(/\.[^.]+$/, '');
    const init = await api('photo-upload-init', { method: 'POST', body: {
      filename: file.name, galleryId: CURRENT.id,
    }});
    if (!init || !init.uploadUrl) throw new Error('init failed');

    await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', init.uploadUrl);
      xhr.setRequestHeader('Content-Type', file.type);
      xhr.upload.onprogress = (e) => {
        if (!e.lengthComputable) return;
        const p = Math.round((e.loaded / e.total) * 100);
        fill.style.width = p + '%';
        pct.textContent = p + '%';
      };
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300) ? resolve() : reject(new Error('upload ' + xhr.status));
      xhr.onerror = () => reject(new Error('network'));
      xhr.send(file);
    });

    await api('attach-photo', { method: 'POST', body: {
      galleryId: CURRENT.id, path: init.path, title, sortOrder: Date.now() % 100000,
    }});
    pct.textContent = 'Done';
    row.classList.add('is-done');
    setTimeout(() => { row.remove(); loadPhotos(); }, 1000);
  } catch (err) {
    console.error(err);
    pct.textContent = 'Failed';
    row.classList.add('is-failed');
  }
}

async function loadPhotos() {
  if (!CURRENT) return;
  const { photos, photoBase } = await api('photos', { query: `&galleryId=${CURRENT.id}` });
  const wrap = $('photoList');
  wrap.innerHTML = '';
  (photos || []).forEach((p) => {
    const card = document.createElement('div');
    card.className = 'st-photo';
    card.innerHTML = `
      <img src="${photoBase}${p.storage_path}" alt="${escapeHtml(p.title || '')}" loading="lazy">
      <button data-id="${p.id}" data-path="${p.storage_path}" class="st-photo-x" title="Remove">&times;</button>`;
    card.querySelector('.st-photo-x').addEventListener('click', async (e) => {
      if (!confirm('Remove this photo?')) return;
      await api('remove-photo', { method: 'POST', body: {
        id: e.target.dataset.id, path: e.target.dataset.path,
      }});
      loadPhotos();
    });
    wrap.appendChild(card);
  });
}

async function uploadOne(file) {
  const row = document.createElement('div');
  row.className = 'st-upload';
  row.innerHTML = `<span class="st-upload-name">${escapeHtml(file.name)}</span>
    <div class="st-bar"><div class="st-bar-fill"></div></div>
    <span class="st-upload-pct">0%</span>`;
  $('uploads').appendChild(row);
  const fill = row.querySelector('.st-bar-fill');
  const pct = row.querySelector('.st-upload-pct');

  try {
    const title = file.name.replace(/\.[^.]+$/, '');
    const auth = await api('upload-init', { method: 'POST', body: { title } });
    if (!auth || !auth.guid) throw new Error('init failed');

    await new Promise((resolve, reject) => {
      const upload = new tus.Upload(file, {
        endpoint: auth.endpoint,
        retryDelays: [0, 3000, 6000, 12000, 24000],
        headers: {
          AuthorizationSignature: auth.signature,
          AuthorizationExpire: String(auth.expiration),
          VideoId: auth.guid,
          LibraryId: String(auth.libraryId),
        },
        metadata: { filetype: file.type, title },
        onError: reject,
        onProgress: (sent, total) => {
          const p = Math.round((sent / total) * 100);
          fill.style.width = p + '%';
          pct.textContent = p + '%';
        },
        onSuccess: resolve,
      });
      upload.start();
    });

    await api('attach', { method: 'POST', body: {
      galleryId: CURRENT.id, guid: auth.guid, title,
    }});
    pct.textContent = 'Done';
    row.classList.add('is-done');
    setTimeout(() => { row.remove(); loadVideos(); }, 1200);
  } catch (err) {
    console.error(err);
    pct.textContent = 'Failed';
    row.classList.add('is-failed');
  }
}

function countLabel(g) {
  const parts = [];
  if (g.videoCount) parts.push(`${g.videoCount} video${g.videoCount === 1 ? '' : 's'}`);
  if (g.photoCount) parts.push(`${g.photoCount} photo${g.photoCount === 1 ? '' : 's'}`);
  return parts.length ? parts.join(' · ') : 'Empty';
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

// ---------- tabs ----------
// The blog list is public data served from the blog zone; it needs no studio key.
function showTab(name) {
  document.querySelectorAll('.st-tab[data-tab]').forEach((t) => {
    t.classList.toggle('is-on', t.dataset.tab === name);
  });
  const blog = name === 'blog';
  const invoices = name === 'invoices';
  $('blogView').hidden = !blog;
  $('invoiceView').hidden = !invoices;
  $('listView').hidden = blog || invoices;
  // Leaving the galleries tab should never strand the gallery detail view open.
  if (blog || invoices) $('detailView').hidden = true;
  else if (CURRENT) { $('listView').hidden = true; $('detailView').hidden = false; }
  if (blog) loadBlog();
  if (invoices) loadInvoices();
}

document.querySelectorAll('.st-tab[data-tab]').forEach((t) => {
  t.addEventListener('click', () => showTab(t.dataset.tab));
});

async function loadBlog() {
  const list = $('blogList');
  const err = $('blogError');
  err.textContent = '';
  list.innerHTML = '<p class="st-empty">Loading…</p>';
  try {
    const res = await fetch('/blog/index.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { posts } = await res.json();
    list.innerHTML = '';
    $('blogEmpty').hidden = posts.length > 0;
    posts.forEach((p) => {
      const row = document.createElement('a');
      row.className = 'st-row';
      row.href = p.url;
      row.target = '_blank';
      row.rel = 'noopener';
      row.innerHTML = `
        <span>
          <strong>${escapeHtml(p.title)}</strong>
          <span>${escapeHtml(p.dateDisplay)}</span>
          ${p.targetKeyword ? `<span class="st-row-kw">${escapeHtml(p.targetKeyword)}</span>` : ''}
        </span>
        <span class="st-row-go">&rarr;</span>`;
      list.appendChild(row);
    });
  } catch (e) {
    list.innerHTML = '';
    $('blogEmpty').hidden = true;
    err.textContent = `Could not load posts (${e.message}).`;
  }
}

// ---------- boot ----------
(async () => {
  if (KEY && await tryLogin(KEY)) showApp();
  else $('login').style.display = 'flex';
})();
