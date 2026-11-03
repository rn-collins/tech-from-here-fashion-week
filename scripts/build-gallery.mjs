// Assembles the public site in dist/ from data/releases.json.
// Only released pieces are copied. Everything else stays in the source tree
// and is absent from the deployment, so it returns 404 by any URL.
// Shared files are copied only from assets/ and only when a released page
// references them. Links to pages that are not public point to the gallery index.
import fs from 'node:fs';
import path from 'node:path';
import { root, siteBase, releaseState, editionFor, ownedPatterns, CITIES } from './release-gate.mjs';

const out = path.join(root, 'dist');
const { today, pieces, released } = releaseState();
const editions = released.map(entry => ({ entry, ...editionFor(entry.id) }));
const allOwners = pieces.map(entry => ({ id: entry.id, patterns: ownedPatterns(editionFor(entry.id)) }));
const releasedIds = new Set(released.map(entry => entry.id));

const ownerOf = rel => allOwners.find(owner => owner.patterns.some(re => re.test(rel)))?.id ?? null;
// A source file may be published only if a released piece owns it, or it is a
// shared asset under assets/ that no piece owns.
function publishable(rel) {
  const owner = ownerOf(rel);
  if (owner) return releasedIds.has(owner);
  return rel.startsWith('assets/') && !rel.startsWith('assets/social/') && !rel.startsWith('assets/evidence/');
}

const esc = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Plain writing on generated pages: no em or en dashes, no exclamation points.
const plain = value => String(value).replace(/(\d)\s*[–—]\s*(\d)/g, '$1 to $2').replace(/\s*[–—]\s*/g, ', ').replace(/!/g, '.');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const copied = new Set();
const pagesOut = new Set();
const report = { repointed: 0, dropped: 0 };

function resolveLocal(ref, fromRel) {
  if (!ref || ref.startsWith('#') || ref.startsWith('data:') || ref.startsWith('mailto:') || ref.startsWith('javascript:')) return null;
  let url;
  try { url = new URL(ref, `${siteBase}/${fromRel}`); } catch { return null; }
  if (url.origin !== new URL(siteBase).origin) return null;
  const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '').replace(/\/+$/, '');
  return { rel, hash: url.hash };
}

// Returns the published path for a source path, copying it into dist when allowed.
function publish(rel) {
  if (rel === '' || pagesOut.has(rel)) return rel;
  const abs = path.join(root, rel);
  let fileRel = null;
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) fileRel = rel;
  else if (fs.existsSync(path.join(abs, 'index.html'))) fileRel = `${rel}/index.html`;
  if (!fileRel || !publishable(fileRel)) return null;
  if (copied.has(fileRel)) return rel;
  if (fileRel.endsWith('.html')) return null; // pages are emitted only through emitPage
  copied.add(fileRel);
  fs.mkdirSync(path.dirname(path.join(out, fileRel)), { recursive: true });
  if (fileRel.endsWith('.css')) fs.writeFileSync(path.join(out, fileRel), rewriteCss(fs.readFileSync(abs, 'utf8'), fileRel));
  else fs.copyFileSync(abs, path.join(out, fileRel));
  return rel;
}

function rewriteCss(css, fromRel) {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (whole, quote, ref) => {
    const local = resolveLocal(ref, fromRel);
    if (!local) return whole;
    return publish(local.rel) !== null ? whole : (report.dropped++, 'url("data:,")');
  });
}

function rewriteHtml(html, fromRel) {
  return html.replace(/\b(href|src|content|poster)="([^"]*)"/g, (whole, attr, ref) => {
    if (attr === 'content' && !/^(https?:)?\/\//.test(ref) && !ref.startsWith('/')) return whole;
    const local = resolveLocal(ref, fromRel);
    if (!local) return whole;
    if (publish(local.rel) !== null) return whole;
    if (attr === 'href') { report.repointed++; return `href="/"`; }
    report.dropped++;
    if (attr === 'content' && publish('assets/media/london-fashion-week.jpg') !== null) return `content="${siteBase}/assets/media/london-fashion-week.jpg"`;
    return `${attr}=""`;
  });
}

function writePage(rel, html) {
  pagesOut.add(rel);
  const file = path.join(out, rel, 'index.html');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, html);
}

