#!/bin/sh
# Builds the Android test app, which talks to the test server on this PC (never the live one)
set -e
cd "$(dirname "$0")/../client"
export JAVA_HOME="${JAVA_HOME:-$LOCALAPPDATA/Programs/jdk-21}"
VITE_SITE=http://localhost:5000 npx vite build --mode app --outDir dist-app-test
npx cap sync android
rm -rf android/app/src/main/assets/public && cp -r dist-app-test android/app/src/main/assets/public
rm -rf dist-app-test
cd android && sh ./gradlew assembleDebug --console=plain -q
mkdir -p ../../tests/output && cp app/build/outputs/apk/debug/app-debug.apk ../../tests/output/notespace-test.apk
