#!/bin/bash
# Couch at both commits, built, and the lab's media, into couches.tar.gz.
set -e; cd "$(dirname "$0")/.."; export ELECTRON_SKIP_BINARY_DOWNLOAD=1; mkdir -p couches src
( sudo apt-get install -y -qq ffmpeg > /dev/null 2>&1; ./couch/media.sh media > /dev/null; echo "media after ${SECONDS}s" ) & 
one() { # one <name> <commit>
  git clone -q https://github.com/avoid-quest/couch.git src/$1; cd src/$1; git checkout -q $2; for p in ../../couch/patches/$1/*.diff; do if [ -f "$p" ]; then git apply --index "$p"; fi; done
  bun install --frozen-lockfile > ../$1-install.txt 2>&1 || { tail -20 ../$1-install.txt; exit 1; }; bun run build > ../$1-build.txt 2>&1 || { tail -30 ../$1-build.txt; exit 1; }
  cd ../..; mkdir -p couches/$1; cp -r src/$1/build src/$1/dist src/$1/package.json couches/$1/; node couch/ready.mjs couches/$1; echo "$1 $2 after ${SECONDS}s"; }
( one new 67c0b78853fd838ce63b6ac3e84e78dcdaf150c2 ) & A=$!; ( one main f56db06465f4c52121dedd946472364657b6f908 ) & B=$!; ( one next 67c0b78853fd838ce63b6ac3e84e78dcdaf150c2 ) & C=$!; wait $A; wait $B; wait $C; wait
ls media couches/*; tar czf couches.tar.gz couches media; ls -la couches.tar.gz
