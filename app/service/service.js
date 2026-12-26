// TV에 내장된 Node.js에서 도는 실행기. 요청받은 커밋의 api.js를 받아 실행한다.
// 이 저장소의 파일만 받으며 127.0.0.1에만 열린다. 가능하면 바꾸지 않는다.
// 구형 Node를 고려해 ES5 문법과 기본 모듈만 사용한다.
'use strict';
var http = require('http');
var https = require('https');

var PORT = 8790; // launcher.js, main.js의 SERVICE와 같아야 한다.
var SOURCE = '/gh/ddt1984/zzk@';
var loaded = '';
var api = null;

function reply(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  res.end(text);
}

function load(commit, done) {
  if (commit === loaded) { done(null); return; }
  var finished = false;
  function finish(e) { if (!finished) { finished = true; done(e); } }
  var q = https.get({ hostname: 'cdn.jsdelivr.net', path: SOURCE + commit + '/app/service/api.js' }, function (r) {
    var chunks = [];
    r.on('data', function (c) { chunks.push(c); });
    r.on('aborted', function () { finish(new Error('aborted')); });
    r.on('end', function () {
      if (r.statusCode !== 200) { finish(new Error('HTTP ' + r.statusCode)); return; }
      try {
        var m = { exports: {} };
        new Function('require', 'module', 'exports', Buffer.concat(chunks).toString('utf8'))(require, m, m.exports);
        if (typeof m.exports.handle !== 'function') { throw new Error('no handler'); }
        api = m.exports;
        loaded = commit;
        finish(null);
      } catch (e) { finish(e); }
    });
  });
  q.setTimeout(7000, function () { q.abort(); });
  q.on('error', finish);
}

var server = http.createServer(function (req, res) {
  if (req.method === 'GET' && req.url === '/launcher') { reply(res, 200, loaded || 'ready'); return; }
  var m = /^\/launcher\/([0-9a-f]{40})$/.exec(req.url);
  if (req.method === 'GET' && m) {
    // 다른 웹페이지가 임의의 커밋을 실행시키지 못하게 TizenBrew 화면의 요청만 받는다.
    if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.origin || '')) { reply(res, 403, 'forbidden'); return; }
    load(m[1], function (e) { reply(res, e ? 502 : 200, e ? String(e.message) : 'ok'); });
    return;
  }
  if (!api) { reply(res, 503, 'not loaded'); return; }
  api.handle(req, res);
});
server.on('error', function (e) { console.log('service error: ' + e.message); });
server.listen(PORT, '127.0.0.1');
