// TV에 내장된 Node.js에서 실행되는 서비스. 외부 패키지 없음.
// 아래 ALLOWED에 있는 치지직 조회 API만 전달하며, 127.0.0.1에만 열어 TV 밖에서는 접근할 수 없다.
// 구형 Node를 고려해 ES5 문법과 기본 모듈만 사용한다.
'use strict';
var http = require('http');
var https = require('https');

var PORT = 8788; // main.js의 SERVICE와 같아야 한다.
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
var server = null;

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
  var up = https.get({ hostname: isChat ? CHAT_HOST : HOST, path: req.url, headers: { 'User-Agent': UA } }, function (r) {
    var chunks = [];
    r.on('data', function (c) { chunks.push(c); });
    r.on('end', function () { send(r.statusCode, Buffer.concat(chunks)); });
    r.on('aborted', function () { send(502, '{"error":"aborted"}'); });
  });
  up.setTimeout(8000, function () { up.abort(); });
  up.on('error', function (e) { send(502, JSON.stringify({ error: String(e.message) })); });
}

module.exports.onStart = function () {
  if (server) { return; }
  server = http.createServer(handle);
  server.on('error', function (e) { console.log('service error: ' + e.message); server = null; });
  server.listen(PORT, '127.0.0.1');
};
module.exports.onRequest = function () {};
module.exports.onExit = function () {
  if (server) { server.close(); server = null; }
};

// TizenBrew는 onStart를 호출하지 않고 파일만 실행하므로 여기서 시작한다. 중복 호출은 위에서 걸러진다.
module.exports.onStart();