const linkBar = ed => {
  const items = [
    ['Gallery', '/'],
    ['This piece in the gallery', `/${ed.galleryPath}`],
    ['Long-form', `/${ed.publicationPath}`],
    ed.dayPath && ['Day page', `/${ed.dayPath}`],
    ['Evidence record', `/${ed.excavationPath}`],
    ['Sources and credits', `/${sourcesPath(ed)}`],
    ed.entry.sourcePageUrl && ['Source page', ed.entry.sourcePageUrl]
  ].filter(Boolean);
  return `<nav class="gallery-links" aria-label="This piece" style="font:13px/1.5 &quot;IBM Plex Mono&quot;,monospace;padding:10px 16px;display:flex;flex-wrap:wrap;gap:6px 18px;border-bottom:1px solid currentColor">${items.map(([label, href]) => `<a href="${esc(href)}">${esc(label)}</a>`).join('')}</nav>`;
};

// Each edition has a sources and credits page under its gallery path, so the
// release gate owns it and it is absent from dist while the edition is held.
const sourcesPath = ed => `${ed.galleryPath}/sources`;
const readJson = rel => { const f = path.join(root, rel); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; };
const PHOTO_LED = Object.fromEntries(['london', 'new-york'].map(city => [city, readJson(`data/photo-led-media/${city}.json`) || []]));
const IMAGE_POLICY = 'Images here are openly licensed with the licence linked, public domain, RN Collins originals or code-drawn diagrams. There are no news-agency or stock photos and no AI imagery. Every other source is linked, not reproduced, and nothing in this piece waits on anyone\'s permission.';

