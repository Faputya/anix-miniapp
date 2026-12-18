(function () {
  'use strict';

  const tg = window.Telegram?.WebApp;
  if (tg) {
    tg.ready();
    tg.expand();
  }

  const BOT_LINK = 'https://t.me/AnixTogetherBot/Anixart_watching_together';
  const ANIX_HOST = 'https://api-s.anixsekai.com';
  const ANIX_UA = 'AniXartApp/9.0 (Android 14; Mobile)';

  const state = {
    serverUrl: localStorage.getItem('anix_server_url') || ('https://anix-sync-server.onrender.com'),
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

  function switchTab(tabId) {
    document.querySelectorAll('.tab-view').forEach(el => el.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));
    $(tabId)?.classList.add('active');
    document.querySelector(`.nav-btn[data-tab="${tabId}"]`)?.classList.add('active');
  }

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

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

    async function loadCatalog(mode = 'popular', queryText = '') {
    $('loader').classList.remove('hidden');
    $('anime-grid').innerHTML = '';
    try {
      let data;
      const baseProxy = `${state.serverUrl.replace(/\/$/, '')}/proxy?url=`;

      if (mode === 'search' && queryText) {
        const target = `${ANIX_HOST}/search/releases/0${state.token ? '?token=' + state.token : ''}`;
        const r = await fetch(baseProxy + encodeURIComponent(target), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-anix-ua': ANIX_UA },
          body: JSON.stringify({ query: queryText, searchBy: 0 })
        });
        data = await r.json();
      } else if (mode === 'bookmarks' && state.profile) {
        data = await anixFetch(`/profile/list/${state.profile.id}/1/0`, { query: { sort: 1 } });
      } else {
        const target = `${ANIX_HOST}/filter/0${state.token ? '?token=' + state.token : ''}`;
        const filterBody = {
          country: null,
          season: null,
          sort: 1,
          studio: null,
          age_ratings: [],
          category_id: null,
          episodes_from: null,
          episodes_to: null,
          episode_duration_from: null,
          episode_duration_to: null,
          genres: [],
          profile_list_exclusions: [],
          status_id: mode === 'ongoing' ? 2 : null,
          types: [],
          year_from: null,
          year_to: null,
          is_genres_exclude_mode_enabled: false
        };
        const r = await fetch(baseProxy + encodeURIComponent(target), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-anix-ua': ANIX_UA },
          body: JSON.stringify(filterBody)
        });
        data = await r.json();
      }

      if (data?.error) {
        throw new Error('Прокси: ' + data.error);
      }

      const list = data?.content || [];
      if (!list.length) {
        $('anime-grid').innerHTML = `<p class="muted">Список пуст (код ответа API: ${data?.code ?? 'нет'})</p>`;
      }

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
      $('anime-grid').innerHTML = `<p class="muted">Ошибка: ${e.message}. Если сервер Render спал, подождите 30 сек и нажмите «Популярное» ещё раз.</p>`;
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
      $('episodes-list').appendChild(div);
    });

    if (autoSelect?.episodePos != null) {
      const found = state.episodes.find(e => e.position === autoSelect.episodePos);
      if (found) playEpisode(found, false);
    }
  }
  async function resolveStream(epUrl) {
    const cleanUrl = epUrl.startsWith('//') ? 'https:' + epUrl : epUrl;
    const proxyPage = `${state.serverUrl.replace(/\/$/, '')}/proxy?url=${encodeURIComponent(cleanUrl)}`;
    try {
      const html = await (await fetch(proxyPage)).text();
      const m3u8Match = html.match(/(https?:)?\/\/[^"'\s\\]+\.m3u8[^"'\s\\]*/i);
      if (m3u8Match) {
        const link = m3u8Match[0].startsWith('//') ? 'https:' + m3u8Match[0] : m3u8Match[0];
        return { type: 'hls', url: link };
      }
    } catch (_) {}
    return { type: 'iframe', url: cleanUrl };
  }

  async function playEpisode(ep, broadcastToRoom = true) {
    state.currentEpisode = ep;
    document.querySelectorAll('.ep-item').forEach(el => el.classList.toggle('active', Number(el.dataset.pos) === ep.position));

    $('player-wrapper').classList.remove('hidden');
    $('now-playing-title').textContent = `${state.currentRelease.title_ru} — ${ep.name || ('Серия ' + ep.position)}`;

    const video = $('video-player');
    const iframe = $('iframe-player');
    if (state.hls) { state.hls.destroy(); state.hls = null; }

    const stream = await resolveStream(ep.url);
    if (stream.type === 'hls') {
      iframe.classList.add('hidden');
      iframe.src = '';
      video.classList.remove('hidden');
      if (Hls.isSupported()) {
        state.hls = new Hls();
        state.hls.loadSource(stream.url);
        state.hls.attachMedia(video);
      } else {
        video.src = stream.url;
      }
      video.play().catch(() => {});
    } else {
      video.pause();
      video.classList.add('hidden');
      iframe.classList.remove('hidden');
      iframe.src = stream.url;
    }

    if (state.token) {
      anixFetch(`/episode/watch/${state.currentRelease.id}/${state.currentSourceId}/${ep.position}`).catch(() => {});
      anixFetch(`/history/add/${state.currentRelease.id}/${state.currentSourceId}/${ep.position}`).catch(() => {});
    }

    if (broadcastToRoom && state.room && state.ws?.readyState === 1) {
      const dubObj = state.dubbers.find(d => d.id === state.currentDubberId);
      const srcObj = state.sources.find(s => s.id === state.currentSourceId);
      wsSend({
        t: 'media',
        media: {
          releaseId: state.currentRelease.id,
          title: state.currentRelease.title_ru || state.currentRelease.title_original,
          dubberId: state.currentDubberId,
          dubberName: dubObj?.name || '',
          sourceId: state.currentSourceId,
          sourceName: srcObj?.name || '',
          episodePos: ep.position,
          episodeName: ep.name || ''
        },
        pos: 0,
        play: true
      });
    }
  }

  const videoEl = $('video-player');
  videoEl.addEventListener('play', () => {
    if (!state.isApplyingRemote && state.room) wsSend({ t: 'play', pos: videoEl.currentTime, ts: Date.now() });
  });
  videoEl.addEventListener('pause', () => {
    if (!state.isApplyingRemote && state.room) wsSend({ t: 'pause', pos: videoEl.currentTime });
  });
  videoEl.addEventListener('seeked', () => {
    if (!state.isApplyingRemote && state.room) wsSend({ t: 'seek', pos: videoEl.currentTime });
  });
  videoEl.addEventListener('canplay', () => {
    if (state.room) wsSend({ t: 'ready', ready: true });
  });

  function wsSend(obj) {
    if (state.ws && state.ws.readyState === 1) state.ws.send(JSON.stringify(obj));
  }

  function connectRoom(action, code = null) {
    if (state.ws) state.ws.close();
    const wsUrl = state.serverUrl.replace(/^http/, 'ws').replace(/\/$/, '');
    const ws = new WebSocket(wsUrl);
    state.ws = ws;

    const userName = state.profile?.login || tg?.initDataUnsafe?.user?.first_name || 'Гость';

    ws.onopen = () => {
      $('ws-dot').classList.remove('offline');
      if (action === 'create') wsSend({ t: 'create', cid: state.cid, name: userName });
      if (action === 'join') wsSend({ t: 'join', cid: state.cid, name: userName, code });
    };

    ws.onclose = () => $('ws-dot').classList.add('offline');

    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.t === 'welcome') {
        state.room = { code: msg.code, mid: msg.mid, host: msg.host };
        $('room-bar').classList.remove('hidden');
        $('room-code-display').textContent = msg.code;
        $('room-lobby').classList.add('hidden');
        $('room-active-panel').classList.remove('hidden');
        renderMembers(msg.members, msg.host);
        msg.chat?.forEach(c => appendChat(c.name, c.text));
        if (msg.media) {
          openRelease(msg.media.releaseId, msg.media);
        }
      }
      if (msg.t === 'members') {
        if (state.room) state.room.host = msg.host;
        renderMembers(msg.members, msg.host);
      }
      if (msg.t === 'state') {
        if (msg.reason === 'media' && msg.media) {
          openRelease(msg.media.releaseId, msg.media);
          return;
        }
        state.isApplyingRemote = true;
        if (Math.abs(videoEl.currentTime - msg.pos) > 1.5) videoEl.currentTime = msg.pos;
        if (msg.playing && videoEl.paused) videoEl.play().catch(() => {});
        if (!msg.playing && !videoEl.paused) videoEl.pause();
        setTimeout(() => { state.isApplyingRemote = false; }, 250);
      }
      if (msg.t === 'chat') appendChat(msg.name, msg.text);
      if (msg.t === 'error') alert(msg.message);
    };
  }

  function renderMembers(members, hostMid) {
    $('room-members-count').textContent = `${members.length} чел.`;
    $('members-list').innerHTML = members.map(m => `
      <div class="member-item">
        <span>${m.name} ${m.mid === hostMid ? '👑' : ''}</span>
        <span style="color:${m.connected ? '#4caf50' : '#888'}">${m.connected ? 'В сети' : 'Офлайн'}</span>
      </div>
    `).join('');
  }

  function appendChat(name, text) {
    const div = document.createElement('div');
    div.className = 'chat-msg';
    div.innerHTML = `<strong>${name}:</strong> ${text}`;
    $('chat-messages').appendChild(div);
    $('chat-messages').scrollTop = $('chat-messages').scrollHeight;
  }

  $('btn-create-room').addEventListener('click', () => connectRoom('create'));
  $('btn-join-room').addEventListener('click', () => {
    const code = $('input-room-code').value.trim().toUpperCase();
    if (code) connectRoom('join', code);
  });

  $('btn-leave-room').addEventListener('click', () => {
    wsSend({ t: 'leave' });
    state.ws?.close();
    state.room = null;
    $('room-bar').classList.add('hidden');
    $('room-lobby').classList.remove('hidden');
    $('room-active-panel').classList.add('hidden');
  });

  $('btn-invite-tg').addEventListener('click', () => {
    if (!state.room) return;
    const inviteUrl = `${BOT_LINK}?startapp=room_${state.room.code}`;
    const shareLink = `https://t.me/share/url?url=${encodeURIComponent(inviteUrl)}&text=${encodeURIComponent('Заходи смотреть аниме вместе!')}`;
    if (tg) tg.openTelegramLink(shareLink);
    else window.open(shareLink, '_blank');
  });

  $('chk-guests-control').addEventListener('change', (e) => {
    wsSend({ t: 'settings', guestsCanControl: e.target.checked });
  });

  $('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('chat-input').value.trim();
    if (text) {
      wsSend({ t: 'chat', text });
      $('chat-input').value = '';
    }
  });

  renderAuth();
  loadCatalog('popular');

  const startParam = tg?.initDataUnsafe?.start_param || new URLSearchParams(location.search).get('startapp');
  if (startParam && startParam.startsWith('room_')) {
    const code = startParam.replace('room_', '').toUpperCase();
    switchTab('tab-room');
    connectRoom('join', code);
  }
})();
