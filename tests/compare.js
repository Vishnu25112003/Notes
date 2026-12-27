import { readdirSync, existsSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';

// The apps differ on purpose in the devices window (lock settings) and have no fingerprint step at sign-up
// Times, dates and QR codes differ on every run, so small differences are normal
const LIMIT = 0.02;
const CHANGES_EVERY_RUN = /03-register\.|11-add-device|04-register-authenticator|31-vault-setup-2|41-vault-qr/;

// Lists the pictures in `a` whose counterpart in `b` is missing or visibly different
export async function compare(a, b, wanted = () => true) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const bad = [];
  let worst = ['', 0], count = 0;
  for (const dir of readdirSync(a).filter(wanted)) for (const file of readdirSync(`${a}/${dir}`)) {
    if (CHANGES_EVERY_RUN.test(file)) continue;
    const [x, y] = [`${a}/${dir}/${file}`, `${b}/${dir}/${file}`];
    if (!existsSync(y)) { bad.push(`${dir}/${file}: no picture`); continue; }
    const share = await page.evaluate(async (pics) => {
      const [p, q] = await Promise.all(pics.map(async src => {
        const img = new Image(); img.src = src; await img.decode();
        const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
        c.drawImage(img, 0, 0);
        return c.getImageData(0, 0, img.width, img.height);
      }));
      if (p.width !== q.width || p.height !== q.height) return 1;
      let n = 0;
      for (let i = 0; i < p.data.length; i += 4) {
        if (Math.abs(p.data[i] - q.data[i]) + Math.abs(p.data[i + 1] - q.data[i + 1]) + Math.abs(p.data[i + 2] - q.data[i + 2]) > 90) n++;
      }
      return n / (p.data.length / 4);
    }, [x, y].map(f => `data:image/png;base64,${readFileSync(f, 'base64')}`));
    count++;
    if (share > worst[1]) worst = [`${dir}/${file}`, share];
    if (share > LIMIT) bad.push(`${dir}/${file}: ${(share * 100).toFixed(1)}% different`);
  }
  await browser.close();
  console.log(`Compared ${count} pictures. Biggest difference: ${worst[0]} ${(worst[1] * 100).toFixed(2)}%`);
  return bad;
}

// node compare.js <folder> <folder>
if (process.argv[1]?.endsWith('compare.js')) console.log((await compare(process.argv[2], process.argv[3])).join('\n') || 'No visible differences');