function sourcesFor(ed) {
  const candidates = readJson(`data/excavation/candidates/${ed.slug}.json`) || [];
  const linkable = candidates.filter(c => /^https?:\/\//.test(c.canonicalUrl || '') && c.decision !== 'selected recurring witness');
  const cited = linkable.filter(c => /directly cited/i.test(c.claimRelevance || ''));
  const further = linkable.filter(c => !/directly cited/i.test(c.claimRelevance || ''));
  const witnesses = candidates.filter(c => c.decision === 'selected recurring witness' && /^https?:\/\//.test(c.canonicalUrl || ''))
    .map(c => ({ title: c.title, creator: c.creator, institution: c.institution, date: c.date, page: c.canonicalUrl, license: c.rightsStatement, licenseUrl: c.licenseUrl }));
  const pubFile = path.join(root, ed.publicationPath, 'index.html');
  const assetKit = path.join(root, `${ed.prefix}asset-kits/day-${ed.day}.json`);
  // Photos on the story page, plus photos the platform frames use (listed in the asset kit).
  const pub = [pubFile, assetKit].filter(f => fs.existsSync(f)).map(f => fs.readFileSync(f, 'utf8')).join('\n');
  const photos = (PHOTO_LED[ed.city.id] || []).filter(p => p.localFile && pub.includes(p.localFile))
    .map(p => ({ title: p.title, creator: p.creator, institution: p.institution, date: p.date, page: p.sourcePageUrl, license: p.license, licenseUrl: p.licenseUrl }));
  return { cited, further, credits: [...witnesses, ...photos] };
}

const sourceItem = c => `<li><a href="${esc(c.canonicalUrl)}">${esc(plain(c.title))}</a>${c.institution ? `, ${esc(plain(c.institution))}` : ''}${c.date && c.date !== 'current' ? ` (${esc(plain(c.date))})` : ''}</li>`;
const creditItem = c => `<li>${esc(plain(c.title))}${c.creator ? ` by ${esc(plain(c.creator))}` : ''}${c.institution ? `, ${esc(plain(c.institution))}` : ''}${c.date ? ` (${esc(plain(c.date))})` : ''}. ${c.licenseUrl ? `<a href="${esc(c.licenseUrl)}">${esc(plain(c.license))}</a>` : esc(plain(c.license || ''))}. <a href="${esc(c.page)}">Source page</a></li>`;

// Pages for released pieces must be registered before any rewriting, so that
// links between a piece's own pages resolve.
for (const ed of editions) {
  pagesOut.add(ed.publicationPath);
  if (ed.dayPath) pagesOut.add(ed.dayPath);
  pagesOut.add(ed.excavationPath);
  pagesOut.add(ed.galleryPath);
  pagesOut.add(sourcesPath(ed));
}

for (const ed of editions) {
  for (const rel of [ed.publicationPath, ed.dayPath, ed.excavationPath].filter(Boolean)) {
    const src = path.join(root, rel, 'index.html');
    if (!fs.existsSync(src)) throw new Error(`Released piece ${ed.id} is missing ${rel}`);
    let html = rewriteHtml(fs.readFileSync(src, 'utf8'), `${rel}/`);
    html = html.replace(/<body([^>]*)>/, (m) => `${m}${linkBar(ed)}`);
    writePage(rel, html);
  }
}

const FONT_FILES = ['Inter-latin-400', 'Inter-latin-600', 'Inter-latin-800', 'IBMPlexMono-latin-400'].map(n => `assets/fonts/${n}.woff2`);
for (const f of FONT_FILES) if (publish(f) === null) throw new Error(`Missing brand font ${f}`);
const shell = ({ title, description, canonical, image, body }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
${image ? `<meta property="og:image" content="${esc(image)}">\n<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:image" content="${esc(image)}">` : '<meta name="twitter:card" content="summary">'}
<style>
@font-face{font-family:Inter;font-weight:400;font-display:swap;src:url("/assets/fonts/Inter-latin-400.woff2") format("woff2")}
@font-face{font-family:Inter;font-weight:600;font-display:swap;src:url("/assets/fonts/Inter-latin-600.woff2") format("woff2")}
@font-face{font-family:Inter;font-weight:800;font-display:swap;src:url("/assets/fonts/Inter-latin-800.woff2") format("woff2")}
@font-face{font-family:"IBM Plex Mono";font-weight:400;font-display:swap;src:url("/assets/fonts/IBMPlexMono-latin-400.woff2") format("woff2")}
:root{--bg:#F7F6F2;--fg:#2B2D31;--muted:#5A5C60;--line:#DEDCD6;--accent:#3A6B1F;--bar:#4F8A2E}
@media (prefers-color-scheme:dark){:root{--bg:#2B2D31;--fg:#F7F6F2;--muted:#B9BBBF;--line:#44474D;--accent:#F7F6F2;--bar:#4F8A2E}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.6 Inter,sans-serif;border-top:8px solid var(--bar)}
main{max-width:880px;margin:0 auto;padding:40px 16px 64px}
header p,nav,footer,.meta{font:13px/1.5 "IBM Plex Mono",monospace;color:var(--muted)}
h1{font-size:2.2rem;line-height:1.15;margin:.2em 0 .4em;font-weight:800}
h2{font-size:1.2rem;margin:2em 0 .5em;font-weight:600}
a{color:var(--accent);text-decoration-thickness:1px;text-underline-offset:2px}
ul.cards{list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px}
ul.cards li{border:1px solid var(--line);padding:14px}
ul.cards img,figure img{width:100%;height:auto;display:block}
ul.links li{margin:.35em 0}
nav.pager{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:32px;border-top:1px solid var(--line);padding-top:16px}
footer{margin-top:48px;border-top:1px solid var(--line);padding-top:16px}
</style>
</head>
<body>
<main>
${body}
<footer>Tech From Here by RN Collins. Each piece appears here on its release day. <a href="https://rn-selected-work.vercel.app/">RN Collins, selected work</a><p><a href="https://github.com/rn-collins/tech-from-here-fashion-week" target="_blank" rel="noopener noreferrer">View source on GitHub ↗</a></p></footer>
</main>
</body>
</html>
`;

const PLATFORM_NAMES = { instagram: 'Instagram', linkedin: 'LinkedIn', youtube: 'YouTube', tiktok: 'TikTok', beehiiv: 'Newsletter', pinterest: 'Pinterest', x: 'X', threads: 'Threads' };
const socialImage = ed => fs.existsSync(path.join(root, 'assets', 'social', `${ed.slug}.jpg`)) ? `assets/social/${ed.slug}.jpg` : null;

editions.forEach((ed, index) => {
  const { entry } = ed;
  const prev = editions[index - 1];
  const next = editions[index + 1];
  const image = socialImage(ed);
  if (image) publish(image);
  const posts = Object.entries(entry.postUrls || {}).flatMap(([platform, value]) => (Array.isArray(value) ? value : [value]).filter(Boolean).map(url => [PLATFORM_NAMES[platform] || platform, url]));
  const title = plain(entry.title || `${ed.city.name}, day ${ed.day}`);
  const links = [
    ...posts.map(([name, url]) => `<li>Post on ${esc(name)}: <a href="${esc(url)}">${esc(url)}</a></li>`),
    entry.sourcePageUrl ? `<li>Source page: <a href="${esc(entry.sourcePageUrl)}">${esc(entry.sourcePageUrl)}</a></li>` : '',
    entry.longFormUrl ? `<li>Long-form: <a href="${esc(entry.longFormUrl)}">Read the full piece</a></li>` : '',
    ed.dayPath ? `<li>Day page: <a href="/${esc(ed.dayPath)}">${esc(ed.city.name)}, day ${ed.day}</a></li>` : '',
    `<li>Evidence record: <a href="/${esc(ed.excavationPath)}">What was found and what it may be used for</a></li>`,
    `<li>Sources and credits: <a href="/${esc(sourcesPath(ed))}">Every source and photo credit for this piece</a></li>`
  ].filter(Boolean).join('\n');
  const body = `<header><p><a href="/">Gallery</a> / ${esc(ed.city.name)}, day ${ed.day}</p><h1>${esc(title)}</h1><p class="meta">Released ${esc(entry.releasedAt)}</p></header>
${image ? `<figure><img src="/${esc(image)}" alt="${esc(title)}" width="1200" height="630"></figure>` : ''}
<h2>Links</h2>
<ul class="links">
${links}
</ul>
<nav class="pager" aria-label="More pieces">
<span>${prev ? `<a href="/${esc(prev.galleryPath)}" rel="prev">Previous: ${esc(plain(prev.entry.title))}</a>` : ''}</span>
<a href="/">Gallery index</a>
<span>${next ? `<a href="/${esc(next.galleryPath)}" rel="next">Next: ${esc(plain(next.entry.title))}</a>` : ''}</span>
</nav>`;
  writePage(ed.galleryPath, shell({
    title: `${title}, Tech From Here`,
    description: `${ed.city.name} Fashion Week, day ${ed.day}. A Tech From Here piece by RN Collins.`,
    canonical: `${siteBase}/${ed.galleryPath}`,
    image: image ? `${siteBase}/${image}` : null,
    body
  }));
  const src = sourcesFor(ed);
  writePage(sourcesPath(ed), shell({
    title: `Sources and credits: ${title}, Tech From Here`,
    description: `Every source and photo credit for ${ed.city.name} Fashion Week, day ${ed.day}.`,
    canonical: `${siteBase}/${sourcesPath(ed)}`,
    image: null,
    body: `<header><p><a href="/">Gallery</a> / <a href="/${esc(ed.galleryPath)}">${esc(ed.city.name)}, day ${ed.day}</a> / Sources</p><h1>Sources and credits</h1><p>${esc(title)}</p></header>
<h2>Sources cited in this piece</h2>
${src.cited.length ? `<ul class="links">\n${src.cited.map(sourceItem).join('\n')}\n</ul>` : '<p>None listed.</p>'}
${src.further.length ? `<h2>Further reading</h2>\n<ul class="links">\n${src.further.map(sourceItem).join('\n')}\n</ul>` : ''}
<h2>Photo credits</h2>
${src.credits.length ? `<ul class="links">\n${src.credits.map(creditItem).join('\n')}\n</ul>` : '<p>No photographs. The images are code-drawn.</p>'}
<h2>How images are chosen</h2>
<p>${esc(plain(IMAGE_POLICY))}</p>
<p><a href="/${esc(ed.galleryPath)}">Back to the piece</a></p>`
  }));
});

// Gallery index
const cards = editions.map(ed => {
  const image = socialImage(ed);
  return `<li><a href="/${esc(ed.galleryPath)}">${image ? `<img src="/${esc(image)}" alt="" width="1200" height="630" loading="lazy">` : ''}<strong>${esc(plain(ed.entry.title))}</strong></a><br><span class="meta">${esc(ed.city.name)}, day ${ed.day}. Released ${esc(ed.entry.releasedAt)}</span></li>`;
}).join('\n');
writePage('', shell({
  title: 'Tech From Here: Fashion Week',
  description: 'Tech From Here follows the technology behind fashion week, city by city. Pieces appear here on their release day.',
  canonical: `${siteBase}/`,
  image: null,
  body: `<header><p>Tech From Here</p><h1>Fashion Week</h1><p>The technology behind fashion week, city by city. Each piece appears here on its release day.</p></header>
${editions.length ? `<h2>Released pieces</h2>\n<ul class="cards">\n${cards}\n</ul>` : '<p>No pieces have been released yet. Please check back soon.</p>'}`
}));

fs.writeFileSync(path.join(out, '404.html'), shell({
  title: 'Not found, Tech From Here',
  description: 'This page is not available.',
  canonical: `${siteBase}/`,
  image: null,
  body: '<header><h1>This page is not available</h1></header><p><a href="/">Go to the gallery index</a></p>'
}).replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="robots" content="noindex">'));

const urls = ['', ...editions.flatMap(ed => [ed.galleryPath, sourcesPath(ed), ed.publicationPath, ed.dayPath, ed.excavationPath].filter(Boolean))];
fs.writeFileSync(path.join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${esc(`${siteBase}/${u}`)}</loc></url>`).join('\n')}\n</urlset>\n`);
fs.writeFileSync(path.join(out, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${siteBase}/sitemap.xml\n`);

console.log(`Gallery for ${today} (Pacific/Honolulu): ${editions.length} released of ${pieces.length}; ${pieces.length - editions.length} held and absent from dist. Copied ${copied.size} shared or owned files; repointed ${report.repointed} links to non-public pages; dropped ${report.dropped} references.`);
