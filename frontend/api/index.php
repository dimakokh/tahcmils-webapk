<?php
// PHP-прокси /api/* -> https://slimchat.me/* (для хостинга без Node)
$path = preg_replace('#^/api#', '', $_SERVER['REQUEST_URI']);
$ch = curl_init('https://slimchat.me' . $path);
$h = [];
foreach (getallheaders() as $k => $v) {
  $l = strtolower($k);
  if (in_array($l, ['authorization','content-type','x-slim-client','range','accept'])) $h[] = "$k: $v";
}
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => $_SERVER['REQUEST_METHOD'],
  CURLOPT_HTTPHEADER => $h,
  CURLOPT_RETURNTRANSFER => false,
  CURLOPT_HEADERFUNCTION => function ($c, $line) {
    if (preg_match('#^HTTP/\S+ (\d+)#', $line, $m)) http_response_code((int)$m[1]);
    elseif (preg_match('/^(content-type|content-range|accept-ranges|content-length|retry-after):/i', $line)) header(trim($line));
    return strlen($line);
  },
  CURLOPT_WRITEFUNCTION => function ($c, $d) { echo $d; return strlen($d); },
]);
if (!in_array($_SERVER['REQUEST_METHOD'], ['GET','HEAD'])) curl_setopt($ch, CURLOPT_POSTFIELDS, file_get_contents('php://input'));
curl_exec($ch);
