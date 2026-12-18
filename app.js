(function () {
  'use strict';

  const tg = window.Telegram?.WebApp;
  if (tg) {
    tg.ready();
    tg.expand();
  }

  const BOT_LINK = 'https://t.me';
  const ANIX_HOST = 'https://anixsekai.com';
  const ANIX_UA = 'AniXartApp/9.0 (Android 14; Mobile)';

  const state = {
    serverUrl: localStorage.getItem('anix_server_url') || 'https://anix-sync-server.onrender.com',
    token: localStorage.getItem('anix_token') || null,
    profile: JSON.parse(localStorage.getItem('anix_profile') || 'null'),
    cid: localStorage.getItem('anix_cid') || ('tg_' + Math.random().toString(36).slice(2, 14) + Date.now().toString(36)),
    currentRelease: null,
    dubbers: [],
    sources: [],
    episodes: [],
    currentDubberId: null,
    currentSourceId: null,
    currentEpisode: null,
    hls: null,
    ws: null,
    room: null,
    isApplyingRemote: false
  };
  localStorage.setItem('anix_cid', state.cid);

  const $ = (id) => document.getElementById(id);

  // ── Запросы к API AniXart через наш прозрачный прокси ────────────
  async function anixFetch(path, { method = 'GET', body = null, query = {} } = {}) {
    const url = new URL(ANIX_HOST + path);
    if (state.token) url.searchParams.set('token', state.token);
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }

    const proxyUrl = `${state.serverUrl.replace(/\/$/, '')}/proxy?url=${encodeURIComponent(url.toString())}`;
    const headers = { 'x-anix-ua': ANIX_UA };
    if (body) headers['Content-Type'] = 'application/x-www-form-urlencoded';

    const res = await fetch(proxyUrl, {
      method,
      headers,
      body: body ? new URLSearchParams(body).toString() : null
    });
    return res.json();
  }

  // ── Навигация по вкладкам ────────────────────────────────────────
  function switchTab(tabId) {
    document.querySelectorAll('.tab-view').forEach(el => el.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));
    $(tabId)?.classList.add('active');
    document.querySelector(`.nav-btn[data-tab="${tabId}"]`)?.classList.add('active');
  }

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // ── Авторизация и Профиль AniXart ────────────────────────────────
  function renderAuth() {
    $('input-server-url').value = state.serverUrl;
    if (state.token && state.profile) {
      $('auth-guest').classList.add('hidden');
      $('auth-logged').classList.remove('hidden');
      $('profile-name').textContent = state.profile.login || 'Пользователь';
      $('profile-avatar').src = state.profile.avatar || '';
      $('chip-bookmarks').style.display = 'inline-block';
    } else {
      $('auth-guest').classList.remove('hidden');
      $('auth-logged').classList.add('hidden');
      $('chip-bookmarks').style.display = 'none';
    }
  }

  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('login-error').textContent = '';
    const login = $('login-user').value.trim();
    const password = $('login-pass').value;
    try {
      const data = await anixFetch('/auth/signIn', { method: 'POST', body: { login, password } });
      if (data.code === 0 && data.profileToken) {
        state.token = data.profileToken.token;
        state.profile = data.profile;
        localStorage.setItem('anix_token', state.token);
        localStorage.setItem('anix_profile', JSON.stringify(state.profile));
        renderAuth();
      } else {
        $('login-error').textContent = 'Неверный логин или пароль (код ' + data.code + ')';
      }
    } catch (err) {
      $('login-error').textContent = 'Ошибка сети. Проверьте сервер.';
    }
  });

  $('btn-logout').addEventListener('click', () => {
    state.token = null;
    state.profile = null;
    localStorage.removeItem('anix_token');
    localStorage.removeItem('anix_profile');
    renderAuth();
  });

  $('btn-save-server').addEventListener('click', () => {
    const val = $('input-server-url').value.trim();
    if (val) {
      state.serverUrl = val;
      localStorage.setItem('anix_server_url', val);
      alert('Адрес сервера сохранен');
    }
  });

  // ── Каталог и Поиск ──────────────────────────────────────────────
  async function loadCatalog(mode = 'popular', queryText = '') {
    $('loader').classList.remove('hidden');
    $('anime-grid').innerHTML = '';
    try {
      let data;
      if (mode === 'search' && queryText) {
        data = await anixFetch('/search/releases/0', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: null
        }).catch(() => null);
        // Fallback через GET-поиск
        const proxyUrl = `${state.serverUrl.replace(/\/$/, '')}/proxy?url=${encodeURIComponent(`${ANIX_HOST}/search/releases/0${state.token ? '?token=' + state.token : ''}`)}`;
        const r = await fetch(proxyUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-anix-ua': ANIX_UA },
          body: JSON.stringify({ query: queryText, searchBy: 0 })
        });
        data = await r.json();
      } else if (mode === 'bookmarks' && state.profile) {
        data = await anixFetch(`/profile/list/${state.profile.id}/1/0`, { query: { sort: 1 } });
      } else {
        const status = mode === 'ongoing' ? 2 : null;
        const proxyUrl = `${state.serverUrl.replace(/\/$/, '')}/proxy?url=${encodeURIComponent(`${ANIX_HOST}/filter/0${state.token ? '?token=' + state.token : ''}`)}`;
        const r = await fetch(proxyUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-anix-ua': ANIX_UA },
          body: JSON.stringify({ sort: 1, status_id: status })
        });
        data = await r.json();
      }

      const list = data?.content || [];
      list.forEach(anime => {
        const card = document.createElement('div');
        card.className = 'anime-card';
        card.innerHTML = `
          <img src="${anime.image}" loading="lazy" alt="" />
          <div class="anime-card-body">
            <div class="anime-title">${anime.title_ru || anime.title_original}</div>
            <div class="anime-meta">${anime.year || ''} • ${anime.episodes_released || '?'} эп.</div>
          </div>
        `;
        card.onclick = () => openRelease(anime.id);
        $('anime-grid').appendChild(card);
      });
    } catch (e) {
      $('anime-grid').innerHTML = '<p class="muted">Не удалось загрузить каталог. Сервер просыпается, обновите через 15 сек.</p>';
    } finally {
      $('loader').classList.add('hidden');
    }
  }

  document.querySelectorAll('.chip').forEach(chip => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      loadCatalog(chip.dataset.filter);
    });
  });

  $('btn-search').addEventListener('click', () => {
    const q = $('search-input').value.trim();
    if (q) loadCatalog('search', q);
  });

  // ── Страница релиза и Выбор серии ────────────────────────────────
  $('btn-back-home').addEventListener('click', () => switchTab('tab-home'));

  async function openRelease(releaseId, autoSelect = null) {
    switchTab('tab-release');
    $('episodes-list').innerHTML = '<div class="loader">Загрузка серий...</div>';
    $('player-wrapper').classList.add('hidden');

    const res = await anixFetch(`/release/${releaseId}`);
    const rel = res.release;
    state.currentRelease = rel;

    $('release-header').innerHTML = `
      <img src="${rel.image}" alt="" />
      <div>
        <h3>${rel.title_ru || rel.title_original}</h3>
        <div class="anime-meta">${rel.year || ''} • ★ ${rel.grade ? rel.grade.toFixed(1) : '—'}</div>
        <div class="release-desc">${rel.description || ''}</div>
      </div>
    `;

    const dubRes = await anixFetch(`/episode/${releaseId}`);
    state.dubbers = dubRes.types || [];
    $('select-dubber').innerHTML = state.dubbers.map(d => `<option value="${d.id}">${d.name} (${d.episodes_count})</option>`).join('');

    if (state.dubbers.length) {
      const targetDub = autoSelect?.dubberId || state.dubbers[0].id;
      $('select-dubber').value = targetDub;
      await loadSources(releaseId, targetDub, autoSelect);
    }
  }

  $('select-dubber').addEventListener('change', (e) => loadSources(state.currentRelease.id, e.target.value));
  $('select-source').addEventListener('change', (e) => loadEpisodes(state.currentRelease.id, state.currentDubberId, e.target.value));

  async function loadSources(releaseId, dubberId, autoSelect = null) {
    state.currentDubberId = Number(dubberId);
    const srcRes = await anixFetch(`/episode/${releaseId}/${dubberId}`);
    state.sources = srcRes.sources || [];
    $('select-source').innerHTML = state.sources.map(s => `<option value="${s.id}">${s.name}</option>`).join('');

    if (state.sources.length) {
      const targetSrc = autoSelect?.sourceId || state.sources[0].id;
      $('select-source').value = targetSrc;
      await loadEpisodes(releaseId, dubberId, targetSrc, autoSelect);
    }
  }

  async function loadEpisodes(releaseId, dubberId, sourceId, autoSelect = null) {
    state.currentSourceId = Number(sourceId);
    const epRes = await anixFetch(`/episode/${releaseId}/${dubberId}/${sourceId}`);
    state.episodes = epRes.episodes || [];

    $('episodes-list').innerHTML = '';
    state.episodes.forEach(ep => {
      const div = document.createElement('div');
      div.className = 'ep-item';
      div.dataset.pos = ep.position;
      div.innerHTML = `
        <span>${ep.name || ('Серия ' + ep.position)}</span>
        <span class="ep-watched">${ep.is_watched ? '✓ Просмотрено' : '▶'}</span>
      `;
      div.onclick = () => playEpisode(ep, true);
