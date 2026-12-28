#!/bin/sh
# Builds the Android test app, which talks to the test server on this PC (never the live one).
# `sh build-android.sh live` builds output/Notespace.apk instead: a test version to share, which uses the live website.
set -e
site=http://localhost:5000 name=notespace-test
if [ "$1" = live ]; then site=https://psnnotes.vercel.app name=Notespace; fi
cd "$(dirname "$0")/../client"
[ -d "$HOME/.local/share/jdk-21" ] && : "${JAVA_HOME:=$HOME/.local/share/jdk-21}"
[ -d "$HOME/Android/Sdk" ] && : "${ANDROID_HOME:=$HOME/Android/Sdk}" && export ANDROID_HOME
export JAVA_HOME="${JAVA_HOME:-$LOCALAPPDATA/Programs/jdk-21}"
VITE_SITE=$site npx vite build --mode app --outDir dist-app-test
npx cap sync android
rm -rf android/app/src/main/assets/public && cp -r dist-app-test android/app/src/main/assets/public
rm -rf dist-app-test
cd android && sh ./gradlew assembleDebug --console=plain -q
mkdir -p ../../tests/output && cp app/build/outputs/apk/debug/app-debug.apk "../../tests/output/$name.apk"
echo "Built: $(cd ../../tests/output && pwd)/$name.apk"
