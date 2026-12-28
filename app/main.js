// 빌드 없이 Chromium 69에서 실행된다. ?. 와 ?? 는 쓰지 않는다.
(function () {
  'use strict';
  const SERVICE = 'http://127.0.0.1:8790';
  const PAGE = 20;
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
  let chatMode = 'off'; // 고른 그림이 그대로 방송으로 이어지도록 채팅은 켤 때만 나온다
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
      title: v.videoTitle, thumb: (v.thumbnailImageUrl || '').replace(/^(https:\/\/video-phinf\.pstatic\.net\/[^?]+)$/, '$1?type=w480'), wide: v.thumbnailImageUrl, duration: v.duration,
      sub: [(v.publishDate || '').slice(0, 10), v.videoCategoryValue].filter(Boolean).join(' · '),
      hidden: hidden(v)
    };
  }
  function channelItem(c) {
    return { id: c.channelId, name: c.channelName, image: c.channelImageUrl, live: c.openLive };
  }
  const count = (n) => (n >= 10000 ? (n / 10000).toFixed(1) + '만' : String(n || 0));

  function clock(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const two = (n) => (n < 10 ? '0' : '') + n;
    return Math.floor(s / 3600) + ':' + two(Math.floor(s / 60) % 60) + ':' + two(s % 60);
  }

  // ---------- 목록 화면: 떠 있는 화면들 ----------
  // 세로 한 줄이 한 칸이고 오른쪽으로 이어진다. 앞뒤 몇 칸만 만들고, 지나간 칸은 새 방송에 다시 쓴다.
  const COLS = 4; // 한눈에 보이는 칸
  const BEND = 10; // 칸마다 꺾이는 각도. 작을수록 평평하다.
  const RAD = 640 / (BEND * Math.PI / 180); // 둥글게 늘어선 화면들의 반지름
  const H = 1114; // 큰 화면 3줄의 높이
  const EYE = 1000; // style.css의 perspective와 같아야 한다
  const FAR = 1600; // 고를 때의 거리
  const NEAR = 4; // 고른 화면이 앞으로 나온 거리
  const AHEAD = 11; // 그림을 미리 받아 둘 앞쪽 칸 수
  const big = (y) => [0, y + 179, 620, 358];
  const small = (row, down) => [-160, 160].map((x) => [x, row * 189 + 84.5 + (down || 0), 300, 169]);
  // 칸의 배치. 첫 자리가 가장 앞선 방송이라 가운데에 둔다.
  const FORM = {
    A: [big(378), big(0), big(756)],
    B: [big(378), big(0)].concat(small(4), small(5)),
    C: [big(0), big(756)].concat(small(2), small(3)),
    D: [big(378), big(756)].concat(small(0), small(1)),
    1: [big(378)], 2: [big(189), big(567)],
    4: [big(94), big(472)].concat(small(4, 94)), 5: [big(189)].concat(small(3), small(4))
  };
  let mode = 'wall'; // wall, menu, search
  let busy = true; // 화면이 날아가는 동안에는 리모컨을 받지 않는다
  let src = null; // 보고 있는 목록
  let home = null; // 첫 목록 (즐겨찾기 + 인기)
  let homeAt = 0;
  let trail = []; // 뒤로 버튼으로 돌아갈 목록
  let cur = null; // 고른 화면
  let request = 0; // 늦게 도착한 응답을 버리기 위한 번호
  let favsChanged = false;
  const mounted = new Map(); // 칸 번호 -> {o, list: 화면들}

  function el(cls, text) {
    const d = document.createElement('div');
    d.className = cls;
    if (text !== undefined) { d.textContent = text; }
    return d;
  }
  // 프로필 원본은 수 MB인 경우도 있어 작은 크기로 받는다.
  const faceUrl = (url) => (/^https:\/\/nng-phinf\.pstatic\.net\/[^?]+$/.test(url || '') ? url + '?type=f120_120_na' : url);
  function setImage(node, url) {
    if (node.classList.contains('face')) { url = faceUrl(url); }
    node.style.backgroundImage = url ? 'url("' + String(url).replace(/["\\\n]/g, encodeURIComponent) + '")' : '';
  }
  function say(text) { $('msg').textContent = text; }

  // ---------- 목록 조회 ----------
  function popular(cursor) {
    const q = cursor ? '&' + Object.keys(cursor).map((k) => k + '=' + encodeURIComponent(cursor[k])).join('&') : '';
    return () => api('/service/v1/lives?size=' + PAGE + '&sortType=POPULAR' + q).then((c) => ({
      list: c.data.map((l) => liveItem(l, l.channel)),
      next: c.page && c.page.next ? popular(c.page.next) : null
    }));
  }
  function videos(id, page) {
    return () => api('/service/v1/channels/' + id + '/videos?sortType=LATEST&pagingType=PAGE&page=' + page + '&size=' + PAGE + '&videoType=REPLAY').then((c) => ({
      list: c.data.map(videoItem),
      next: page + 1 < c.totalPages ? videos(id, page + 1) : null
    }));
  }
  // 한 채널의 조회가 실패하거나 늦어도 나머지는 표시한다.
  function favorites() {
    return Promise.all(favs.map((f) => {
      const offline = { id: f.id, name: f.name, image: f.image, live: false };
      const found = api('/service/v1/channels/' + f.id).then((c) => {
        if (!c.openLive) { return channelItem(c); }
        return api('/service/v2/channels/' + f.id + '/live-detail').then((l) => {
          const it = liveItem(l, c);
          // 방송은 볼 수 없어도 즐겨찾기한 채널의 지난 방송은 열 수 있게 한다.
          return it.hidden ? Object.assign(channelItem(c), { live: false, title: '여기서 볼 수 없는 방송을 하는 중' }) : it;
        });
      }).catch(() => offline);
      return Promise.race([found, wait(5000).then(() => offline)]);
    }));
  }
  // 볼 수 있는 방송이 하나라도 나올 때까지 불러온다.
  function firstPage(load) {
    return load().then((r) => {
      const list = r.list.filter((i) => !i.hidden);
      return list.length || !r.next ? { list: list, next: r.next } : firstPage(r.next);
    });
  }
  const keyOf = (it) => it.vod || it.id;
  // skip: 이미 앞에 나와서 다시 보여주지 않을 것
  function section(name, list, next, skip) {
    const sec = { name: name, items: [], next: next || null, seen: skip || {}, at: 0, block: 0, busy: false, plan: null };
    add(sec, list);
    return sec;
  }
  function add(sec, list) {
    list.forEach((it) => {
      if (it.hidden || sec.seen[keyOf(it)]) { return; }
      sec.seen[keyOf(it)] = true;
      sec.items.push(it);
    });
  }
  // 방송 중인 채널은 큰 화면으로 앞에, 쉬는 채널은 뒤쪽 칸의 작은 화면에 섞는다.
  function channels(name, list) {
    const on = list.filter((i) => i.live);
    const off = list.filter((i) => !i.live);
    const mixed = [];
    const plan = [];
    while (on.length || off.length) {
      const part = on.length > 2 * Math.ceil(off.length / 4) ? on.splice(0, 3) : on.splice(0, 2).concat(off.splice(0, 4));
      plan.push([0, 1, 2, 'A', 4, 5, 'B'][part.length]);
      part.forEach((i) => mixed.push(i));
    }
    const sec = section(name, mixed);
    sec.plan = plan;
    return sec;
  }
  const source = (title, sections) => ({ title: title, sections: sections.filter((s) => s.items.length), blocks: [], si: 0, at: null });
  const signature = (s) => (s.sections[0].plan ? s.sections[0].items.map((i) => i.id + !!i.live).join() : '');
  function loadHome() {
    favsChanged = false;
    return Promise.all([favorites(), firstPage(popular(null))]).then((r) => {
      const shown = {};
      r[0].forEach((i) => { if (i.live) { shown[i.id] = true; } });
      return source('', [channels('즐겨찾기', r[0]), section('인기 방송', r[1].list, r[1].next, shown)]);
    });
  }
  function fetchMore(s, sec) {
    if (sec.busy || !sec.next) { return; }
    sec.busy = true;
    sec.next().then((r) => {
      sec.busy = false;
      sec.next = r.next;
      add(sec, r.list);
      if (s === src) { wrapWindow(); }
    }).catch(() => { setTimeout(() => { sec.busy = false; }, 3000); }); // 다음에 움직일 때 다시 시도한다
  }
  // 필요한 만큼만 칸을 이어 붙인다.
  function grow(s, upto) {
    while (s.si < s.sections.length) {
      const sec = s.sections[s.si];
      const left = sec.items.length - sec.at;
      if (left < PAGE) { fetchMore(s, sec); }
      if (s.blocks.length > upto || sec.next && left < 6) { return; }
      if (!left) { s.si++; continue; }
      const form = sec.plan ? sec.plan[sec.block] : left === 3 ? 'A' : left < 6 ? left : 'AACABD'[sec.block % 6];
      s.blocks.push({ label: sec.block ? '' : sec.name, spots: FORM[form].map((q, i) => ({ q: q, item: sec.items[sec.at + i] })) });
      sec.at += FORM[form].length;
      sec.block++;
    }
  }

  // ---------- 썸네일 미리 받기 ----------
  // 앞으로 나올 화면의 그림을 미리 받아 풀어 둔다. 멀어진 것은 버려 메모리를 아낀다.
  const pics = new Map(); // 방송 -> {bmp, face}
  let waiting = [];
  let loads = 0;
  const channelOnly = (it) => it.viewers === undefined && !it.vod;
  // 채널에는 방송 그림이 없으므로 가장 최근의 지난 방송 그림을 쓴다. 없으면 프로필을 그린다.
  function shotOf(it) {
    if (!channelOnly(it)) { return Promise.resolve(it.thumb); }
    if (!it.shot) {
      it.shot = api('/service/v1/channels/' + it.id + '/videos?sortType=LATEST&pagingType=PAGE&page=0&size=5&videoType=REPLAY').then((c) => {
        const v = c.data.map(videoItem).filter((x) => !x.hidden && x.thumb)[0];
        return v ? v.thumb : '';
      }).catch(() => '');
    }
    return it.shot;
  }
  function getBlob(url) {
    return new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('GET', url);
      x.responseType = 'blob';
      x.timeout = 8000;
      x.onload = () => { if (x.status === 200) { resolve(x.response); } else { reject(new Error('HTTP ' + x.status)); } };
      x.onerror = x.ontimeout = () => reject(new Error('연결 실패'));
      x.send();
    });
  }
  const openUrl = (url) => /^https:\/\/livecloud-thumb\./.test(url || ''); // 코드로 받을 수 있게 허용된 서버
  function getBitmap(url) {
    if (!url) { return Promise.reject(new Error('그림 없음')); }
    // 파일로 받으면 그림을 푸는 일이 화면을 멈추지 않는다.
    if (openUrl(url)) { return getBlob(url).then((b) => createImageBitmap(b)); }
    const img = new Image();
    img.src = url;
    return img.decode().then(() => createImageBitmap(img));
  }
  function loadNext() {
    while (loads < 4 && waiting.length && !current) {
      const it = waiting.shift();
      const e = pics.get(it);
      if (!e || e.asked) { continue; }
      e.asked = true;
      loads++;
      shotOf(it).then(getBitmap).then((b) => ({ bmp: b, face: false }))
        .catch(() => getBitmap(faceUrl(it.image)).then((b) => ({ bmp: b, face: true })))
        .catch(() => null).then((r) => {
          loads--;
          if (r && pics.get(it) === e) {
            e.bmp = r.bmp;
            e.face = r.face;
            all().forEach((p) => { if (p.item === it) { jobs.push(p); } });
            pump();
          } else if (r) { r.bmp.close(); }
          loadNext();
        });
    }
  }
  function preload() {
    const c = Math.round(goal.yaw / BEND);
    const near = src.blocks.slice(Math.max(0, c - 5), c + AHEAD).map((b, i) => ({ b: b, far: Math.abs(i + Math.max(0, c - 5) - c) }));
    near.sort((m, n) => m.far - n.far); // 가까운 것부터 받는다
    const keep = new Set();
    near.forEach((x) => x.b.spots.forEach((s) => keep.add(s.item)));
    pics.forEach((e, it) => { if (!keep.has(it)) { if (e.bmp) { e.bmp.close(); } pics.delete(it); } });
    keep.forEach((it) => { if (!pics.has(it)) { pics.set(it, { bmp: null, face: false }); } });
    waiting = Array.from(keep).filter((it) => !pics.get(it).asked);
    loadNext();
  }

  // ---------- 화면 만들기 ----------
  // 한 칸(세로 한 줄)을 그림 한 장으로 만든다. TV가 움직일 조각이 적어야 부드럽다.
  // 고른 화면만 따로 밝은 그림(#spot)을 앞에 둔다.
  const TALL = H + 176; // 바닥에 비친 모습까지의 높이
  const SCALE = 0.7; // 칸 그림의 해상도
  const pool = [];
  let jobs = []; // 그림이 도착한 화면. 한꺼번에 그리면 TV에서 멈추므로 한 장씩 그린다.
  const turn = (n, near) => 'rotateY(' + -n * BEND + 'deg) translateZ(' + (near - RAD) + 'px)';
  function mount(n) {
    const b = src.blocks[n];
    let o = pool.pop();
    if (!o) {
      o = { el: el(''), pic: document.createElement('canvas'), tag: el('tag') };
      o.pic.width = 640 * SCALE;
      o.pic.height = Math.round(TALL * SCALE);
      o.el.appendChild(o.pic);
      o.el.appendChild(o.tag);
      $('ring').appendChild(o.el);
    }
    const c = o.pic.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, o.pic.width, o.pic.height);
    c.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    const list = b.spots.map((s, i) => ({ b: n, i: i, o: o, item: s.item, x: n * 640 + s.q[0], left: s.q[0], y: s.q[1], w: s.q[2], h: s.q[3], dead: false }));
    list.forEach(drawIn);
    o.tag.textContent = b.label;
    o.tag.style.top = Math.min.apply(null, list.map((p) => p.y - p.h / 2)) - 70 + 'px';
    o.el.className = 'col' + (dark ? ' dark' : '');
    o.el.style.transform = turn(n, 0);
    o.el.style.visibility = '';
    mounted.set(n, { o: o, list: list });
  }
  function unmount(n) {
    const m = mounted.get(n);
    m.list.forEach((p) => { p.dead = true; });
    m.o.el.style.visibility = 'hidden';
    pool.push(m.o);
    mounted.delete(n);
  }
  function clearWall() { Array.from(mounted.keys()).forEach(unmount); jobs = []; }
  // also: 지금 지나가는 중이라 함께 남겨 둘 칸
  function wrapWindow(also) {
    const c = goal.yaw / BEND;
    const lo = Math.max(0, Math.floor(Math.min(c, also === undefined ? c : also) - 4));
    const hi = Math.ceil(Math.max(c, also === undefined ? c : also) + 5);
    wrapped = c;
    grow(src, hi + AHEAD);
    Array.from(mounted.keys()).forEach((n) => { if (n < lo || n > hi) { unmount(n); } });
    for (let n = lo; n <= hi && n < src.blocks.length; n++) { if (!mounted.has(n)) { mount(n); } }
    preload();
  }
  function all() {
    const list = [];
    mounted.forEach((m) => m.list.forEach((p) => list.push(p)));
    return list;
  }

  function drawItem(c, it, x, y, w, h, light) {
    c.fillStyle = light < 1 ? '#0b0d11' : '#12151a';
    c.fillRect(x, y, w, h);
    const e = pics.get(it);
    if (!e || !e.bmp) { return; }
    const b = e.bmp;
    c.save();
    c.globalAlpha = light;
    if (!it.live && !it.vod) { c.filter = 'grayscale(1) brightness(.6)'; } // 쉬는 채널
    if (e.face) {
      const r = h * 0.28;
      c.beginPath();
      c.arc(x + w / 2, y + h / 2, r, 0, 7);
      c.clip();
      c.drawImage(b, x + w / 2 - r, y + h / 2 - r, r * 2, r * 2);
    } else {
      // 비율이 다른 그림은 넘치는 부분을 잘라 채운다.
      const k = Math.max(w / b.width, h / b.height);
      c.drawImage(b, (b.width - w / k) / 2, (b.height - h / k) / 2, w / k, h / k, x, y, w, h);
    }
    c.restore();
    const at = it.vod ? savedPosition(it.vod) : 0;
    if (at && it.duration) {
      c.fillStyle = '#7df0c8';
      c.fillRect(x, y + h * 0.975, w * Math.min(1, at / it.duration), h * 0.025);
    }
  }
  function drawIn(p) {
    const c = p.o.pic.getContext('2d');
    const x = 320 + p.left - p.w / 2;
    drawItem(c, p.item, x, p.y - p.h / 2, p.w, p.h, 0.5);
    if (p.y + p.h / 2 < H - 5) { return; }
    // 바닥에 비친 모습
    const top = H + 14;
    c.save();
    c.beginPath();
    c.rect(x, top, p.w, TALL - top);
    c.clip();
    c.clearRect(x, top, p.w, TALL - top);
    c.save();
    c.translate(0, top + p.h);
    c.scale(1, -1);
    drawItem(c, p.item, x, 0, p.w, p.h, 0.16);
    c.restore();
    c.globalCompositeOperation = 'destination-out';
    const g = c.createLinearGradient(0, top, 0, TALL);
    g.addColorStop(0, 'rgba(0,0,0,.2)');
    g.addColorStop(1, 'rgba(0,0,0,1)');
    c.fillStyle = g;
    c.fillRect(x, top, p.w, TALL - top);
    c.restore();
  }
  // 고른 화면. 옆 화면과 겹치지 않도록 크기는 그대로 두고 밝기와 테두리로 알린다.
  function paintSpot() {
    const s = $('spot');
    if (!cur) { s.style.visibility = 'hidden'; return; }
    s.style.width = cur.w + 'px';
    s.style.height = cur.h + 'px';
    s.style.left = -cur.w / 2 + 'px';
    s.style.top = -cur.h / 2 + 'px';
    s.style.transform = turn(cur.b, NEAR) + ' translate(' + cur.left + 'px,' + (cur.y - H / 2) + 'px)';
    s.style.visibility = '';
    drawItem($('spotpic').getContext('2d'), cur.item, 0, 0, 480, 270, 1);
  }

  // ---------- 카메라 ----------
  // 움직임은 모두 CSS transition에 맡긴다. 그림을 그리느라 코드가 바빠도 TV에서 끊기지 않는다.
  const goal = { yaw: 0, x: 0, y: 0, d: 2700 };
  const GLIDE = 'cubic-bezier(.2,.6,.25,1)';
  const LAND = 'cubic-bezier(.16,.9,.3,1)';
  const DIVE = 'cubic-bezier(.76,0,.24,1)';
  let view = 0; // 보이는 칸 중 맨 왼쪽
  let glideEnd = 0; // 옆으로 움직이는 것이 끝나는 때
  let glideAt = 0;
  let easeTimer = null;
  let wrapTimer = null;
  let wrapped = 0; // 칸을 마지막으로 만들었을 때의 가운데
  let dark = true; // 인트로가 끝날 때까지 새로 만든 화면은 꺼 둔다
  function place(ms, ease) {
    const ring = $('ring');
    ring.style.transition = ms ? 'transform ' + ms + 'ms ' + ease : 'none';
    ring.style.transform = 'translate3d(' + goal.x + 'px,' + goal.y + 'px,' + (EYE - goal.d + RAD) + 'px) rotateY(' + goal.yaw + 'deg)';
    if (!ms) { ring.getBoundingClientRect(); } // 다음 움직임이 이 자리에서 시작하게 한다
  }
  function fly(ms, ease) {
    clearTimeout(easeTimer);
    place(ms, ease);
    return wait(ms + 30);
  }
  // 고른 화면이 가운데 두 칸을 벗어날 때만 옆으로 움직인다.
  function look(p) {
    if (p.b < view + 1) { view = p.b - 1; }
    if (p.b > view + COLS - 2) { view = p.b - COLS + 2; }
    const n = src.blocks.length;
    if (src.si >= src.sections.length) { view = Math.min(view, n - COLS); } // 목록의 끝
    view = Math.max(0, view);
    goal.yaw = (Math.min(n, COLS) - 1 + view * 2) / 2 * BEND;
    goal.x = goal.y = 0;
    goal.d = FAR;
  }
  function dive(p) {
    goal.yaw = p.b * BEND;
    goal.x = -p.left;
    goal.y = -(p.y - H / 2) + 28; // 28: 화면 가운데(540)와 #ring의 top 차이
    goal.d = EYE * p.w / 1920 + NEAR;
  }
  // 도착한 그림을 한 장씩 그린다. 방송을 보는 동안에는 쉰다.
  let pumping = false;
  function pump() {
    if (pumping || current) { return; }
    pumping = true;
    const next = () => {
      while (jobs.length && jobs[0].dead) { jobs.shift(); }
      if (!jobs.length || current) { pumping = false; return; }
      // 움직이는 동안에는 보이는 화면만 그린다.
      const moving = glideEnd - Date.now();
      const i = moving > 0 ? jobs.findIndex((x) => !x.dead && Math.abs(x.b * BEND - goal.yaw) < 2.6 * BEND) : 0;
      if (i < 0) { setTimeout(next, moving); return; }
      const p = jobs.splice(i, 1)[0];
      drawIn(p);
      if (p === cur) { paintSpot(); light(p); }
      setTimeout(next, 30);
    };
    requestAnimationFrame(next);
  }

  // ---------- 고르기 ----------
  // 배경: 고른 방송의 빛이 은은하게 번진다. 넘길 때마다 바꾸면 번쩍이므로 멈춘 뒤에만 바꾼다.
  let lightTimer = null;
  let lit = null;
  let air = 0;
  function light(p) {
    clearTimeout(lightTimer);
    lightTimer = setTimeout(() => {
      const e = pics.get(p.item);
      if (p !== cur || p.dead || current || !e || !e.bmp) { return; }
      loadWide(p.item);
      if (lit === p.item) { return; }
      lit = p.item;
      const boxes = document.querySelectorAll('.air');
      air = 1 - air;
      const c = boxes[air].getContext('2d');
      c.globalCompositeOperation = 'source-over';
      c.clearRect(0, 0, 96, 54);
      c.drawImage(e.bmp, 0, 0, 6, 4);
      c.drawImage(boxes[air], 0.5, 0.5, 5, 3, 0, 0, 96, 54);
      c.globalCompositeOperation = 'destination-in';
      const g = c.createRadialGradient(48, 25, 0, 48, 25, 46);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, 96, 54);
      boxes[air].style.opacity = 0.3;
      boxes[1 - air].style.opacity = 0;
    }, 700);
  }
  // 들어갈 때 쓸 큰 그림을 미리 받는다. 라이브 그림은 5초면 만료되므로 직접 들고 있는다.
  let wide = { item: null, url: '' };
  function loadWide(it) {
    if (wide.item === it || !it.wide) { return; }
    if (wide.url) { URL.revokeObjectURL(wide.url); }
    const mine = wide = { item: it, url: '' };
    if (!openUrl(it.wide)) { new Image().src = it.wide; return; }
    getBlob(it.wide).then((b) => { if (wide === mine) { mine.url = URL.createObjectURL(b); } }).catch(() => {});
  }
  function describe(it) {
    if (it.vod) {
      const at = savedPosition(it.vod);
      return [it.sub, clock(it.duration), at ? clock(at) + '까지 봄' : ''].filter(Boolean).join('  ·  ');
    }
    if (!it.live) { return '지난 방송 보기'; }
    return [it.category, it.viewers === undefined ? '' : it.viewers.toLocaleString() + '명 시청 중'].filter(Boolean).join('  ·  ');
  }
  function paint() {
    paintSpot();
    $('where').textContent = src ? src.title : '';
    $('title').textContent = '';
    $('meta').textContent = '';
    if (!cur) { return; }
    const it = cur.item;
    src.at = { b: cur.b, i: cur.i };
    $('title').textContent = !channelOnly(it) ? it.title : it.live ? '방송 중' : it.title && it.title !== it.name ? it.title : '방송 쉬는 중';
    const name = document.createElement('b');
    name.textContent = (isFav(it.id) ? '★ ' : '') + it.name;
    $('meta').appendChild(name);
    $('meta').appendChild(document.createTextNode(describe(it)));
    light(cur);
  }
  // 누른 방향에서 가장 가까운 화면
  function pick(from, k) {
    const flat = k === 'left' || k === 'right';
    const sign = k === 'right' || k === 'down' ? 1 : -1;
    let best = null;
    let score = 1e9;
    all().forEach((q) => {
      if (q === from) { return; }
      const dx = q.x - from.x;
      const dy = q.y - from.y;
      const ahead = flat ? sign * dx - (from.w + q.w) / 2 : sign * dy - (from.h + q.h) / 2;
      const aside = flat ? Math.abs(dy) - (from.h + q.h) / 2 : Math.abs(dx) - (from.w + q.w) / 2;
      if (ahead < -5 || ahead > 1300 || !flat && aside > 0) { return; }
      const v = ahead * 3 + Math.max(0, aside) * 2 + Math.abs(flat ? dy : dx);
      if (v < score) { score = v; best = q; }
    });
    return best;
  }
  function select(p) {
    const before = goal.yaw;
    cur = p;
    look(p);
    if (goal.yaw !== before && !busy) {
      // 누르고 있으면 일정한 빠르기로 흐르다가 손을 떼면 부드럽게 멈춘다.
      const gap = Date.now() - glideAt;
      glideAt = Date.now();
      clearTimeout(easeTimer);
      if (gap < 400) {
        place(gap * 2, 'linear');
        easeTimer = setTimeout(() => { if (!busy && !current) { place(450, GLIDE); } }, gap * 1.5);
      } else { place(450, GLIDE); }
      // 새 칸은 멈춘 뒤에 만든다. 계속 넘기고 있어 여유가 줄었을 때만 바로 만든다.
      glideEnd = Date.now() + 470;
      clearTimeout(wrapTimer);
      if (Math.abs(goal.yaw / BEND - wrapped) >= 2) { wrapWindow(); } else { wrapTimer = setTimeout(() => { if (!busy && !current) { wrapWindow(); } }, 480); }
    }
    paint();
  }

  // 목록을 바꿔 보여준다. from: 몇 칸 옆에서 날아올지. 없으면 지금 자리를 유지한다.
  function show(s, from) {
    clearWall();
    src = s;
    cur = null;
    const at = s.at || { b: 0, i: 0 };
    if (from !== undefined) { view = Math.max(0, at.b - 1); }
    goal.yaw = Math.max(at.b, 1.5) * BEND;
    wrapWindow();
    const l = (mounted.get(at.b) || mounted.get(0) || {}).list;
    if (!l) { paint(); return; }
    cur = l[at.i] || l[0];
    look(cur);
    wrapWindow();
    paint();
    if (from === undefined) { place(450, GLIDE); return; }
    const yaw = goal.yaw;
    goal.yaw += from * BEND;
    if (dark) { goal.d = 2700; }
    place(0);
    goal.yaw = yaw;
    goal.d = FAR;
  }
  function flyTo(s, from) {
    busy = true;
    show(s, from);
    return fly(700, LAND).then(() => { busy = false; });
  }
  function toStart() {
    busy = true;
    let from = goal.yaw / BEND;
    if (from > 6) { // 멀리 있었으면 마지막 몇 칸만 지나간다
      from = 6;
      clearWall();
      goal.yaw = from * BEND;
      place(0);
    }
    view = 0;
    goal.yaw = 0;
    wrapWindow(from);
    cur = mounted.get(0).list[0];
    look(cur);
    paint();
    fly(500 + from * 90, LAND).then(() => { wrapWindow(); busy = false; refresh(true); });
  }
  function goBack() {
    const s = trail.pop();
    flyTo(s, 2).then(() => refresh(true));
  }

  // 첫 목록을 새로 받는다. 앞쪽을 보고 있을 때만 바꿔서 보던 자리를 잃지 않게 한다.
  let refreshing = false;
  function refresh(moved) {
    const front = () => src && src === home && !busy && !current && mode === 'wall' && cur && cur.b <= home.sections[0].block;
    const old = Date.now() - homeAt > 180000;
    if (refreshing || !favsChanged && !old || !front()) { return; }
    refreshing = true;
    const changed = favsChanged;
    loadHome().then((h) => {
      refreshing = false;
      if (!h.sections.length) { return; }
      if (!front()) { favsChanged = favsChanged || changed; return; }
      homeAt = Date.now();
      if (!moved && signature(h) === signature(home)) { return; }
      const id = cur.item.id;
      grow(h, 3);
      h.blocks.forEach((b, n) => b.spots.forEach((s, i) => { if (!h.at && s.item.id === id) { h.at = { b: n, i: i }; } }));
      home = h;
      show(h);
    }).catch(() => { refreshing = false; favsChanged = favsChanged || changed; });
  }
  setInterval(() => refresh(false), 60000);

  // 처음 목록을 불러온다. 실패하면 이유와 다시 시도하는 방법을 보여준다.
  function openHome() {
    say('');
    return loadHome().then((h) => {
      if (!h.sections.length) { throw new Error('방송 없음'); }
      home = h;
      homeAt = Date.now();
      show(h, -1.2);
    }).catch((e) => { say('불러오지 못했습니다 (' + e.message + ')\n확인 버튼을 누르면 다시 시도합니다'); });
  }

  // ---------- 채널의 지난 방송 ----------
  let toastTimer = null;
  function toast(text, stay) {
    clearTimeout(toastTimer);
    $('where').textContent = text;
    if (!stay) { toastTimer = setTimeout(() => { $('where').textContent = src ? src.title : ''; }, 3000); }
  }
  function openChannel(ch) {
    const my = ++request;
    toast(ch.name + ' · 지난 방송을 불러오는 중', true);
    firstPage(videos(ch.id, 0)).then((r) => {
      if (my !== request || busy || current || mode !== 'wall') { return; }
      if (!r.list.length) { toast(ch.name + ' · 지난 방송이 없습니다'); return; }
      trail.push(src);
      flyTo(source(ch.name, [section('지난 방송', r.list, r.next)]), -2);
    }).catch((e) => { if (my === request) { toast('불러오지 못했습니다 (' + e.message + ')'); } });
  }

  // ---------- 메뉴와 검색 ----------
  function setMode(m) {
    mode = m;
    $('browse').className = m === 'wall' ? '' : m;
  }
  function openSearch() {
    setMode('search');
    $('q').value = '';
    $('none').textContent = '';
    $('q').focus();
  }
  function closeSearch() {
    request++;
    $('q').blur();
    setMode('wall');
  }
  function submitSearch() {
    const word = $('q').value.trim();
    $('q').blur();
    if (!word) { return; }
    const my = ++request;
    const q = '?keyword=' + encodeURIComponent(word) + '&offset=0&size=' + PAGE;
    $('none').textContent = '찾는 중...';
    Promise.all([api('/service/v1/search/lives' + q), api('/service/v1/search/channels' + q)]).then((r) => {
      if (my !== request) { return; }
      const s = source('"' + word + '" 검색 결과', [
        section('방송', r[0].data.map((d) => liveItem(d.live, d.channel))), channels('채널', r[1].data.map((d) => channelItem(d.channel)))
      ]);
      if (!s.sections.length) { $('none').textContent = '"' + word + '" 검색 결과가 없습니다'; return; }
      setMode('wall');
      trail = home ? [home] : [];
      flyTo(s, -2);
    }).catch((e) => { if (my === request) { $('none').textContent = '불러오지 못했습니다 (' + e.message + ')'; } });
  }

  // TizenBrew가 연 화면에서는 종료 기능을 못 쓸 수 있다. 그때는 TizenBrew 첫 화면으로 돌아간다.
  function leaveApp() {
    try { tizen.application.getCurrentApplication().exit(); } catch (e) { history.back(); return; }
    setTimeout(() => history.back(), 1000); // 종료되지 않고 남아 있을 때
  }

  // ---------- 들어가기, 나오기 ----------
  // 화면이 다가오는 동안 방송을 미리 연다.
  function enter() {
    const it = cur.item;
    request++;
    busy = true;
    clearTimeout(lightTimer);
    $('browse').className = 'quiet fly';
    dive(cur);
    openPlayer(it);
    fly(800, DIVE).then(() => {
      $('player').style.opacity = 1;
      return wait(220);
    }).then(() => {
      $('browse').style.visibility = 'hidden';
      busy = false;
      showBar();
    });
  }
  function leave() {
    busy = true;
    $('browse').style.visibility = '';
    drawIn(cur); // 이어보기 위치를 새로 그린다
    paintSpot();
    look(cur);
    setTimeout(() => { $('browse').className = 'quiet'; }, 220);
    return fly(700, DIVE).then(() => {
      setMode('wall');
      busy = false;
      paint();
      pump();
      loadNext();
    });
  }

  function browseKey(k) {
    if (mode === 'search') {
      if (k === 'ok') { $('q').focus(); }
      if (k === 'back') { closeSearch(); }
      return;
    }
    if (mode === 'menu') {
      if (k === 'ok') { openSearch(); }
      if (k === 'down' || k === 'back') { setMode('wall'); }
      return;
    }
    if (k === 'back') {
      request++;
      if (trail.length) { goBack(); } else if (cur && (cur.b || cur.i)) { toStart(); } else { leaveApp(); }
      return;
    }
    if (!cur) {
      if (k === 'ok' && $('msg').textContent) {
        busy = true;
        openHome().then(() => (cur ? fly(700, LAND) : null)).then(() => { busy = false; });
      }
      return;
    }
    if (k === 'ok') {
      if (cur.item.vod || cur.item.live) { enter(); } else { openChannel(cur.item); }
      return;
    }
    if (k !== 'left' && k !== 'right' && k !== 'up' && k !== 'down') { return; }
    const p = pick(cur, k);
    if (p) { select(p); } else if (k === 'up') { setMode('menu'); }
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
    { icon: 'history', label: () => '지난 방송', run: () => { const ch = current; closePlayer().then(() => openChannel(ch)); } }
  ];

  function openPlayer(it) {
    current = it;
    chatMode = 'off';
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
    setImage($('player'), wide.item === it && wide.url || it.wide || it.thumb); // 재생이 시작될 때까지 보여줄 그림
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

  function closePlayer() {
    savePosition();
    destroy();
    cancelSeek();
    closeScenes();
    hideBar();
    closeChat();
    current = null;
    $('player').style.display = 'none';
    $('player').style.opacity = 0;
    notice('');
    return leave().then(() => refresh(true));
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
    favsChanged = true;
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

  video.addEventListener('playing', () => { setImage($('player'), ''); retries = 0; notice(''); warmStrip(); if (barOpen) { paintBar(); } });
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
      if (e.keyCode === 10009 || e.keyCode === 27 || e.keyCode === 65385) { e.preventDefault(); closeSearch(); }
      return;
    }
    const k = KEYS[e.keyCode];
    if (!k) { return; }
    e.preventDefault();
    if (busy) { return; }
    if (current) { playerKey(k, e.repeat); } else { browseKey(k); }
  });

  $('chat').appendChild(el('')).id = 'lines';
  layoutChat();
  hideBar();
  // 글꼴은 나중에 불러온다. 실패해도 TV 기본 글꼴로 보인다.
  const font = document.createElement('link');
  font.rel = 'stylesheet';
  font.href = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard-dynamic-subset.min.css';
  document.head.appendChild(font);

  // 첫 목록이 준비될 때까지 인트로(main.html)를 보여준다. 아무 버튼이나 누르면 기다리지 않고 넘어간다.
  const minimum = new Promise((r) => { skipIntro = r; wait(Math.max(0, 1700 - performance.now() + (window.zzkIntro || 0))).then(r); });
  // 서비스가 끝내 응답하지 않아도 오류와 재시도 방법을 보여준다.
  const listed = waitService(20).catch(() => {}).then(openHome);
  Promise.all([listed, minimum]).then(() => {
    skipIntro = null;
    dark = false;
    $('intro').className = 'gone';
    // 가운데에서 가까운 화면부터 켜진다.
    mounted.forEach((m, n) => {
      setTimeout(() => { m.o.el.classList.remove('dark'); }, 280 + Math.abs(n - goal.yaw / BEND) * 260);
    });
    setTimeout(() => { $('spot').className = ''; }, 1000);
    return fly(1500, LAND);
  }).then(() => {
    $('intro').style.display = 'none';
    setMode('wall');
    busy = false;
  });
}());
