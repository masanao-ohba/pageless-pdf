#!/bin/sh
# Runs every scenario, each in a Chrome of its own, five at a time.
cd "$(dirname "$0")/.." || exit 1
tmp=$(mktemp -d); export tmp
node test/locales.mjs || touch "$tmp/failed"
printf '%s\n' chat-screen-content chat-small-content chat-screen-full chat-small-content-window \
  chat-small-content-frames chat-screen-content-cancel article-screen-content grid-screen-content \
  virtual-screen-content chinese-small-content |
  xargs -P 5 -I{} sh -c 'node test/run.mjs {} > "$tmp/{}.log" 2>&1 || touch "$tmp/failed"'
cat "$tmp"/*.log
[ -e "$tmp/failed" ] && { echo 'Some tests failed'; exit 1; }
echo 'All tests passed'
