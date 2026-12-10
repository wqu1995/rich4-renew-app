// 在線更新 for this fork (the user 2026-12-10): puts a version on the fork's own update site, a static folder served
// by GitHub Pages (the gh-pages branch, .github/workflows/publish-update.yml), in the layout ui/update.ts reads:
//
//   u/latest-2.json      { version, shell, notes, versions }        the newest version (shell 2: update-manifest.mjs)
//   u/m/<version>.json   { version, shell, files: { path: [hash, size] } }   every file of a version
//   u/f/<hash>           a file's bytes, named by its hash
//
// An installed game downloads the files whose hash differs from its own installer's (and index.html). The art
// (assets/audio, ground, hd, maps, orig) always comes unchanged from the official release, the same bytes in every
// installer, so it is never uploaded: a version's list takes its art entries from the version before it, and only the
// rest (the code, the data, the fonts: a few MB) goes into f/.
//
//   node scripts/publish-pages-update.mjs <dist> <site>          a new version (its dist built without the art)
//   node scripts/publish-pages-update.mjs <dist> <site> --base   an installer's own version (its dist with the art):
//                                                                 starts the site, or begins from a new installer
//   … --channel test                                              into a channel (u/test/: its own latest and lists,
//                                                                 the files shared) for trying an update first: only a
//                                                                 game set to it looks there (localStorage
//                                                                 rich4.update.channel, ui/update.ts)
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFiles, SHELL } from './update-manifest.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [distArg, siteArg, ...flags] = process.argv.slice(2);
if (!distArg || !siteArg) { console.error('usage: publish-pages-update.mjs <dist> <site> [--base]'); process.exit(2); }
const dist = resolve(distArg), u = join(resolve(siteArg), 'u');
const base = flags.includes('--base');
const ch = flags.includes('--channel') ? flags[flags.indexOf('--channel') + 1] ?? '' : '';
if (flags.includes('--channel') && !/^[a-z0-9-]{1,20}$/.test(ch)) { console.error('a channel is a-z, 0-9 and -, at most 20'); process.exit(2); }
/** The channel's own folder (its latest file and lists); the files are shared in u/f. */
const top = ch ? join(u, ch) : u;
const LATEST = 'latest-2.json';
const ART = /^assets\/(audio|ground|hd|maps|orig)\//;

const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const readJson = p => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null);
const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return Math.sign(d); } return 0; };

// (a new channel goes on from the players' version)
const latestOwn = readJson(join(top, LATEST));
const from = latestOwn ? top : u;
const latest = latestOwn ?? (ch ? readJson(join(u, LATEST)) : null);
if (latest && cmp(version, latest.version) <= 0 && !(base && version === latest.version)) {
  console.error(`v${version} is not newer than the published v${latest.version}: raise the version in package.json`);
  process.exit(1);
}

// This version's files: its own; without the art in the dist, the art of the version before.
const own = listFiles(dist);
let files = own;
if (!base) {
  if (!latest) { console.error('no version on the site yet: publish an installer\'s version with --base first'); process.exit(1); }
  if (Object.keys(own).some(p => ART.test(p))) { console.error('the dist has the art in it: build it with RICH4_NO_ASSETS=1 (only --base takes the art)'); process.exit(1); }
  const prev = readJson(join(from, 'm', `${latest.version}.json`));
  if (!prev) { console.error(`m/${latest.version}.json is missing on the site`); process.exit(1); }
  const art = Object.fromEntries(Object.entries(prev.files).filter(([p]) => ART.test(p)));
  if (!Object.keys(art).length) { console.error('the version before has no art in its list'); process.exit(1); }
  files = Object.fromEntries(Object.entries({ ...art, ...own }).sort(([a], [b]) => (a < b ? -1 : 1)));
} else if (!Object.keys(own).some(p => ART.test(p))) {
  console.error('--base needs the installer\'s whole dist, art included'); process.exit(1);
}

// Everything but the art into f/ (a file already there is the same bytes: its name is its hash).
mkdirSync(join(u, 'f'), { recursive: true });
let added = 0, bytes = 0;
for (const [p, [h, size]] of Object.entries(own)) {
  if (ART.test(p)) continue;
  const to = join(u, 'f', h);
  if (existsSync(to)) continue;
  copyFileSync(join(dist, ...p.split('/')), to);
  added++; bytes += size;
}

// The version's list, and the newest version with its notes (the CHANGELOG's lines for it, as the game shows them).
mkdirSync(join(top, 'm'), { recursive: true });
writeFileSync(join(top, 'm', `${version}.json`), JSON.stringify({ version, shell: SHELL, files }));
const log = readJson(join(dist, 'changelog.json')) ?? [];
const notes = (log.find(v => typeof v.title === 'string' && v.title.startsWith(`v${version}`))?.lines ?? []).slice(0, 12);
const versions = [...new Set([...(latestOwn?.versions ?? []), version])].sort(cmp);
writeFileSync(join(top, LATEST), JSON.stringify({ version, shell: SHELL, notes, versions }));
writeFileSync(join(resolve(siteArg), '.nojekyll'), '');
console.log(`v${version}${base ? ' (installer)' : ''}${ch ? ` [channel ${ch}]` : ''}: ${Object.keys(files).length} files listed, ${added} new in f/ (${(bytes / 1e6).toFixed(1)} MB), ${notes.length} notes, versions ${versions.join(' ')}`);
