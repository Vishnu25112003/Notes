import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { _android } from 'playwright';

// Needs a running emulator or a phone with USB debugging, `adb start-server`, and a built app:
//   npm run build --prefix client && (cd client && npx cap sync android && cd android && ./gradlew assembleDebug)
const APP = 'com.notespace.app';
const apk = fileURLToPath(new URL('../client/android/app/build/outputs/apk/debug/app-debug.apk', import.meta.url));
let device, page;
before(async () => {
  [device] = await _android.devices();
  assert.ok(device, 'No Android device is connected');
  await device.installApk(apk);
  await device.shell(`am force-stop ${APP}`);
  await device.shell(`am start -W -n ${APP}/.MainActivity`);
  page = await (await device.webView({ pkg: APP }, { timeout: 60000 })).page();
});
after(() => device?.close());

test('opens on the sign-in screen from the bundled files', async () => {
  await page.getByText('Enter your username to continue').waitFor({ timeout: 30000 });
  assert.equal(new URL(page.url()).origin, 'https://localhost');
  // The page can be ready while the screen is still blank, so check a real pixel of the dark background
  let red = 255;
  for (let i = 0; i < 40 && red > 40; i++) {
    const raw = await device.shell('screencap'); // 16-byte header, then RGBA
    const [w, h] = [raw.readUInt32LE(0), raw.readUInt32LE(4)];
    red = raw[16 + (Math.floor(h * 0.2) * w + Math.floor(w / 2)) * 4];
    if (red > 40) await new Promise(r => setTimeout(r, 500));
  }
  assert.ok(red <= 40, 'The screen stayed blank');
  await device.screenshot({ path: fileURLToPath(new URL('./output/android-app.png', import.meta.url)) });
});
test('encryption and storage are available', async () => {
  assert.ok(await page.evaluate(() => isSecureContext && !!crypto.subtle && !!indexedDB));
});
