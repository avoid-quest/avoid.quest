# Safari itself instead of the app
sudo safaridriver --enable; safaridriver -p 4723 & sleep 3
node web/safari.mjs "$UDID"; xcrun simctl io "$UDID" screenshot "$OUT/safari.png"
