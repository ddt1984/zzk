// 빌드 없이 Chromium 76에서 실행된다. ?. 와 ?? 는 쓰지 않는다.
(function () {
  'use strict';
  const SERVICE = 'http://127.0.0.1:8788';
  const COLS = 4;
  const PAGE = 20;
  const ROW_HEIGHT = 384; // 카드 356 + 간격 28
  const TABS = [['popular', '인기'], ['fav', '즐겨찾기'], ['search', '검색']];
  const QUALITIES = [0, 1080, 720, 480]; // 0 = 자동
  const $ = (id) => document.getElementById(id);
  const video = $('video');

  // ---------- 저장 (TizenBrew와 localStorage를 공유하므로 zzk. 접두사 사용) ----------
  function read(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem('zzk.' + key));
      return v === null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function write(key, v) { localStorage.setItem('zzk.' + key, JSON.stringify(v)); }
  let favs = read('favs', []); // [{id, name, image}]
  let quality = read('quality', 1080);
  let chatMode = read('chat', 'side');
  const isFav = (id) => favs.some((f) => f.id === id);

  // ---------- API ----------
  function getJson(path) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('GET', SERVICE + path);
      x.timeout = 10000;
      x.onload = () => {
        if (x.status !== 200) { reject(new Error('HTTP ' + x.status)); return; }
        try { resolve(JSON.parse(x.responseText)); } catch (e) { reject(e); }
      };
      x.onerror = () => reject(new Error('연결 실패'));
      x.ontimeout = () => reject(new Error('시간 초과'));
      x.send();
    });
  }
  const api = (path) => getJson(path).then((r) => {
    if (!r.content) { throw new Error(r.message || '응답 없음'); }
    return r.content;
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // 서비스는 화면과 동시에 켜지므로 준비될 때까지 기다린다.
  function waitService(left) {
    return getJson('/ping').catch((e) => {
      if (left <= 0) { throw e; }
      return wait(1000).then(() => waitService(left - 1));
    });
  }

  // ---------- 카드 데이터 ----------
  function liveItem(live, channel) {
    return {
      id: channel.channelId, name: channel.channelName, image: channel.channelImageUrl,
      title: live.liveTitle, thumb: (live.liveImageUrl || '').replace('{type}', '480') || live.defaultThumbnailImageUrl,
      viewers: live.concurrentUserCount, category: live.liveCategoryValue, live: true,
      adult: live.adult, blocked: live.tvAppViewingPolicyType && live.tvAppViewingPolicyType !== 'ALLOWED'
    };
  }
  function channelItem(c) {
    return { id: c.channelId, name: c.channelName, image: c.channelImageUrl, thumb: c.channelImageUrl, title: c.channelName, live: c.openLive };
  }
  const count = (n) => (n >= 10000 ? (n / 10000).toFixed(1) + '만' : String(n || 0));

  // ---------- 목록 화면 ----------
  let tab = 0;
  let items = [];
  let focus = -1; // -1이면 탭, 0 이상이면 카드
  let next = null; // 다음 페이지를 불러오는 함수
  let loading = false;
  let request = 0; // 탭을 바꾼 뒤 늦게 도착한 응답을 버리기 위한 번호

  function el(cls, text) {
    const d = document.createElement('div');
    d.className = cls;
    if (text !== undefined) { d.textContent = text; }
    return d;
  }

  function card(it) {
    const c = el('card');
    const th = el('thumb');
    if (it.thumb) { th.style.backgroundImage = 'url("' + encodeURI(decodeURI(it.thumb)) + '")'; }
    let badge = it.live ? (it.viewers === undefined ? 'LIVE' : 'LIVE ' + count(it.viewers)) : '오프라인';
    if (it.adult) { badge = '19세 · 시청 불가'; } else if (it.blocked) { badge = 'TV 시청 제한'; }
    th.appendChild(el('badge' + (it.live && !it.adult && !it.blocked ? ' live' : ''), badge));
    c.appendChild(th);
    c.appendChild(el('t', it.title));
    c.appendChild(el('c', it.name + (it.category ? ' · ' + it.category : '')));
    return c;
  }

  function append(list) {
    const seen = {};
    items.forEach((i) => { seen[i.id] = true; });
    list.forEach((it) => {
      if (seen[it.id]) { return; }
      seen[it.id] = true;
      items.push(it);
      $('grid').appendChild(card(it));
    });
  }

  function paint() {
    Array.from($('tabs').children).forEach((t, i) => {
      t.className = 'tab' + (i === tab ? ' on' : '') + (i === tab && focus < 0 ? ' focus' : '');
    });
    const old = $('grid').querySelector('.focus');
    if (old) { old.classList.remove('focus'); }
    if (focus >= 0 && $('grid').children[focus]) { $('grid').children[focus].classList.add('focus'); }
    const row = Math.max(0, Math.floor(focus / COLS));
    $('grid').style.transform = 'translateY(' + -Math.max(0, row - 1) * ROW_HEIGHT + 'px)';
    if (next && !loading && focus >= items.length - COLS * 2) { more(); }
  }

  function more() {
    const my = request;
    const load = next;
    loading = true;
    load().then((r) => {
      if (my !== request) { return; }
      loading = false;
      next = r.next;
      append(r.list);
      $('msg').textContent = items.length ? '' : r.empty;
      if (focus >= items.length) { focus = items.length - 1; }
      paint();
    }, (e) => {
      if (my !== request) { return; }
      loading = false;
      next = null;
      if (!items.length) { $('msg').textContent = '불러오지 못했습니다 (' + e.message + ')\n확인 버튼을 누르면 다시 시도합니다'; }
    });
  }

  function reset(loader) {
    request++;
    loading = false;
    items = [];
    focus = -1;
    next = loader;
    $('grid').textContent = '';
    $('msg').textContent = loader ? '불러오는 중...' : '';
    paint();
  }

  function popular(cursor) {
    const q = cursor ? '&' + Object.keys(cursor).map((k) => k + '=' + encodeURIComponent(cursor[k])).join('&') : '';
    return () => api('/service/v1/lives?size=' + PAGE + '&sortType=POPULAR' + q).then((c) => ({
      list: c.data.map((l) => liveItem(l, l.channel)),
      next: c.page && c.page.next ? popular(c.page.next) : null,
      empty: '방송이 없습니다'
    }));
  }

  // 방송 중인 채널을 위로 올린다. 한 채널의 조회가 실패해도 나머지는 표시한다.
  function favorites() {
    return Promise.all(favs.map((f) => api('/service/v1/channels/' + f.id).then((c) => {
      if (!c.openLive) { return channelItem(c); }
      return api('/service/v2/channels/' + f.id + '/live-detail').then((l) => liveItem(l, c));
    }).catch(() => ({ id: f.id, name: f.name, image: f.image, thumb: f.image, title: f.name, live: false })))).then((list) => ({
      list: list.filter((i) => i.live).concat(list.filter((i) => !i.live)),
      next: null,
      empty: '즐겨찾기가 없습니다\n방송을 보면서 확인 버튼을 누르면 추가할 수 있습니다'
    }));
  }

  function search(word) {
    const q = '?keyword=' + encodeURIComponent(word) + '&offset=0&size=';
    return () => Promise.all([
      api('/service/v1/search/lives' + q + PAGE),
      api('/service/v1/search/channels' + q + PAGE)
    ]).then((r) => ({
      list: r[0].data.map((d) => liveItem(d.live, d.channel)).concat(r[1].data.map((d) => channelItem(d.channel))),
      next: null,
      empty: '"' + word + '" 검색 결과가 없습니다'
    }));
  }

  function openTab(i) {
    tab = i;
    const name = TABS[i][0];
    $('q').style.display = name === 'search' ? 'block' : 'none';
    if (name === 'popular') { reset(popular(null)); }
    if (name === 'fav') { reset(favorites); }
    if (name === 'search') {
      reset(null);
      $('q').value = '';
      $('msg').textContent = '확인 버튼을 눌러 검색어를 입력하세요';
    }
  }

  function submitSearch() {
    const word = $('q').value.trim();
    $('q').blur();
    if (word) { reset(search(word)); }
  }

  let toastTimer = null;
  function toast(text) {
    clearTimeout(toastTimer);
    $('msg').textContent = text;
    toastTimer = setTimeout(() => { if (items.length) { $('msg').textContent = ''; } }, 2500);
  }

  function browseKey(k) {
    if (k === 'back') {
      if (focus >= 0) { focus = -1; paint(); return; }
      if (tab !== 0) { openTab(0); return; }
      if (window.tizen) { tizen.application.getCurrentApplication().exit(); }
      return;
    }
    if (focus < 0) {
      if (k === 'left' && tab > 0) { openTab(tab - 1); }
      if (k === 'right' && tab < TABS.length - 1) { openTab(tab + 1); }
      if (k === 'down' && items.length) { focus = 0; paint(); }
      if (k === 'ok') { if (TABS[tab][0] === 'search') { $('q').focus(); } else { openTab(tab); } }
      return;
    }
    if (k === 'ok') {
      const it = items[focus];
      if (it.adult) { toast('19세 방송은 로그인이 필요해 볼 수 없습니다'); return; }
      if (it.blocked) { toast('TV 시청이 제한된 방송입니다'); return; }
      openPlayer(it);
      return;
    }
    let f = focus;
    if (k === 'left' && f % COLS > 0) { f--; }
    if (k === 'right' && f % COLS < COLS - 1) { f++; }
    if (k === 'up') { f = f < COLS ? -1 : f - COLS; }
    if (k === 'down' && Math.floor(f / COLS) < Math.floor((items.length - 1) / COLS)) { f = Math.min(f + COLS, items.length - 1); }
    if (f < items.length) { focus = f; paint(); }
  }

  // ---------- 채팅 (로그인 없이 읽기 전용) ----------
  const CHAT_MODES = { side: '옆에', over: '영상 위', off: '끔' };
  const CHAT_MAX = 40;
  const NAME_COLORS = ['#ff9f9f', '#ffc27a', '#f5e27a', '#a6e88a', '#7ce0c3', '#83c9ff', '#b3a6ff', '#f2a3e6'];
  let chatId = null;
  let socket = null;
  let chatTimer = null;
  let chatFails = 0;
  let queue = [];

  function parse(text) { try { return JSON.parse(text) || {}; } catch (e) { return {}; } }

  // 최근 채팅(15101)과 실시간 채팅(93101, 93102)은 필드 이름이 다르다.
  function chatMessage(m) {
    const status = m.msgStatusType || m.messageStatusType;
    if (status && status !== 'NORMAL') { return null; }
    const type = m.msgTypeCode || m.messageTypeCode;
    if (type !== 1 && type !== 10) { return null; }
    const extras = parse(m.extras);
    return {
      user: m.uid || m.userId, time: m.msgTime || m.messageTime, name: parse(m.profile).nickname || '익명',
      text: m.msg || m.content || '', emojis: extras.emojis || {}, gift: type === 10 ? extras.payAmount || 0 : null
    };
  }

  function chatLine(m) {
    const line = el('line' + (m.gift !== null ? ' gift' : ''));
    line.zzk = m;
    const name = document.createElement('span');
    let hash = 0;
    for (let i = 0; i < m.name.length; i++) { hash = (hash * 31 + m.name.charCodeAt(i)) % 9973; }
    name.className = 'n';
    name.style.color = NAME_COLORS[hash % NAME_COLORS.length];
    name.textContent = m.name + (m.gift ? ' · 치즈 ' + m.gift : '');
    line.appendChild(name);
    m.text.split(/(\{:[^:}]+:\})/).forEach((part) => {
      const key = /^\{:([^:}]+):\}$/.exec(part);
      const url = key && m.emojis[key[1]];
      if (typeof url === 'string' && url.indexOf('https://') === 0) {
        const img = document.createElement('img');
        img.src = url;
        line.appendChild(img);
      } else if (part) { line.appendChild(document.createTextNode(part)); }
    });
    return line;
  }

  // 채팅이 몰려도 TV가 느려지지 않도록 모아서 그리고 오래된 줄은 지운다.
  setInterval(() => {
    if (!queue.length) { return; }
    const box = document.createDocumentFragment();
    queue.slice(-CHAT_MAX).forEach((m) => box.appendChild(chatLine(m)));
    queue = [];
    $('lines').appendChild(box);
    while ($('lines').children.length > CHAT_MAX) { $('lines').removeChild($('lines').firstChild); }
  }, 300);

  function removeBlind(b) {
    const hit = (m) => m.user === b.userId && m.time === b.messageTime;
    queue = queue.filter((m) => !hit(m));
    Array.from($('lines').children).forEach((l) => { if (hit(l.zzk)) { $('lines').removeChild(l); } });
  }

  function connectChat() {
    const id = chatId;
    getJson('/nng_main/v1/chats/access-token?channelId=' + id + '&chatType=STREAMING').then((r) => {
      if (id !== chatId || socket) { return; }
      const ws = new WebSocket('wss://kr-ss' + (Math.floor(Math.random() * 5) + 1) + '.chat.naver.com/chat');
      const send = (o) => ws.send(JSON.stringify(Object.assign({ ver: '3', svcid: 'game', cid: id }, o)));
      socket = ws;
      ws.onopen = () => send({ cmd: 100, tid: 1, bdy: { uid: null, devType: 2001, accTkn: r.content.accessToken, auth: 'READ' } });
      ws.onmessage = (e) => {
        if (socket !== ws) { return; }
        const m = parse(e.data);
        if (m.cmd === 0) { ws.send('{"ver":"3","cmd":10000}'); }
        if (m.cmd === 10100 && m.bdy && m.bdy.sid) {
          chatFails = 0;
          $('lines').textContent = '';
          send({ cmd: 5101, tid: 2, sid: m.bdy.sid, bdy: { recentMessageCount: 30 } });
        }
        let list = [];
        if (m.cmd === 15101) { list = m.bdy.messageList || []; }
        if (m.cmd === 93101 || m.cmd === 93102) { list = m.bdy || []; }
        list.map(chatMessage).forEach((c) => { if (c) { queue.push(c); } });
        if (m.cmd === 94008) { removeBlind(m.bdy); }
      };
      ws.onclose = () => { if (socket === ws) { socket = null; retryChat(); } };
    }).catch(() => { if (id === chatId) { retryChat(); } });
  }
  function retryChat() {
    clearTimeout(chatTimer);
    chatFails++;
    chatTimer = setTimeout(connectChat, Math.min(30000, 3000 * chatFails));
  }
  function openChat(id) {
    if (id === chatId || chatMode === 'off') { return; }
    closeChat();
    if (!id) { return; }
    chatId = id;
    connectChat();
  }
  function closeChat() {
    const ws = socket;
    chatId = null;
    socket = null;
    chatFails = 0;
    queue = [];
    clearTimeout(chatTimer);
    if (ws) { ws.close(); }
    $('lines').textContent = '';
  }
  function layoutChat() { $('player').className = chatMode === 'off' ? '' : chatMode; }
  function nextChatMode() {
    const names = Object.keys(CHAT_MODES);
    chatMode = names[(names.indexOf(chatMode) + 1) % names.length];
    write('chat', chatMode);
    layoutChat();
    if (chatMode === 'off') { closeChat(); } else { openChat(current.chatId); }
  }

  // ---------- 플레이어 ----------
  let current = null;
  let hls = null;
  let session = 0;
  let retries = 0;
  let retryTimer = null;
  let barTimer = null;
  let barOpen = false;
  let btn = 0;

  const BUTTONS = [
    { label: () => (video.paused ? '재생' : '일시정지'), run: togglePlay },
    { label: () => (isFav(current.id) ? '★ 즐겨찾기 해제' : '☆ 즐겨찾기'), run: toggleFav },
    { label: () => '화질: ' + (quality ? quality + 'p' : '자동'), run: nextQuality },
    { label: () => '실시간으로', run: goLive },
    { label: () => '채팅: ' + CHAT_MODES[chatMode], run: nextChatMode }
  ];

  function openPlayer(it) {
    current = it;
    retries = 0;
    btn = 0;
    $('player').style.display = 'block';
    $('browse').style.display = 'none';
    $('ptitle').textContent = it.title;
    $('pinfo').textContent = it.name;
    start();
    showBar();
  }

  function destroy() {
    session++;
    clearTimeout(retryTimer);
    if (hls) { hls.destroy(); hls = null; }
  }

  function closePlayer() {
    destroy();
    hideBar();
    closeChat();
    current = null;
    $('player').style.display = 'none';
    $('browse').style.display = 'block';
    if (TABS[tab][0] === 'fav') { openTab(tab); } else { paint(); }
  }

  function applyQuality() {
    if (!hls || !hls.levels.length) { return; }
    if (!quality) { hls.currentLevel = -1; return; }
    // 고른 화질 이하 중 가장 높은 것. 없으면 가장 낮은 것.
    let best = 0;
    hls.levels.forEach((l, i) => { if (l.height <= quality && l.height >= hls.levels[best].height) { best = i; } });
    hls.currentLevel = best;
  }

  function play() {
    const p = video.play();
    if (p) { p.catch(() => {}); }
  }

  function start() {
    destroy();
    const my = session;
    $('pmsg').textContent = '방송을 여는 중...';
    api('/service/v2/channels/' + current.id + '/live-detail').then((d) => {
      if (my !== session) { return; }
      if (d.status !== 'OPEN') { $('pmsg').textContent = '방송이 종료되었거나 방송 중이 아닙니다'; return; }
      if (d.adult) { $('pmsg').textContent = '19세 방송은 로그인이 필요해 볼 수 없습니다'; return; }
      if (d.tvAppViewingPolicyType && d.tvAppViewingPolicyType !== 'ALLOWED') { $('pmsg').textContent = 'TV 시청이 제한된 방송입니다'; return; }
      const list = d.livePlaybackJson ? JSON.parse(d.livePlaybackJson).media : [];
      const media = list.filter((m) => m.mediaId === 'HLS')[0];
      if (!media) { $('pmsg').textContent = '재생할 수 없는 방송입니다'; return; }
      current.chatId = d.chatChannelId;
      openChat(current.chatId);
      $('ptitle').textContent = d.liveTitle;
      $('pinfo').textContent = [d.channel.channelName, d.liveCategoryValue, count(d.concurrentUserCount) + '명 시청 중'].filter(Boolean).join(' · ');
      hls = new Hls({ maxBufferLength: 20, backBufferLength: 10 }); // TV 메모리 절약
      let recovered = false;
      hls.on(Hls.Events.MANIFEST_PARSED, () => { applyQuality(); play(); });
      hls.on(Hls.Events.ERROR, (ev, e) => {
        if (!e.fatal || my !== session) { return; }
        if (e.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; hls.recoverMediaError(); return; }
        retry(e.details);
      });
      hls.loadSource(media.path);
      hls.attachMedia(video);
    }).catch((e) => { if (my === session) { retry(e.message); } });
  }

  // 주소가 만료됐거나 방송이 끝났을 수 있으므로 방송 정보부터 다시 받는다.
  function retry(reason) {
    destroy();
    if (retries >= 5) { $('pmsg').textContent = '재생할 수 없습니다 (' + reason + ')'; return; }
    retries++;
    $('pmsg').textContent = '다시 연결하는 중... (' + retries + '/5)';
    retryTimer = setTimeout(start, 2000);
  }

  function togglePlay() { if (video.paused) { play(); } else { video.pause(); } }
  function toggleFav() {
    if (isFav(current.id)) { favs = favs.filter((f) => f.id !== current.id); } else { favs.unshift({ id: current.id, name: current.name, image: current.image }); }
    write('favs', favs);
  }
  function nextQuality() {
    quality = QUALITIES[(QUALITIES.indexOf(quality) + 1) % QUALITIES.length];
    write('quality', quality);
    applyQuality();
  }
  function goLive() {
    if (hls && hls.liveSyncPosition) { video.currentTime = hls.liveSyncPosition; }
    play();
  }

  function paintBar() {
    $('btns').textContent = '';
    BUTTONS.forEach((b, i) => $('btns').appendChild(el('btn' + (i === btn ? ' focus' : ''), b.label())));
  }
  function showBar() {
    barOpen = true;
    $('bar').style.display = 'block';
    paintBar();
    clearTimeout(barTimer);
    barTimer = setTimeout(hideBar, 5000);
  }
  function hideBar() {
    barOpen = false;
    clearTimeout(barTimer);
    $('bar').style.display = 'none';
  }

  function playerKey(k) {
    if (k === 'back') { if (barOpen) { hideBar(); } else { closePlayer(); } return; }
    if (k === 'playpause') { togglePlay(); showBar(); return; }
    if (k === 'play') { play(); return; }
    if (k === 'pause') { video.pause(); return; }
    if (!barOpen) { showBar(); return; }
    if (k === 'left' && btn > 0) { btn--; }
    if (k === 'right' && btn < BUTTONS.length - 1) { btn++; }
    if (k === 'ok') { BUTTONS[btn].run(); }
    showBar();
  }

  video.addEventListener('playing', () => { retries = 0; $('pmsg').textContent = ''; if (barOpen) { paintBar(); } });
  video.addEventListener('waiting', () => { if (hls) { $('pmsg').textContent = '버퍼링...'; } });
  video.addEventListener('pause', () => { if (barOpen) { paintBar(); } });

  // ---------- 리모컨 ----------
  const KEYS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'ok', 10009: 'back', 27: 'back', 10252: 'playpause', 415: 'play', 19: 'pause' };
  document.addEventListener('keydown', (e) => {
    if (document.activeElement === $('q')) {
      // 65376: TV 키보드 완료, 65385: 취소
      if (e.keyCode === 13 || e.keyCode === 65376) { e.preventDefault(); submitSearch(); }
      if (e.keyCode === 10009 || e.keyCode === 27 || e.keyCode === 65385) { e.preventDefault(); $('q').blur(); }
      return;
    }
    const k = KEYS[e.keyCode];
    if (!k) { return; }
    e.preventDefault();
    if (current) { playerKey(k); } else { browseKey(k); }
  });

  TABS.forEach((t) => $('tabs').appendChild(el('tab', t[1])));
  $('chat').appendChild(el('')).id = 'lines';
  layoutChat();
  hideBar();
  $('msg').textContent = '시작하는 중...';
  waitService(20).then(() => openTab(0), () => {
    openTab(0); // 실패하면 목록 화면이 오류와 재시도 방법을 보여준다.
  });
}());
