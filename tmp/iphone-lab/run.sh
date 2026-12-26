#!/bin/bash
# run.sh <new|main> <scenes>: a simulator of its own, the finger, something that listens, and Couch.
cd "$(dirname "$0")"; export OUT="$PWD/out"; mkdir -p "$OUT"; VERSION=$1 SCENES=$2
if [ -d /Applications/Xcode_27.2.app ]; then XCODE=27.2 IOS=27.2; else XCODE=26.6 IOS=26.5; fi
export IOS DEVELOPER_DIR=/Applications/Xcode_$XCODE.app/Contents/Developer DEVICE=${DEVICE:-iPhone 17} HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 NONINTERACTIVE=1
{ sw_vers; xcodebuild -version; node -v; sysctl -n hw.ncpu hw.memsize; } | tee "$OUT/machine.txt"
( brew install xcodegen; touch "$OUT/xcodegen.done"; brew install --cask blackhole-2ch; brew install sox switchaudio-osx; sudo killall -9 coreaudiod; sleep 3; SwitchAudioSource -a; SwitchAudioSource -t output -s "BlackHole 2ch"; SwitchAudioSource -t system -s "BlackHole 2ch" ) > "$OUT/brew.txt" 2>&1 & BREW=$!
UDID=$(xcrun simctl create lab "$DEVICE" "com.apple.CoreSimulator.SimRuntime.iOS-${IOS/./-}") || { xcrun simctl list devicetypes | grep iPhone; exit 1; }; export UDID; echo "simulator $UDID $DEVICE iOS $IOS"
until [ -f "$OUT/xcodegen.done" ]; do sleep 1; done; xcodegen generate -q
# The lab's own app stands for somebody's music player.
/usr/libexec/PlistBuddy -c "Add :UIBackgroundModes array" -c "Add :UIBackgroundModes:0 string audio" app/Info.plist
xcodebuild build-for-testing -project Lab.xcodeproj -scheme Lab -destination "id=$UDID" -derivedDataPath build > "$OUT/build.txt" 2>&1 || { grep -E "error" "$OUT/build.txt" | head -30; tail -20 "$OUT/build.txt"; exit 1; }
echo "built after ${SECONDS}s"; wait $BREW; tail -6 "$OUT/brew.txt"; echo "ears after ${SECONDS}s"; xcrun simctl boot "$UDID"; xcrun simctl bootstatus "$UDID" -b | tail -1; echo "booted after ${SECONDS}s"
( while [ ! -f "$OUT/over" ]; do xcodebuild test-without-building -project Lab.xcodeproj -scheme Lab -destination "id=$UDID" -derivedDataPath build >> "$OUT/taps.txt" 2>&1; done ) &
for i in $(seq 150); do curl -s -m 2 -H 'X-Lab: 1' http://127.0.0.1:8766/state > /dev/null && break; sleep 1; done; echo "the finger is up after ${SECONDS}s"
# A new simulator is busy with itself for some minutes; what is measured then is that.
for i in $(seq 30); do L=$(sysctl -n vm.loadavg | awk '{print int($2)}'); [ "$L" -lt 7 ] && break; sleep 6; done; echo "calm after ${SECONDS}s: $(sysctl -n vm.loadavg)"
case "$DEVICE" in *SE*) export TOP=20;; *) export TOP=62;; esac
BUILDS="$PWD/couches" MEDIA="$PWD/media" node couch/drive.mjs "$VERSION" "$SCENES"; echo "done after ${SECONDS}s"
touch "$OUT/over"; curl -s -m 5 -H 'X-Lab: 1' http://127.0.0.1:8766/quit > /dev/null; sleep 1; grep -E "error:|failed" "$OUT/taps.txt" | sort | uniq -c | head -20; xcrun simctl shutdown "$UDID"; exit 0
