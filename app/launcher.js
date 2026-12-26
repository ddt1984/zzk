// 실행기: 최신 커밋 번호를 확인해 그 커밋의 앱을 연다.
// jsDelivr는 브랜치 주소를 최대 12시간 기억하지만 커밋 주소는 항상 정확하다.
// TV에 고정되는 파일이므로 가능하면 바꾸지 않는다. 앱은 main.html부터 고친다.
(function () {
  'use strict';
  var REPO = 'ddt1984/zzk';
  var SERVICE = 'http://127.0.0.1:8790';
  var KEY = 'zzk.commit'; // 마지막으로 잘 열린 커밋

  var ctx = document.getElementById('c').getContext('2d');
  var image = ctx.createImageData(320, 180);
  var dots = new Uint32Array(image.data.buffer);
  function noise() {
    for (var i = 0; i < dots.length; i++) {
      var v = 20 + (Math.random() * 130 | 0);
      dots[i] = 0xff000000 | v << 16 | v << 8 | v;
    }
    ctx.putImageData(image, 0, 0);
  }
  noise();
  var timer = setInterval(noise, 50);

  function get(url, accept) {
    return new Promise(function (resolve, reject) {
      var x = new XMLHttpRequest();
      x.open('GET', url);
      if (accept) { x.setRequestHeader('Accept', accept); }
      x.timeout = 8000;
      x.onload = function () { if (x.status === 200) { resolve(x.responseText); } else { reject(new Error('HTTP ' + x.status)); } };
      x.onerror = function () { reject(new Error('연결 실패')); };
      x.ontimeout = function () { reject(new Error('시간 초과')); };
      x.send();
    });
  }
  function isCommit(s) { return /^[0-9a-f]{40}$/.test(s || ''); }

  // TizenBrew가 서비스를 켜는 데 몇 초 걸릴 수 있다.
  function waitService(left) {
    return get(SERVICE + '/launcher').catch(function (e) {
      if (left <= 0) { throw new Error('서비스 응답 없음'); }
      return new Promise(function (r) { setTimeout(r, 700); }).then(function () { return waitService(left - 1); });
    });
  }
  // 화면과 서비스를 같은 커밋으로 맞춘 뒤 연다.
  function open(commit) {
    return Promise.all([
      get('https://cdn.jsdelivr.net/gh/' + REPO + '@' + commit + '/app/main.html'),
      waitService(25).then(function () { return get(SERVICE + '/launcher/' + commit); })
    ]).then(function () {
      localStorage.setItem(KEY, commit);
      location.replace('/module/' + encodeURIComponent('gh/' + REPO + '@' + commit) + '/app/main.html');
    });
  }
  function start() {
    document.getElementById('m').textContent = '';
    var last = localStorage.getItem(KEY);
    get('https://api.github.com/repos/' + REPO + '/commits/main', 'application/vnd.github.sha').then(function (t) {
      var commit = t.trim();
      if (!isCommit(commit)) { throw new Error('잘못된 커밋 번호'); }
      return open(commit);
    }).catch(function (e) {
      // GitHub나 새 버전에 문제가 있으면 마지막으로 잘 열린 버전을 쓴다.
      if (isCommit(last)) { return open(last); }
      throw e;
    }).catch(function (e) {
      clearInterval(timer);
      ctx.clearRect(0, 0, 320, 180);
      document.getElementById('m').textContent = 'ZZK를 열지 못했습니다 (' + e.message + ')\n확인 버튼을 누르면 다시 시도합니다';
    });
  }
  document.addEventListener('keydown', function (e) {
    if (e.keyCode === 13 && document.getElementById('m').textContent) { location.reload(); }
    if (e.keyCode === 10009 && window.tizen) { tizen.application.getCurrentApplication().exit(); }
  });
  start();
}());
