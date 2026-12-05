// 食べるラボの写真を、投稿に使いやすい大きさにする（スマホの写真は大きいため）
// 使い方: node scripts/taberu-photo.js posts/フォルダ名
//   post.json の "photos"（cover・sub）に書いた写真を、長い辺 1600px までの JPEG に縮めて上書きする
//   スマホの写真の向き（EXIF の回転）も、見たとおりの向きに直す
//   すでに小さい写真はそのまま。HEIC（iPhone の高効率）は読めないので、JPEG で送ってもらう
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const MAX = 1600;
const QUALITY = 0.88;
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

(async () => {
  const postDir = process.argv[2];
  if (!postDir) { console.error('例: node scripts/taberu-photo.js posts/2026-12-06-taberu-01-xxxx'); process.exit(1); }
  const post = JSON.parse(fs.readFileSync(path.join(postDir, 'post.json'), 'utf8'));
  const names = Object.values(post.photos || {}).filter(Boolean);
  if (!names.length) { console.log('post.json に "photos" がありません'); return; }

  const browser = await chromium.launch();
  const page = await browser.newPage();
  let failed = 0;
  for (const name of names) {
    const file = path.join(postDir, name);
    const ext = path.extname(name).toLowerCase();
    if (!fs.existsSync(file)) { console.error('✖ 写真が見つかりません: ' + file); failed++; continue; }
    if (!MIME[ext]) { console.error(`✖ ${name}：この形式は使えません（JPEG で送ってください。iPhone は「設定 → カメラ → フォーマット → 互換性優先」）`); failed++; continue; }
    const dataUrl = `data:${MIME[ext]};base64,` + fs.readFileSync(file).toString('base64');
    const out = await page.evaluate(async ({ dataUrl, MAX, QUALITY }) => {
      const blob = await (await fetch(dataUrl)).blob();
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      const scale = Math.min(1, MAX / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * scale);
      const h = Math.round(bmp.height * scale);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(bmp, 0, 0, w, h);
      return { url: c.toDataURL('image/jpeg', QUALITY), w, h, ow: bmp.width, oh: bmp.height };
    }, { dataUrl, MAX, QUALITY });
    const jpg = Buffer.from(out.url.split(',')[1], 'base64');
    const target = ext === '.jpg' || ext === '.jpeg' ? file : file.replace(/\.[^.]+$/, '.jpg');
    if (target === file && out.w === out.ow && fs.statSync(file).size <= jpg.length) {
      console.log(`そのまま: ${name}（${out.ow}×${out.oh}）`);
      continue;
    }
    fs.writeFileSync(target, jpg);
    if (target !== file) {
      fs.unlinkSync(file);
      for (const k of Object.keys(post.photos)) if (post.photos[k] === name) post.photos[k] = path.basename(target);
      fs.writeFileSync(path.join(postDir, 'post.json'), JSON.stringify(post, null, 2) + '\n');
    }
    console.log(`縮めました: ${path.basename(target)}（${out.ow}×${out.oh} → ${out.w}×${out.h}、${Math.round(jpg.length / 1024)}KB）`);
  }
  await browser.close();
  if (failed) process.exit(1);
})();
