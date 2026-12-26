// 빌드 없이 Chromium 69에서 실행된다. ?. 와 ?? 는 쓰지 않는다.
(function () {
  'use strict';
  const SERVICE = 'http://127.0.0.1:8790';
  const COLS = 4;
  const PAGE = 20;
  const COL_WIDTH = 448; // 카드 416 + 간격 32
  const ROW_HEIGHT = 378; // 카드 348 + 간격 30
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
  // 19세와 TV 시청 제한은 이 앱에서 볼 수 없으므로 목록에 넣지 않는다.
  const hidden = (x) => !!(x.adult || x.tvAppViewingPolicyType && x.tvAppViewingPolicyType !== 'ALLOWED');
  function liveItem(live, channel) {
    return {
      id: channel.channelId, name: channel.channelName, image: channel.channelImageUrl,
      title: live.liveTitle, thumb: (live.liveImageUrl || '').replace('{type}', '270') || live.defaultThumbnailImageUrl,
      wide: (live.liveImageUrl || '').replace('{type}', '720') || live.defaultThumbnailImageUrl,
      viewers: live.concurrentUserCount, category: live.liveCategoryValue, live: true,
      hidden: hidden(live)
    };
  }
  function videoItem(v) {
    return {
      id: v.channel.channelId, name: v.channel.channelName, image: v.channel.channelImageUrl, vod: v.videoNo,
      title: v.videoTitle, thumb: (v.thumbnailImageUrl || '').replace(/^(https:\/\/video-phinf\.pstatic\.net\/[^?]+)$/, '$1?type=w480'), wide: v.thumbnailImageUrl, duration: v.duration, badge: clock(v.duration),
      sub: [(v.publishDate || '').slice(0, 10), v.videoCategoryValue].filter(Boolean).join(' · '),
      hidden: hidden(v)
    };
  }
  function channelItem(c) {
    return { id: c.channelId, name: c.channelName, image: c.channelImageUrl, thumb: c.channelImageUrl, title: c.channelName, live: c.openLive };
  }
  const count = (n) => (n >= 10000 ? (n / 10000).toFixed(1) + '만' : String(n || 0));

  function clock(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const two = (n) => (n < 10 ? '0' : '') + n;
    return Math.floor(s / 3600) + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60);
  }

  // ---------- 목록 화면 ----------
  let tab = 0;
  let items = [];
  let focus = -1; // -1이면 탭, 0 이상이면 카드
  let next = null; // 다음 페이지를 불러오는 함수
  let loading = false;
  let focusFirst = false; // 불러온 뒤 첫 카드로 바로 이동
  let saved = null; // 채널의 지난 방송 목록을 보는 동안 원래 목록을 보관한다
  let request = 0; // 탭을 바꾼 뒤 늦게 도착한 응답을 버리기 위한 번호

  function el(cls, text) {
    const d = document.createElement('div');
    d.className = cls;
    if (text !== undefined) { d.textContent = text; }
    return d;
  }

  function setImage(node, url) {
    // 프로필 원본은 수 MB인 경우도 있어 작은 크기로 받는다.
    if (url && node.classList.contains('face') && /^https:\/\/nng-phinf\.pstatic\.net\/[^?]+$/.test(url)) { url += '?type=f120_120_na'; }
    node.style.backgroundImage = url ? 'url("' + String(url).replace(/["\\\n]/g, encodeURIComponent) + '")' : '';
  }
  function badgeOf(it) {
    if (it.badge) { return it.badge; }
    if (!it.live) { return '오프라인'; }
    return it.viewers === undefined ? 'LIVE' : 'LIVE ' + count(it.viewers);
  }
  const isLive = (it) => it.live;

  function card(it) {
    const c = el('card');
    const th = el('thumb');
    const channelOnly = it.viewers === undefined && !it.vod;
    if (channelOnly) {
      const face = el('face big');
      setImage(face, it.image);
      th.appendChild(face);
    } else { setImage(th, it.thumb); }
    th.appendChild(el('badge' + (isLive(it) ? ' live' : ''), badgeOf(it)));
    const at = it.vod ? savedPosition(it.vod) : 0;
    if (at && it.duration) { th.appendChild(el('seen')).style.width = Math.min(100, at / it.duration * 100) + '%'; }
    c.appendChild(th);
    const meta = c.appendChild(el('meta'));
    if (!channelOnly && !it.vod) { setImage(meta.appendChild(el('face')), it.image); }
    const words = meta.appendChild(el('words'));
    words.appendChild(el('t', it.title));
    words.appendChild(el('c' + (!it.vod && isFav(it.id) ? ' fav' : ''), it.sub || it.name + (it.category ? ' · ' + it.category : '')));
    return c;
  }

  // 선택한 방송을 위쪽에 크게 보여준다. 빠르게 이동할 때는 그림을 바꾸지 않는다.
  let shotTimer = null;
  let shotUrl = '';
  function paintHero() {
    const it = items[Math.max(focus, 0)];
    clearTimeout(shotTimer);
    if (focus >= COLS) { return; } // 대표 화면이 가려져 있다
    $('hero').className = it ? '' : 'none';
    if (!it) { showShot(''); return; }
    $('hbadge').className = isLive(it) ? 'live' : '';
    $('hbadge').textContent = isLive(it) && it.viewers !== undefined ? 'LIVE  ' + count(it.viewers) + '명 시청 중' : badgeOf(it);
    $('htitle').textContent = it.title;
    $('hname').textContent = it.name;
    $('hsub').textContent = it.sub || it.category || '';
    setImage($('hface'), it.image);
    shotTimer = setTimeout(() => showShot(it.wide || ''), 350);
  }
  function showShot(url) {
    if (url === shotUrl) { return; }
    shotUrl = url;
    const on = document.querySelector('.shot.on');
    if (!url) { if (on) { on.classList.remove('on'); } return; }
    const img = new Image();
    img.onload = () => {
      if (url !== shotUrl) { return; }
      const shots = document.querySelectorAll('.shot');
      const to = shots[0].classList.contains('on') ? shots[1] : shots[0];
      const from = to === shots[0] ? shots[1] : shots[0];
      setImage(to, url);
      to.classList.add('on');
      from.classList.remove('on');
    };
    img.src = url;
  }

  function say(text) {
    $('msg').textContent = text;
  }

  function append(list) {
    const seen = {};
    const key = (i) => i.vod || i.id;
    items.forEach((i) => { seen[key(i)] = true; });
    list.forEach((it) => {
      if (seen[key(it)]) { return; }
      seen[key(it)] = true;
      items.push(it);
      $('grid').appendChild(card(it));
    });
  }

  let paintedTab = '';
  let focusedCard = null;
  let deep = false;
  function paint() {
    // 달라진 것만 바꿔 다시 그리는 양을 줄인다.
    const tabState = tab + (focus < 0 ? 'f' : '');
    if (tabState !== paintedTab) {
      paintedTab = tabState;
      Array.from($('tabs').children).forEach((t, i) => {
        t.className = 'tab' + (i === tab ? ' on' : '') + (i === tab && focus < 0 ? ' focus' : '');
      });
    }
    if (focusedCard) { focusedCard.classList.remove('focus'); }
    focusedCard = focus >= 0 ? $('grid').children[focus] || null : null;
    if (focusedCard) {
      focusedCard.classList.add('focus');
      $('ring').style.transform = 'translateX(' + focus % COLS * COL_WIDTH + 'px)';
    }
    $('ring').className = focusedCard ? '' : 'none';
    const row = Math.max(0, Math.floor(focus / COLS));
    // 선택한 줄은 항상 같은 높이에 있고, 아래로 가면 대표 화면이 위로 밀려난다.
    $('page').style.transform = 'translateY(' + -row * ROW_HEIGHT + 'px)';
    if ((row > 0) !== deep) { deep = row > 0; $('browse').className = deep ? 'deep' : ''; }
    paintHero();
    loadAhead();
  }

  // 다음 목록은 미리 받아 두고, 카드는 리모컨을 쉬는 틈에 한 장씩 만든다.
  // 한꺼번에 만들면 TV에서 이동이 멈춘다.
  let pending = [];
  let feedTimer = null;
  let lastKey = 0;
  function loadAhead() {
    if (next && !loading && !pending.length && focus >= items.length - COLS * 6) { more(); }
  }
  function feed() {
    clearTimeout(feedTimer);
    if (!pending.length) { loadAhead(); return; }
    const near = focus >= items.length - COLS * 2; // 곧 보일 줄이면 기다리지 않는다
    if (near || Date.now() - lastKey > 900) { append(pending.splice(0, near ? 2 : 1)); }
    feedTimer = setTimeout(feed, 40);
  }

  function more() {
    const my = request;
    const load = next;
    loading = true;
    load().then((r) => {
      if (my !== request) { return; }
      loading = false;
      next = r.next;
      const list = r.list.filter((i) => !i.hidden);
      if (items.length) { pending = list; feed(); return; }
      if (!list.length && next) { more(); return; }
      $('grid').textContent = '';
      append(list);
      say(items.length ? '' : r.empty);
      if (focusFirst && items.length) { focus = 0; }
      focusFirst = false;
      if (focus >= items.length) { focus = items.length - 1; }
      paint();
    }, (e) => {
      if (my !== request) { return; }
      loading = false;
      next = null;
      if (!items.length) { $('grid').textContent = ''; say('불러오지 못했습니다 (' + e.message + ')\n확인 버튼을 누르면 다시 시도합니다'); }
    });
  }

  function reset(loader) {
    request++;
    loading = false;
    clearTimeout(feedTimer);
    pending = [];
    items = [];
    focus = -1;
    next = loader;
    $('grid').textContent = '';
    say('');
    if (loader) { for (let i = 0; i < 8; i++) { $('grid').appendChild(el('skel')).appendChild(el('thumb')); } }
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
      return api('/service/v2/channels/' + f.id + '/live-detail').then((l) => {
        const it = liveItem(l, c);
        // 방송은 볼 수 없어도 즐겨찾기한 채널의 지난 방송은 열 수 있게 한다.
        return it.hidden ? Object.assign(channelItem(c), { live: false, badge: '지난 방송' }) : it;
      });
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

  function videos(id, page) {
    return () => api('/service/v1/channels/' + id + '/videos?sortType=LATEST&pagingType=PAGE&page=' + page + '&size=' + PAGE + '&videoType=REPLAY').then((c) => ({
      list: c.data.map(videoItem),
      next: page + 1 < c.totalPages ? videos(id, page + 1) : null,
      empty: '지난 방송이 없습니다'
    }));
  }
  function openChannel(ch) {
    saved = { items: items.concat(pending), focus: focus, next: next };
    $('sub').textContent = ch.name + ' · 지난 방송';
    $('q').style.display = 'none';
    focusFirst = true;
    reset(videos(ch.id, 0));
  }
  function leaveChannel() {
    const s = saved;
    saved = null;
    $('sub').textContent = '';
    $('q').style.display = TABS[tab][0] === 'search' ? 'block' : 'none';
    reset(null);
    const ready = (Math.floor(Math.max(s.focus, 0) / COLS) + 3) * COLS;
    append(s.items.slice(0, ready));
    pending = s.items.slice(ready);
    next = s.next;
    focus = s.focus;
    paint();
    feed();
  }

  function openTab(i) {
    tab = i;
    saved = null;
    $('sub').textContent = '';
    const name = TABS[i][0];
    $('q').style.display = name === 'search' ? 'block' : 'none';
    if (name === 'popular') { reset(popular(null)); }
    if (name === 'fav') { reset(favorites); }
    if (name === 'search') {
      reset(null);
      $('q').value = '';
      say('확인 버튼을 눌러 검색어를 입력하세요');
    }
  }

  function submitSearch() {
    const word = $('q').value.trim();
    $('q').blur();
    if (word) { reset(search(word)); }
  }

  // TizenBrew가 연 화면에서는 종료 기능을 못 쓸 수 있다. 그때는 TizenBrew 첫 화면으로 돌아간다.
  function leaveApp() {
    try { tizen.application.getCurrentApplication().exit(); } catch (e) { history.back(); return; }
    setTimeout(() => history.back(), 1000); // 종료되지 않고 남아 있을 때
  }

  function browseKey(k) {
    if (k === 'back') {
      if (saved) { leaveChannel(); return; }
      if (focus >= 0) { focus = -1; paint(); return; }
      if (tab !== 0) { openTab(0); return; }
      leaveApp();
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
      if (it.vod || it.live) { openPlayer(it); } else { openChannel(it); }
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
      user: m.uid || m.userId || m.userIdHash, time: m.msgTime || m.messageTime, name: parse(m.profile).nickname || '익명',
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
  // ---------- 지난 방송의 채팅: 재생 위치에 맞춰 보여준다 ----------
  const REPLAY_BACK = 30000; // 이동한 위치의 직전 30초 채팅부터 보여준다
  let replay = null; // {no, list: [{at, m}], next, loading, last}

  function openReplayChat(no) {
    closeChat();
    if (chatMode !== 'off') { replay = { no: no, list: [], next: null, loading: false, last: null }; }
  }
  function loadReplay(r, from) {
    r.loading = true;
    r.next = from;
    api('/service/v1/videos/' + r.no + '/chats?playerMessageTime=' + Math.floor(from)).then((c) => {
      if (r !== replay) { return; }
      (c.videoChats || []).forEach((v) => {
        const m = chatMessage(v);
        if (m) { r.list.push({ at: v.playerMessageTime, m: m }); }
      });
      r.next = c.nextPlayerMessageTime > from ? c.nextPlayerMessageTime : null;
      r.loading = false;
    }).catch(() => { setTimeout(() => { r.loading = false; }, 5000); }); // 5초 뒤 같은 위치부터 다시 시도
  }
  setInterval(() => {
    if (!replay || !hls || seekTo !== null || video.seeking || video.readyState < 2) { return; }
    const now = video.currentTime * 1000;
    if (replay.last === null || now < replay.last - 1000 || now > replay.last + 5000) {
      // 처음이거나 다른 위치로 이동했다. 늦게 온 이전 응답은 객체가 달라 무시된다.
      replay = { no: replay.no, list: [], next: null, loading: false, last: now };
      queue = [];
      $('lines').textContent = '';
      loadReplay(replay, Math.max(0, now - REPLAY_BACK));
      return;
    }
    replay.last = now;
    let n = 0;
    while (n < replay.list.length && replay.list[n].at <= now) { n++; }
    replay.list.splice(0, n).forEach((x) => queue.push(x.m));
    // 다음 묶음은 1분치가 남았을 때 미리 받는다.
    const tail = replay.list[replay.list.length - 1];
    if (!replay.loading && replay.next !== null && (!tail || tail.at - now < 60000)) { loadReplay(replay, replay.next); }
  }, 300);

  function closeChat() {
    replay = null;
    const ws = socket;
    chatId = null;
    socket = null;
    chatFails = 0;
    queue = [];
    clearTimeout(chatTimer);
    if (ws) { ws.close(); }
    $('lines').textContent = '';
  }
  function layoutChat() { $('player').className = (current && current.vod ? 'vod ' : '') + (chatMode === 'off' ? '' : chatMode); }
  function nextChatMode() {
    const names = Object.keys(CHAT_MODES);
    chatMode = names[(names.indexOf(chatMode) + 1) % names.length];
    write('chat', chatMode);
    layoutChat();
    if (chatMode === 'off') { closeChat(); } else if (!current.vod) { openChat(current.chatId); } else if (!replay) { openReplayChat(current.vod); }
  }

  // ---------- 플레이어 ----------
  let current = null;
  function notice(text) {
    $('pmsg').className = /\.\.\./.test(text) ? 'busy' : '';
    $('pmsg').textContent = text;
  }
  let hls = null;
  let session = 0;
  let retries = 0;
  let retryTimer = null;
  let barTimer = null;
  let barOpen = false;
  let btn = 0;
  let onSeek = false; // 다시보기에서 탐색 막대가 선택된 상태
  let seekTo = null; // 이동할 위치(초). 연속 입력을 모아 한 번에 이동한다.
  let seekTimer = null;
  let seekCount = 0; // 누르고 있는 동안 반복된 횟수
  let seekKeyAt = 0;
  let strip = null; // 장면 그림 묶음: {url, cols, rows, count, interval(초)}
  let stripPage = -1; // 보여주고 있는 그림
  let stripWant = -1; // 받고 있는 그림
  let stripTimer = null;
  let scenes = []; // 대표 장면: [{at, image}]
  let scene = -1; // 장면 선택 화면에서 고른 장면. -1이면 닫혀 있다.
  let positions = read('pos', []); // 이어보기: [[영상 번호, 초]] 최근 100개
  let lastTime = 0;

  const VOD_BUTTONS = [
    { icon: 'play', label: () => (video.paused ? '재생' : '일시정지'), run: togglePlay },
    { icon: 'scene', label: () => '장면 선택', run: openScenes },
    { icon: 'restart', label: () => '처음부터', run: () => { video.currentTime = 0; play(); } },
    { icon: 'star', label: () => (isFav(current.id) ? '즐겨찾기 해제' : '즐겨찾기'), run: toggleFav },
    { icon: 'quality', label: () => '화질: ' + (quality ? quality + 'p' : '자동'), run: nextQuality },
    { icon: 'chat', label: () => '채팅: ' + CHAT_MODES[chatMode], run: nextChatMode }
  ];
  const PLAIN_VOD_BUTTONS = VOD_BUTTONS.filter((b) => b.icon !== 'scene'); // 장면 그림이 없는 영상
  const LIVE_BUTTONS = [
    { icon: 'play', label: () => (video.paused ? '재생' : '일시정지'), run: togglePlay },
    { icon: 'star', label: () => (isFav(current.id) ? '즐겨찾기 해제' : '즐겨찾기'), run: toggleFav },
    { icon: 'quality', label: () => '화질: ' + (quality ? quality + 'p' : '자동'), run: nextQuality },
    { icon: 'live', label: () => '실시간으로', run: goLive },
    { icon: 'chat', label: () => '채팅: ' + CHAT_MODES[chatMode], run: nextChatMode },
    { icon: 'history', label: () => '지난 방송', run: () => { const ch = current; closePlayer(true); openChannel(ch); } }
  ];

  function openPlayer(it) {
    current = it;
    retries = 0;
    btn = 0;
    onSeek = !!it.vod;
    cancelSeek();
    closeScenes();
    strip = null;
    scenes = [];
    lastTime = it.vod ? savedPosition(it.vod) : 0;
    layoutChat();
    $('player').style.display = 'block';
    $('browse').style.visibility = 'hidden'; // display를 끄면 돌아올 때 목록 배치를 모두 다시 계산한다
    if (it.vod) { openReplayChat(it.vod); }
    setImage($('pface'), it.image);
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

  function closePlayer(stay) {
    savePosition();
    destroy();
    cancelSeek();
    closeScenes();
    hideBar();
    closeChat();
    current = null;
    $('player').style.display = 'none';
    $('browse').style.visibility = '';
    if (TABS[tab][0] === 'fav' && !saved && !stay) { openTab(tab); return; }
    // 이어보기 위치와 즐겨찾기 표시를 새로 그린다.
    if (items[focus]) { $('grid').replaceChild(card(items[focus]), $('grid').children[focus]); }
    paint();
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

  function savedPosition(no) {
    const p = positions.filter((x) => x[0] === no)[0];
    return p ? p[1] : 0;
  }
  function savePosition() {
    if (!current || !current.vod || !lastTime) { return; }
    positions = positions.filter((x) => x[0] !== current.vod);
    // 거의 끝까지 봤으면 다음에는 처음부터 재생한다.
    if (lastTime > 30 && !(video.duration && lastTime > video.duration - 60)) { positions.unshift([current.vod, Math.floor(lastTime)]); }
    positions = positions.slice(0, 100);
    write('pos', positions);
  }

  function getText(url) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('GET', url);
      x.setRequestHeader('Accept', 'application/dash+xml');
      x.timeout = 10000;
      x.onload = () => { if (x.status === 200) { resolve(x.responseText); } else { reject(new Error('HTTP ' + x.status)); } };
      x.onerror = () => reject(new Error('연결 실패'));
      x.ontimeout = () => reject(new Error('시간 초과'));
      x.send();
    });
  }
  // 재생 정보(MPD)에 들어 있는 HLS 주소를 꺼낸다.
  function vodUrl(d) {
    if (d.liveRewindPlaybackJson) { // 방송 직후 아직 변환 중인 영상
      const m = JSON.parse(d.liveRewindPlaybackJson).media.filter((x) => x.protocol === 'HLS')[0];
      if (m) { return Promise.resolve(m.path); }
    }
    if (!d.videoId || !d.inKey) { return Promise.reject(new Error('아직 볼 수 없는 영상')); }
    return getText('https://apis.naver.com/neonplayer/vodplay/v2/playback/' + d.videoId + '?key=' + encodeURIComponent(d.inKey)).then((t) => {
      // 긴 영상은 1MB가 넘으므로 전체를 해석하지 않고 필요한 부분만 찾는다.
      const url = (t.match(/<AdaptationSet [^>]*>/g) || []).filter((s) => attr(s, 'mimeType') === 'video/mp2t').map((s) => attr(s, 'nvod:m3u'))[0];
      if (!url) { throw new Error('HLS 없음'); }
      readScenes(t);
      return url;
    });
  }
  function attr(tag, name) {
    const m = new RegExp('\\s' + name + '="([^"]*)"').exec(tag);
    return m ? m[1].replace(/&amp;/g, '&') : '';
  }
  function readScenes(t) {
    const from = t.indexOf('<nvod:Thumbnails');
    const x = from < 0 ? '' : t.slice(from, t.indexOf('</nvod:Thumbnails>', from));
    const page = (/<nvod:Page [^>]*>/.exec(x) || [''])[0];
    const piece = (/<nvod:Piece [^>]*>/.exec(x) || [''])[0];
    const src = /patternType="sequence_pattern"[^>]*>(https:[^<]*#[^<]*)</.exec(x);
    const s = src && {
      url: src[1].replace(/&amp;/g, '&'), cols: +attr(page, 'column'), rows: +attr(page, 'row'),
      count: +attr(page, 'totalPieceSize'), interval: attr(piece, 'intervalType') === 'millisecond' ? attr(piece, 'interval') / 1000 : 0
    };
    strip = s && s.cols && s.rows && s.count && s.interval ? s : null;
    stripPage = -1;
    stripWant = -1;
    scenes = [];
    const each = /<nvod:Thumbnail targetTime="PT(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?">\s*<nvod:Source[^>]*>(https:[^<?]+)/g;
    for (let m = each.exec(x); m; m = each.exec(x)) {
      scenes.push({ at: (m[1] || 0) * 3600 + (m[2] || 0) * 60 + +(m[3] || 0), image: m[4] + '?type=w480' });
    }
  }

  function attach(url, options, my) {
    let recovered = false;
    hls = new Hls(options);
    hls.on(Hls.Events.MANIFEST_PARSED, () => { applyQuality(); play(); });
    hls.on(Hls.Events.ERROR, (ev, e) => {
      if (!e.fatal || my !== session) { return; }
      if (e.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) { recovered = true; hls.recoverMediaError(); return; }
      retry(e.details);
    });
    hls.loadSource(url);
    hls.attachMedia(video);
  }

  function startVod() {
    destroy();
    const my = session;
    notice('영상을 여는 중...');
    api('/service/v3/videos/' + current.vod).then((d) => {
      if (my !== session) { return null; }
      if (d.adult) { notice('19세 영상은 로그인이 필요해 볼 수 없습니다'); return null; }
      if (d.tvAppViewingPolicyType && d.tvAppViewingPolicyType !== 'ALLOWED') { notice('TV 시청이 제한된 영상입니다'); return null; }
      $('ptitle').textContent = d.videoTitle;
      $('pinfo').textContent = [current.name, current.sub].filter(Boolean).join(' · ');
      return vodUrl(d).then((url) => {
        if (my !== session) { return; }
        const token = url.indexOf('_lsu_sa_=') > 0 ? url.slice(url.indexOf('?')) : '';
        attach(url, {
          maxBufferLength: 20, backBufferLength: 10, startPosition: lastTime || 0,
          // 하위 재생목록과 영상 조각 주소에는 토큰이 없어 직접 붙인다.
          xhrSetup: (xhr, u) => { if (token && u.indexOf('?') < 0) { xhr.open('GET', u + token, true); } }
        }, my);
      });
    }).catch((e) => { if (my === session) { retry(e.message); } });
  }

  function start() {
    if (current.vod) { startVod(); return; }
    destroy();
    const my = session;
    notice('방송을 여는 중...');
    api('/service/v2/channels/' + current.id + '/live-detail').then((d) => {
      if (my !== session) { return; }
      if (d.status !== 'OPEN') { notice('방송이 종료되었거나 방송 중이 아닙니다'); return; }
      if (d.adult) { notice('19세 방송은 로그인이 필요해 볼 수 없습니다'); return; }
      if (d.tvAppViewingPolicyType && d.tvAppViewingPolicyType !== 'ALLOWED') { notice('TV 시청이 제한된 방송입니다'); return; }
      const list = d.livePlaybackJson ? JSON.parse(d.livePlaybackJson).media : [];
      const media = list.filter((m) => m.mediaId === 'HLS')[0];
      if (!media) { notice('재생할 수 없는 방송입니다'); return; }
      current.chatId = d.chatChannelId;
      openChat(current.chatId);
      $('ptitle').textContent = d.liveTitle;
      $('pinfo').textContent = [d.channel.channelName, d.liveCategoryValue, count(d.concurrentUserCount) + '명 시청 중'].filter(Boolean).join(' · ');
      attach(media.path, { maxBufferLength: 20, backBufferLength: 10 }, my); // TV 메모리 절약
    }).catch((e) => { if (my === session) { retry(e.message); } });
  }

  // 주소가 만료됐거나 방송이 끝났을 수 있으므로 방송 정보부터 다시 받는다.
  function retry(reason) {
    destroy();
    if (retries >= 5) { notice('재생할 수 없습니다 (' + reason + ')'); return; }
    retries++;
    notice('다시 연결하는 중... (' + retries + '/5)');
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

  // 24x24 선 아이콘
  const ICONS = {
    play: 'M7 4l13 8-13 8z', pause: 'M8 5v14M16 5v14', restart: 'M4 5v5h5M4.6 10a8 8 0 1 1-.6 4',
    star: 'M12 3l2.7 5.7 6.3.8-4.6 4.3 1.2 6.2-5.6-3-5.6 3 1.2-6.2L3 9.5l6.3-.8z',
    quality: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5v5M8 14.5v5', live: 'M5 5l9 7-9 7zM19 5v14',
    chat: 'M4 5h16v11h-9l-5 4v-4H4z', scene: 'M4 5h7v6H4zM14 5h6v6h-6zM4 14h7v5H4zM14 14h6v5h-6z', history: 'M12 7v5l3.5 2M4 5v4h4M4.3 9A8.2 8.2 0 1 1 4 13'
  };
  function button() {
    const d = el('btn');
    const ns = 'http://www.w3.org/2000/svg';
    const svg = d.appendChild(document.createElementNS(ns, 'svg'));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.appendChild(document.createElementNS(ns, 'path'));
    d.appendChild(document.createElement('span'));
    return d;
  }
  let barButtons = null;
  // 버튼은 한 번만 만들고 달라진 것만 바꾼다.
  function paintBar() {
    if (barButtons !== buttons()) {
      barButtons = buttons();
      $('btns').textContent = '';
      barButtons.forEach(() => $('btns').appendChild(button()));
    }
    barButtons.forEach((b, i) => {
      const d = $('btns').children[i];
      const state = [i === btn && !onSeek, b.icon === 'play' && !video.paused ? 'pause' : b.icon, b.icon === 'star' && isFav(current.id), b.label()];
      if (d.zzk === state.join()) { return; }
      d.zzk = state.join();
      d.className = 'btn' + (state[0] ? ' focus' : '');
      d.firstChild.firstChild.setAttribute('d', ICONS[state[1]]);
      d.firstChild.style.fill = state[2] ? 'currentColor' : '';
      d.lastChild.textContent = state[3];
    });
    $('seek').className = onSeek ? 'focus' : '';
    paintTime();
  }
  function buttons() { return !current.vod ? LIVE_BUTTONS : scenes.length ? VOD_BUTTONS : PLAIN_VOD_BUTTONS; }
  function paintTime() {
    if (!current || !current.vod) { return; }
    const t = seekTo === null ? video.currentTime || lastTime : seekTo;
    const d = video.duration || 0;
    $('fill').style.width = (d ? Math.min(100, t / d * 100) : 0) + '%';
    $('time').textContent = clock(t) + ' / ' + clock(d);
    if (seekTo !== null && d) { paintPreview(); }
  }
  // 짧게 누르면 10초, 누르고 있으면 30초 → 1분 → 5분으로 커진다. 긴 영상은 최대 10분까지 커진다.
  function seekBy(dir, held) {
    if (!video.duration) { return; }
    seekCount = held ? seekCount + 1 : 0;
    const top = Math.max(60, Math.min(600, Math.round(video.duration / 7200) * 60));
    const step = seekCount > 45 ? top : seekCount > 28 ? Math.min(300, top) : seekCount > 15 ? 60 : seekCount > 5 ? 30 : 10;
    const from = seekTo === null ? video.currentTime : seekTo;
    seekTo = Math.max(0, Math.min(video.duration - 5, from + dir * step));
    $('bar').className = 'scrub';
    clearTimeout(seekTimer);
    // 손을 떼면 장면을 볼 시간을 잠깐 준 뒤 이동한다.
    seekTimer = setTimeout(commitSeek, seekCount ? 1500 : 900);
  }
  function commitSeek() {
    if (seekTo === null) { return; }
    video.currentTime = seekTo;
    lastTime = seekTo;
    cancelSeek();
  }
  function cancelSeek() {
    clearTimeout(seekTimer);
    clearTimeout(stripTimer);
    seekTo = null;
    seekCount = 0;
    stripWant = stripPage;
    $('bar').className = '';
    paintTime();
  }
  function paintPreview() {
    const d = video.duration;
    const width = $('track').offsetWidth;
    const x = Math.max(192, Math.min(width - 192, seekTo / d * width));
    $('pre').style.transform = 'translateX(' + Math.round(x) + 'px)';
    $('pretime').textContent = clock(seekTo);
    const diff = Math.round(seekTo - video.currentTime);
    $('predelta').textContent = (diff < 0 ? '−' : '+') + clock(Math.abs(diff)).replace(/^0:0?/, '');
    $('frame').className = strip ? '' : 'none';
    if (!strip) { return; }
    const n = Math.min(strip.count - 1, Math.floor(seekTo / strip.interval));
    const size = strip.cols * strip.rows;
    const page = Math.floor(n / size);
    const i = n % size;
    $('frame').style.backgroundSize = strip.cols * 384 + 'px ' + strip.rows * 216 + 'px';
    $('frame').style.backgroundPosition = -(i % strip.cols) * 384 + 'px ' + -Math.floor(i / strip.cols) * 216 + 'px';
    if (page === stripWant) { return; }
    // 그림 한 장에 100장면이 들어 있어 크다. 빠르게 지나가는 동안에는 받지 않는다.
    stripWant = page;
    stripPage = -1;
    $('frame').style.backgroundImage = '';
    clearTimeout(stripTimer);
    stripTimer = setTimeout(() => loadStrip(page), 150);
  }
  // 처음 이동할 때 바로 보이도록 지금 구간의 그림을 미리 받아 둔다.
  let warmed = null;
  function warmStrip() {
    if (!strip || warmed === strip) { return; }
    warmed = strip;
    new Image().src = strip.url.replace('#', Math.floor(Math.min(strip.count - 1, lastTime / strip.interval) / (strip.cols * strip.rows)));
  }
  function loadStrip(page) {
    const s = strip;
    const img = new Image();
    img.src = s.url.replace('#', page);
    img.decode().then(() => {
      if (s !== strip || page !== stripWant) { return; }
      stripPage = page;
      setImage($('frame'), img.src);
    }).catch(() => {});
  }

  // ---------- 장면 선택 ----------
  const SCENE_COLS = 5;
  function openScenes() {
    if (!scenes.length) { return; }
    hideBar();
    const t = video.currentTime || lastTime;
    scene = 0;
    $('sgrid').textContent = '';
    scenes.forEach((s, i) => {
      if (s.at <= t) { scene = i; } // 지금 보는 구간부터 고른다
      const d = $('sgrid').appendChild(el('scene'));
      setImage(d.appendChild(el('pic')), s.image);
      d.appendChild(el('at', clock(s.at)));
    });
    $('scenes').style.display = 'block';
    paintScenes();
  }
  function paintScenes() {
    Array.from($('sgrid').children).forEach((d, i) => { d.className = 'scene' + (i === scene ? ' focus' : ''); });
  }
  function closeScenes() {
    scene = -1;
    $('scenes').style.display = 'none';
    $('sgrid').textContent = '';
  }
  function sceneKey(k) {
    if (k === 'back') { closeScenes(); showBar(); return; }
    if (k === 'ok') {
      video.currentTime = lastTime = scenes[scene].at;
      closeScenes();
      onSeek = true; // 이어서 좌우로 조금씩 맞출 수 있게 한다
      play();
      showBar();
      return;
    }
    if (k === 'left' && scene % SCENE_COLS > 0) { scene--; }
    if (k === 'right' && scene % SCENE_COLS < SCENE_COLS - 1 && scene < scenes.length - 1) { scene++; }
    if (k === 'up' && scene >= SCENE_COLS) { scene -= SCENE_COLS; }
    if (k === 'down' && scene + SCENE_COLS < scenes.length) { scene += SCENE_COLS; }
    paintScenes();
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

  function playerKey(k, repeat) {
    if (scene >= 0) { sceneKey(k); return; }
    if (seekTo !== null && k === 'back') { cancelSeek(); showBar(); return; }
    if (seekTo !== null && k === 'ok') { commitSeek(); showBar(); return; }
    if (seekTo !== null && (k === 'up' || k === 'down')) { return; }
    if (k === 'back') { if (barOpen) { hideBar(); } else { closePlayer(); } return; }
    if (k === 'playpause') { togglePlay(); showBar(); return; }
    if (k === 'play') { play(); return; }
    if (k === 'pause') { video.pause(); return; }
    if (current.vod && (k === 'left' || k === 'right') && (!barOpen || onSeek)) {
      onSeek = true;
      const now = Date.now();
      seekBy(k === 'left' ? -1 : 1, repeat || now - seekKeyAt < 180);
      seekKeyAt = now;
      showBar();
      return;
    }
    if (!barOpen) { showBar(); return; }
    if (current.vod && k === 'up' && onSeek && scenes.length) { openScenes(); return; }
    if (current.vod && k === 'up') { onSeek = true; }
    if (current.vod && k === 'down') { onSeek = false; }
    if (k === 'ok' && onSeek) { togglePlay(); showBar(); return; }
    if (k === 'left' && btn > 0) { btn--; }
    if (k === 'right' && btn < buttons().length - 1) { btn++; }
    if (k === 'ok') { buttons()[btn].run(); }
    if (current && scene < 0) { showBar(); } // '지난 방송'을 누르면 플레이어가 닫힌다
  }

  video.addEventListener('playing', () => { retries = 0; notice(''); warmStrip(); if (barOpen) { paintBar(); } });
  video.addEventListener('timeupdate', () => {
    if (!current || !current.vod || !hls || video.seeking || !video.currentTime) { return; }
    lastTime = video.currentTime;
    if (barOpen) { paintTime(); }
  });
  // TV를 그냥 꺼도 이어볼 수 있도록 주기적으로 저장한다.
  setInterval(() => { if (current && current.vod && !video.paused) { savePosition(); } }, 15000);
  video.addEventListener('ended', () => { if (current && current.vod) { notice('영상이 끝났습니다'); showBar(); } });
  video.addEventListener('waiting', () => { if (hls) { notice('버퍼링...'); } });
  video.addEventListener('pause', () => { if (barOpen) { paintBar(); } });

  // ---------- 리모컨 ----------
  const KEYS = { 37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'ok', 10009: 'back', 27: 'back', 10252: 'playpause', 415: 'play', 19: 'pause' };
  let skipIntro = null;
  document.addEventListener('keydown', (e) => {
    if (skipIntro) { e.preventDefault(); skipIntro(); return; }
    if (document.activeElement === $('q')) {
      // 65376: TV 키보드 완료, 65385: 취소
      if (e.keyCode === 13 || e.keyCode === 65376) { e.preventDefault(); submitSearch(); }
      if (e.keyCode === 10009 || e.keyCode === 27 || e.keyCode === 65385) { e.preventDefault(); $('q').blur(); }
      return;
    }
    const k = KEYS[e.keyCode];
    if (!k) { return; }
    e.preventDefault();
    if (current) { playerKey(k, e.repeat); } else { lastKey = Date.now(); browseKey(k); }
  });

  TABS.forEach((t) => $('tabs').appendChild(el('tab', t[1])));
  $('chat').appendChild(el('')).id = 'lines';
  layoutChat();
  hideBar();
  // 글꼴은 나중에 불러온다. 실패해도 TV 기본 글꼴로 보인다.
  const font = document.createElement('link');
  font.rel = 'stylesheet';
  font.href = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard-dynamic-subset.min.css';
  document.head.appendChild(font);

  // 첫 목록이 준비될 때까지 노이즈(main.html)를 보여준다.
  const splash = $('splash');
  // 소리가 늦게 나는 TV에서는 소리가 들릴 때까지 최대 1.8초 기다린다. 아무 버튼이나 누르면 바로 넘어간다.
  const heard = (left) => (left <= 0 || !window.zzkHeard || window.zzkHeard() ? null : wait(100).then(() => heard(left - 1)));
  const minimum = new Promise((r) => { skipIntro = r; wait(900).then(() => heard(9)).then(r); });
  // 서비스가 끝내 응답하지 않아도 목록을 열어 오류와 재시도 방법을 보여준다.
  const listed = waitService(20).catch(() => {}).then(() => {
    openTab(0);
    const limit = Date.now() + 6000;
    const check = () => (items.length || $('msg').textContent || Date.now() > limit ? null : wait(100).then(check));
    return check();
  });
  Promise.all([listed, minimum]).then(() => {
    skipIntro = null;
    splash.className = 'off';
    if (window.zzkHush) { window.zzkHush(); }
    setTimeout(() => { splash.style.display = 'none'; }, 400);
  });
}());
