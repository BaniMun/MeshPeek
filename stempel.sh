#!/bin/sh
# stempel.sh FOLDER WERSJA: dopisuje wersję do adresów plików, żeby przeglądarka nie mieszała starych z nowymi.
set -e
cd "$1"
sed -i -E "s#(href=\"style\.css|src=\"app\.js)\"#\1?v=$2\"#; s#<meta charset=\"utf-8\">#&\n<meta name=\"wersja\" content=\"$2\">#" index.html
sed -i -E "s#(from '\./(engine|viewer|samples)\.js)'#\1?v=$2'#; s#'worker\.js'#'worker.js?v=$2'#" app.js viewer.js samples.js worker.js
printf '%s' "$2" > wersja.txt
