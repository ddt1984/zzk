// 치지직 조회 API 중 아래에 허용된 것만 전달한다. service.js가 받아서 실행한다.
// 구형 Node를 고려해 ES5 문법과 기본 모듈만 사용한다.
'use strict';
var https = require('https');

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
  var up = https.get({ hostname: isChat ? CHAT_HOST : HOST, path: req.url, headers: { 'User-Agent': UA } }, function (r) {
    var chunks = [];
    r.on('data', function (c) { chunks.push(c); });
    r.on('end', function () { send(r.statusCode, Buffer.concat(chunks)); });
    r.on('aborted', function () { send(502, '{"error":"aborted"}'); });
  });
  up.setTimeout(8000, function () { up.abort(); });
  up.on('error', function (e) { send(502, JSON.stringify({ error: String(e.message) })); });
}

module.exports.handle = handle;
