// 使い方: npm run render -- posts/2026-09-26-tsumazuki
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
const toDataUrl = (file) =>
  'data:' + (MIME[path.extname(file).toLowerCase()] || 'image/png') + ';base64,' + fs.readFileSync(file).toString('base64');

const { catKey, slotOf, TEMPLATE } = require('./queue-lib');

(async () => {
  const postDir = process.argv[2];
  if (!postDir) {
    console.error('投稿フォルダを指定してください。例: npm run render -- posts/2026-09-26-tsumazuki');
    process.exit(1);
  }
  const post = JSON.parse(fs.readFileSync(path.join(postDir, 'post.json'), 'utf8'));
  if (catKey(post.category) === 'photo') return renderPhotos(postDir, post);
  // ひな形：post.json の "template"、なければカテゴリーで決まったもの（健康ニュース → news）、それ以外は carousel
  const cat = catKey(post.category);
  const tplName = post.template || TEMPLATE[cat] || 'carousel';
  const tpl = fs.readFileSync(path.join(ROOT, 'templates', tplName + '.html'), 'utf8');

  // 表紙のキャラクター：運動・知識・啓発はカテゴリー専用の画像、
  // 専用の画像があるイレギュラー発信（健康ニュース → character-news.png）はその画像、
  // それ以外のイレギュラー発信（栄養枠・○○week など）はすべて character-special.png。なければ共通の character.png を使う
  const candidates = [
    // cover.characterFile は投稿フォルダからの場所、またはリポジトリからの場所（例：assets/character-special.png）
    post.cover && typeof post.cover.characterFile === 'string' ? path.join(postDir, post.cover.characterFile) : null,
    post.cover && typeof post.cover.characterFile === 'string' ? path.join(ROOT, post.cover.characterFile) : null,
    path.join(ROOT, 'assets', `character-${cat}.png`),
    slotOf(post.category) === 'evening' ? path.join(ROOT, 'assets', 'character-special.png') : null,
    path.join(ROOT, 'assets', 'character.png'),
  ].filter(Boolean);
  const charFile = candidates.find((f) => fs.existsSync(f));
  const charData = charFile ? JSON.stringify(toDataUrl(charFile)) : 'null';

  // 表紙のシール（news のひな形だけ）：cover.sticker のファイル名。書かなければ「注目！」、false で消す
  const stickerName = !post.cover || post.cover.sticker === false ? null
    : post.cover.sticker || (tplName === 'news' ? 'sticker-chumoku.png' : null);
  const stickerFile = stickerName && [path.join(postDir, stickerName), path.join(ROOT, 'assets', stickerName)].find((x) => fs.existsSync(x));
  if (stickerName && !stickerFile) console.warn('シールが見つかりません: ' + stickerName + '（シールなしで作ります）');
  const stickerData = stickerFile ? JSON.stringify(toDataUrl(stickerFile)) : 'null';

  // ポイントごとの画像（投稿フォルダ内、または assets/ 内のファイル名）
  const images = {};
  // 食べるラボなどの写真（post.json の "photos": { "cover": "photo1.jpg", "sub": "photo2.jpg" }）も同じように入れる
  const names = [...(post.points || []).map((p) => p.image), ...Object.values(post.photos || {})].filter(Boolean);
  for (const name of names) {
    const p = { image: name };
    const f = [path.join(postDir, p.image), path.join(ROOT, 'assets', p.image)].find((x) => fs.existsSync(x));
    if (f) images[p.image] = toDataUrl(f);
    else console.warn('画像が見つかりません: ' + p.image + '（画像なしで作ります）');
  }

  const html = tpl
    .replace('/*__POST__*/null', () => JSON.stringify(post))
    .replace('/*__CHAR__*/null', () => charData)
    .replace('/*__STICKER__*/null', () => stickerData)
    .replace('/*__IMAGES__*/{}', () => JSON.stringify(images));

  const outDir = path.join(postDir, 'images');
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) fs.unlinkSync(path.join(outDir, f));

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
  await page.setContent(html, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);

  const count = await page.evaluate(() => window.slideCount);
  for (let i = 0; i < count; i++) {
    await page.evaluate((n) => window.showSlide(n), i);
    const file = path.join(outDir, String(i + 1).padStart(2, '0') + '.png');
    await page.screenshot({ path: file });
    // Instagramの自動投稿用（APIはJPEGのみ対応）
    await page.screenshot({ path: file.replace(/\.png$/, '.jpg'), type: 'jpeg', quality: 92 });
    console.log('作成: ' + file);
  }
  await browser.close();

  const caption = post.caption + '\n\n' + (post.hashtags || []).map((t) => '#' + t).join(' ');
  fs.writeFileSync(path.join(postDir, 'caption.txt'), caption, 'utf8');
  console.log('作成: ' + path.join(postDir, 'caption.txt'));
})();

// 写真投稿（"category": "写真"）：ひな形を使わず、"photos" に書いた写真を順に 1080×1350（4:5）に収める
//   写真は切り取らずに全体を見せ、余った部分は "background"（なければ薄いグレー）で埋める
//   Instagram の API は縦長なら 4:5 までしか受け付けないため、スマホの画面写真などもこれで出せる
async function renderPhotos(postDir, post) {
  const list = Array.isArray(post.photos) ? post.photos : [];
  if (!list.length) throw new Error('写真投稿の post.json に "photos": ["photo1.jpg", …] を書いてください');
  if (list.length > 10) throw new Error('写真は10枚までです: ' + list.length + '枚');
  const bg = post.background || '#EDEBE7';
  const outDir = path.join(postDir, 'images');
  fs.mkdirSync(outDir, { recursive: true });
  for (const f of fs.readdirSync(outDir)) fs.unlinkSync(path.join(outDir, f));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
  for (let i = 0; i < list.length; i++) {
    const src = path.join(postDir, list[i]);
    if (!fs.existsSync(src)) throw new Error('写真が見つかりません: ' + src);
    await page.setContent(`<!DOCTYPE html><html><body style="margin:0;width:1080px;height:1350px;background:${bg};display:flex;align-items:center;justify-content:center;overflow:hidden">
      <img src="${toDataUrl(src)}" style="width:1080px;height:1350px;object-fit:contain;display:block"></body></html>`, { waitUntil: 'load' });
    const file = path.join(outDir, String(i + 1).padStart(2, '0') + '.png');
    await page.screenshot({ path: file });
    await page.screenshot({ path: file.replace(/\.png$/, '.jpg'), type: 'jpeg', quality: 92 });
    console.log('作成: ' + file);
  }
  await browser.close();
  const caption = post.caption + '\n\n' + (post.hashtags || []).map((t) => '#' + t).join(' ');
  fs.writeFileSync(path.join(postDir, 'caption.txt'), caption, 'utf8');
  console.log('作成: ' + path.join(postDir, 'caption.txt'));
}
