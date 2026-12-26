// 빌드 없이 Chromium 76에서 바로 실행되도록 ?. 와 ?? 같은 최신 문법은 쓰지 않는다.
(function () {
  'use strict';
  var API = 'https://api.chzzk.naver.com';
  var SERVICE = 'http://127.0.0.1:8787';
  var SERVICE_ID = 'MyChzzkTv0.service';
  var LIST = '/service/v1/lives?size=10&sortType=POPULAR';
  var $ = function (id) { return document.getElementById(id); };
  var video = $('video');
  var source = null, hls = null, timer = null, avOpen = false, running = false;

  function log(text, cls) {
    var d = document.createElement('div');
    d.className = cls || 'info';
    d.textContent = text;
    $('log').appendChild(d);
  }
  function stat(text) { $('stat').textContent = text; }

  function getJson(url) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open('GET', url);
      x.timeout = 10000;
      x.onload = function () {
        if (x.status !== 200) { reject(new Error('HTTP ' + x.status)); return; }
        try { resolve(JSON.parse(x.responseText)); } catch (e) { reject(e); }
      };
      // CORS로 막힌 403도 브라우저에서는 상태 코드 없이 여기로 온다.
      x.onerror = function () { reject(new Error('차단 또는 네트워크 오류')); };
      x.ontimeout = function () { reject(new Error('시간 초과')); };
      x.send();
    });
  }

  function load(base) {
    return getJson(base + LIST).then(function (r) {
      var live = r.content.data.filter(function (l) { return !l.adult; })[0];
      if (!live) { throw new Error('재생할 방송 없음'); }
      return getJson(base + '/service/v2/channels/' + live.channel.channelId + '/live-detail');
    }).then(function (r) {
      if (!r.content.livePlaybackJson) { throw new Error('재생 정보 없음'); }
      var media = JSON.parse(r.content.livePlaybackJson).media;
      var m = media.filter(function (v) { return v.mediaId === 'HLS'; })[0];
      if (!m) { throw new Error('HLS 없음'); }
      return { url: m.path, name: r.content.channel.channelName };
    });
  }

  function attempt(label, base) {
    return load(base).then(function (s) {
      log(label + ': 성공 (' + s.name + ')', 'ok');
      if (!source) { source = s; }
    }, function (e) { log(label + ': 실패 - ' + e.message, 'bad'); });
  }

  function launchService() {
    return new Promise(function (resolve, reject) {
      // 단독 앱(file://)일 때만 직접 켠다. TizenBrew에서는 TizenBrew가 서비스를 실행한다.
      if (!window.tizen || location.protocol !== 'file:') { resolve(); return; }
      tizen.application.launchAppControl(
        new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/service'),
        SERVICE_ID, resolve, function (e) { reject(new Error(e.name + ' ' + e.message)); });
    });
  }

  // 서비스가 뜨는 데 몇 초 걸릴 수 있어 1초 간격으로 확인한다.
  function waitService(left) {
    return getJson(SERVICE + '/ping').catch(function (e) {
      if (left <= 0) { throw new Error('서비스 응답 없음: ' + e.message); }
      return new Promise(function (r) { setTimeout(r, 1000); }).then(function () { return waitService(left - 1); });
    });
  }

  function attemptService() {
    return launchService().then(function () { return waitService(15); }).then(function (p) {
      log('내장 서비스 실행됨 (Node ' + p.node + ')', 'ok');
      return attempt('C안 내장 서비스', SERVICE);
    }).catch(function (e) { log('C안 내장 서비스: 실패 - ' + e.message, 'bad'); });
  }

  function run() {
    if (running) { return; }
    running = true;
    stop();
    source = null;
    $('log').textContent = '';
    stat('검사 중...');
    log('origin=' + location.origin + ' / ' + navigator.userAgent);
    try {
      log('모델 ' + webapis.productinfo.getRealModel() + ' / 펌웨어 ' + webapis.productinfo.getFirmware());
    } catch (e) { log('모델 정보 없음'); }
    attempt('A안 직접 호출', API).then(attemptService).then(function () {
      running = false;
      stat(source ? '◀ 또는 ▶ 를 눌러 재생 검사' : '방송 정보를 받지 못해 재생 검사를 할 수 없음');
    });
  }

  function stop() {
    clearInterval(timer);
    if (hls) { hls.destroy(); hls = null; }
    if (avOpen) {
      try { webapis.avplay.stop(); } catch (e) { /* 이미 정지됨 */ }
      try { webapis.avplay.close(); } catch (e) { /* 이미 닫힘 */ }
      avOpen = false;
    }
    video.style.display = 'block';
    $('av').style.display = 'none';
    document.body.className = '';
  }

  function playHls() {
    if (!source || running) { return; }
    stop();
    if (!Hls.isSupported()) { stat('hls.js: 이 엔진에서 지원 안 됨'); return; }
    stat('hls.js: 여는 중');
    hls = new Hls();
    var fatal = '';
    hls.on(Hls.Events.MANIFEST_PARSED, function () {
      hls.currentLevel = hls.levels.length - 1; // 최고 화질 고정
      var p = video.play();
      if (p) { p.catch(function (e) { stat('hls.js 재생 거부: ' + e.message); }); }
    });
    hls.on(Hls.Events.ERROR, function (ev, d) {
      if (d.fatal) { fatal = d.details; stat('hls.js 오류: ' + fatal); }
    });
    hls.loadSource(source.url);
    hls.attachMedia(video);
    timer = setInterval(function () {
      if (fatal) { return; }
      var q = video.getVideoPlaybackQuality();
      stat('hls.js ' + video.videoWidth + 'x' + video.videoHeight + ' / ' +
        video.currentTime.toFixed(0) + '초 / 프레임 ' + q.totalVideoFrames + ' / 드롭 ' + q.droppedVideoFrames);
    }, 1000);
  }

  function playAv() {
    if (!source || running) { return; }
    stop();
    if (typeof webapis === 'undefined' || !webapis.avplay) { stat('AVPlay: TV에서만 사용 가능'); return; }
    video.style.display = 'none';
    $('av').style.display = 'block';
    document.body.className = 'av';
    try {
      var av = webapis.avplay;
      av.open(source.url);
      avOpen = true;
      av.setDisplayRect(0, 0, 1920, 1080);
      av.setListener({
        oncurrentplaytime: function (ms) { stat('AVPlay 재생 중 / ' + Math.floor(ms / 1000) + '초'); },
        onerror: function (e) { stat('AVPlay 오류: ' + e); }
      });
      stat('AVPlay: 여는 중');
      av.prepareAsync(function () { av.play(); }, function (e) { stat('AVPlay 준비 실패: ' + (e.message || e)); });
    } catch (e) { stat('AVPlay 예외: ' + e.message); }
  }

  document.addEventListener('keydown', function (e) {
    switch (e.keyCode) {
      case 37: playHls(); break;
      case 39: playAv(); break;
      case 13: run(); break;
      case 38: $('panel').style.display = 'none'; break;
      case 40: $('panel').style.display = 'block'; break;
      case 10009: // 리모컨 뒤로가기
        stop();
        if (window.tizen) { tizen.application.getCurrentApplication().exit(); }
        break;
    }
  });
  run();
}());
