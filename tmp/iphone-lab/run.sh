#!/bin/bash
# Starts a simulator of its own, the app and the finger, then runs stages/<name>.sh, one after the other:  run.sh <name>…
cd "$(dirname "$0")"; STAGES="${*:-first}"; export OUT="$PWD/out"; mkdir -p "$OUT"
if [ -d /Applications/Xcode_27.2.app ]; then XCODE=27.2 IOS=27.2; else XCODE=26.6 IOS=26.5; fi
export DEVELOPER_DIR=/Applications/Xcode_$XCODE.app/Contents/Developer
RUNTIME=${RUNTIME:-iOS$IOS}; DEVICE=${DEVICE:-iPhone 17}
{ sw_vers; xcodebuild -version; xcrun simctl list runtimes; system_profiler SPAudioDataType; } > "$OUT/machine.txt" 2>&1; cat "$OUT/machine.txt"
set -e
which xcodegen || brew install xcodegen > "$OUT/brew.txt" 2>&1
UDID=$(xcrun simctl create lab "$DEVICE" "$RUNTIME"); echo "simulator $UDID"
xcrun simctl boot "$UDID"
xcodegen generate -q
# Some apps with a web view may go on playing in the background; most may not.
[ "$STAGES" = context-with-background-audio ] && /usr/libexec/PlistBuddy -c "Add :UIBackgroundModes array" -c "Add :UIBackgroundModes:0 string audio" app/Info.plist
xcodebuild build-for-testing -project Lab.xcodeproj -scheme Lab -destination "id=$UDID" -derivedDataPath build > "$OUT/build.txt" 2>&1 || { grep -E "error|warning: The" "$OUT/build.txt" | head -30; tail -20 "$OUT/build.txt"; exit 1; }
echo "built after ${SECONDS}s"
xcrun simctl bootstatus "$UDID" -b | tail -1
node web/server.mjs > "$OUT/web.txt" 2>&1 &
export TEST_RUNNER_LAB_UA="Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/$IOS Mobile/15E148 Safari/604.1"
cp web/watch.js web/start.js; TEST_RUNNER_LAB_START_SCRIPT="$PWD/web/start.js" xcodebuild test-without-building -project Lab.xcodeproj -scheme Lab -destination "id=$UDID" -derivedDataPath build > "$OUT/taps.txt" 2>&1 &
set +e
. ./lab.sh
for i in $(seq 120); do T=2 info > /dev/null 2>&1 && T=2 finger /state > /dev/null 2>&1 && break; sleep 1; done
echo "the lab is up after ${SECONDS}s: $(info)"
export UDID
for STAGE in $STAGES; do echo "=== $STAGE at ${SECONDS}s"; . "./stages/$STAGE.sh" 2>&1 | tee "$OUT/$STAGE.txt"; done
log > "$OUT/log.json"; T=5 finger /quit; sleep 1
xcrun simctl shutdown "$UDID"; tail -5 "$OUT/taps.txt"; echo "done after ${SECONDS}s"
