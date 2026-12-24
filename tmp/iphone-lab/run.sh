#!/bin/bash
# Starts a simulator of its own, the app and the finger, then runs stages/<name in the file `stage`>.sh
cd "$(dirname "$0")"; export OUT="$PWD/out"; mkdir -p "$OUT"
export DEVELOPER_DIR=/Applications/Xcode_27.2.app/Contents/Developer
RUNTIME=${RUNTIME:-iOS27.2}; DEVICE=${DEVICE:-iPhone 17}
{ sw_vers; xcodebuild -version; xcrun simctl list runtimes; system_profiler SPAudioDataType; } > "$OUT/machine.txt" 2>&1; cat "$OUT/machine.txt"
set -e
which xcodegen || brew install xcodegen > "$OUT/brew.txt" 2>&1
UDID=$(xcrun simctl create lab "$DEVICE" "$RUNTIME"); echo "simulator $UDID"
xcrun simctl boot "$UDID"
xcodegen generate -q
xcodebuild build-for-testing -project Lab.xcodeproj -scheme Lab -destination "id=$UDID" -derivedDataPath build > "$OUT/build.txt" 2>&1 || { grep -E "error|warning: The" "$OUT/build.txt" | head -30; tail -20 "$OUT/build.txt"; exit 1; }
echo "built after ${SECONDS}s"
xcrun simctl bootstatus "$UDID" -b | tail -1
node web/server.mjs > "$OUT/web.txt" 2>&1 &
TEST_RUNNER_LAB_START_SCRIPT="$PWD/web/watch.js" xcodebuild test-without-building -project Lab.xcodeproj -scheme Lab -destination "id=$UDID" -derivedDataPath build > "$OUT/taps.txt" 2>&1 &
set +e
. ./lab.sh
for i in $(seq 120); do T=2 info > /dev/null 2>&1 && T=2 finger /state > /dev/null 2>&1 && break; sleep 1; done
echo "the lab is up after ${SECONDS}s: $(info)"
export UDID; . "./stages/$(cat stage).sh" 2>&1 | tee "$OUT/result.txt"
log > "$OUT/log.json"; T=5 finger /quit; sleep 1
xcrun simctl shutdown "$UDID"; tail -5 "$OUT/taps.txt"; echo "done after ${SECONDS}s"
