// 치지직 조회 API 중 아래에 허용된 것만 전달한다. service.js가 받아서 실행한다.
// 구형 Node를 고려해 ES5 문법과 기본 모듈만 사용한다.
'use strict';
var https = require('https');

// 구형 Node는 요청마다 새로 연결하므로 연결을 재사용해 응답을 앞당긴다.
var agent = new https.Agent({ keepAlive: true, maxSockets: 6 });

var HOST = 'api.chzzk.naver.com';
var CHAT_HOST = 'comm-api.game.naver.com';
var CHAT_TOKEN = /^\/nng_main\/v1\/chats\/access-token\?channelId=[A-Za-z0-9_-]+&chatType=STREAMING$/;
var ALLOWED = [
  /^\/service\/v1\/lives(\?.*)?$/,
  /^\/service\/v1\/search\/(lives|channels)\?.*$/,
  /^\/service\/v1\/channels\/[0-9a-f]{32}(\/videos\?.*)?$/,
  /^\/service\/v3\/videos\/\d+$/,
  /^\/service\/v1\/videos\/\d+\/chats\?playerMessageTime=\d+$/,
  /^\/service\/v2\/channels\/[0-9a-f]{32}\/live-detail$/
];
var UA = 'Mozilla/5.0 (SMART-TV; LINUX; Tizen 5.5) AppleWebKit/537.36 (KHTML, like Gecko) 69.0.3497.106.1/5.5 TV Safari/537.36';

function handle(req, res) {
  var done = false;
  function send(status, body) {
    if (done) { return; }
    done = true;
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(body);
  }
  if (req.method === 'GET' && req.url === '/ping') {
    send(200, JSON.stringify({ node: process.version }));
    return;
  }
  var isChat = CHAT_TOKEN.test(req.url);
  if (req.method !== 'GET' || !isChat && !ALLOWED.some(function (r) { return r.test(req.url); })) {
    send(404, '{"error":"not allowed"}');
    return;
  }
  function request(reuse) {
    var up = https.get({ hostname: isChat ? CHAT_HOST : HOST, path: req.url, agent: reuse ? agent : false, headers: { 'User-Agent': UA } }, function (r) {
      var chunks = [];
      r.on('data', function (c) { chunks.push(c); });
      r.on('end', function () { send(r.statusCode, Buffer.concat(chunks)); });
      r.on('aborted', function () { send(502, '{"error":"aborted"}'); });
    });
    var late = false;
    up.setTimeout(8000, function () { late = true; up.abort(); });
    up.on('error', function (e) {
      // 재사용하려던 연결이 이미 끊겼으면 새 연결로 한 번만 다시 요청한다.
      if (reuse && !late && !done) { request(false); return; }
      send(502, JSON.stringify({ error: String(e.message) }));
    });
  }
  request(true);
}

module.exports.handle = handle;
