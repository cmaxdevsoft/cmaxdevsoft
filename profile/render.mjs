import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as simpleIcons from 'simple-icons';
import { faLinkedinIn } from '@fortawesome/free-brands-svg-icons';
import { faEnvelope } from '@fortawesome/free-solid-svg-icons';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const config = JSON.parse(await readFile(resolve(here, 'config.json'), 'utf8'));
const outputDir = resolve(here, 'cards');
const fontPath = resolve(root, 'node_modules', '@fontsource', 'jetbrains-mono', 'files', 'jetbrains-mono-latin-400-normal.woff2');
const fontSource = await readFile(fontPath);
const noDataMessage = 'No GitHub data available; rendering clearly marked sample data.';
let github;
let isSample = false;

try {
  github = JSON.parse(await readFile(resolve(here, 'data', 'github.json'), 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  console.log(noDataMessage);
  github = makeSampleData();
  isSample = true;
}

if (github.sample === true) isSample = true;
validateConfig(config);
await mkdir(outputDir, { recursive: true });

const theme = {
  light: {
    bg: '#F7F7F7',
    border: '#D8D8D8',
    text: '#111111',
    secondary: '#666666',
    accent: config.accent
  },
  dark: {
    bg: '#0D0D0D',
    border: '#2B2B2B',
    text: '#F5F5F5',
    secondary: '#A3A3A3',
    accent: '#F5F5F5'
  }
};

const palettes = Object.fromEntries(Object.entries(theme).map(([mode, colors]) => [
  mode,
  Array.from({ length: 7 }, (_, index) => mix(colors.bg, colors.accent, (index + 1) / 7))
]));
const linkItems = [
  ['Instagram', config.links.instagram, 'siInstagram'],
  ['GitHub', config.links.github, 'siGithub'],
  ['LinkedIn', config.links.linkedin, 'faLinkedinIn'],
  ['Email', config.links.email ? `mailto:${config.links.email}` : null, 'faEnvelope']
];
const fontAwesomeIcons = { faLinkedinIn, faEnvelope };
const cards = [
  { id: 'header', width: 1280, height: 420, draw: drawHeader },
  { id: 'about', width: 1280, height: 320, draw: drawAbout },
  { id: 'stack', width: 1280, height: 380, draw: drawStack },
  { id: 'stats', width: 630, height: 370, draw: drawStats },
  { id: 'languages', width: 630, height: 370, draw: drawLanguages },
  { id: 'streak', width: 1280, height: 340, draw: drawStreak },
  { id: 'projects-heading', width: 1280, height: 90, draw: drawProjectsHeading },
  ...config.projects.map((project, index) => ({
    id: `project-${index + 1}`,
    width: 630,
    height: 245,
    draw: (mode) => drawProject(project, mode)
  })),
  ...linkItems.map((item, index) => ({
    id: `link-${index + 1}`,
    width: 290,
    height: 90,
    draw: (mode) => drawLink(item, index, mode)
  })),
  { id: 'footer', width: 1280, height: 150, draw: drawFooter }
];

const photoSquaresCache = {};
for (const mode of ['light', 'dark']) photoSquaresCache[mode] = await readPhotoGrid(mode);

for (const card of cards) {
  for (const mode of ['light', 'dark']) {
    const markup = card.draw(mode);
    const svg = await wrapSvg(card.width, card.height, mode, markup, card.id);
    const file = resolve(outputDir, `${card.id}-${mode}.svg`);
    await writeFile(file, svg);
    await sharp(Buffer.from(svg)).png().toBuffer();
  }
}

await writeFile(resolve(root, 'README.md'), `${renderReadme()}\n`);
await writeFile(resolve(here, 'preview.html'), renderPreview());
console.log(`Rendered ${cards.length * 2} validated SVG cards and README.md.`);

function validateConfig(value) {
  if (!value.username || !/^[A-Za-z0-9-]+$/.test(value.username)) {
    throw new Error('profile/config.json must have a valid GitHub username.');
  }
  if (!value.name || [...value.name].length > 8) throw new Error('profile/config.json name must be 1–8 characters.');
  if (!value.role || !value.location || !Array.isArray(value.about) || value.about.length !== 4) {
    throw new Error('profile/config.json needs a role, location, and four About entries.');
  }
  if (!Array.isArray(value.stack) || value.stack.length > 16) throw new Error('Stack must contain at most 16 entries.');
  if (!Array.isArray(value.projects) || value.projects.length !== 4) throw new Error('Projects must contain exactly four entries.');
  for (const project of value.projects) {
    if (!project.name || !project.url || !project.description || !project.language || !Array.isArray(project.tags)) {
      throw new Error(`Project "${project.name || '(unnamed)'}" is missing required fields.`);
    }
  }
  if (!/^#[0-9a-f]{6}$/i.test(value.accent)) throw new Error('Accent must be a six-digit hex color.');
}

function makeSampleData() {
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const days = [];
  let state = 0xC0FFEE;
  for (let offset = 364; offset >= 0; offset--) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const date = new Date(end);
    date.setUTCDate(date.getUTCDate() - offset);
    const count = state % 11 < 5 ? 0 : (state % 7) + 1;
    days.push({ date: date.toISOString().slice(0, 10), contributionCount: count, weekday: date.getUTCDay() });
  }
  return {
    username: config.username,
    followers: 42,
    stars: 18,
    repos: 12,
    commits: 186,
    pullRequests: 24,
    issues: 9,
    totalContributions: days.reduce((sum, day) => sum + day.contributionCount, 0),
    contributionDays: days,
    languages: { Java: 42000, TypeScript: 26000, Go: 14000, 'C++': 10000, JavaScript: 8000 }
  };
}

function wrapSvg(width, height, mode, content, id) {
  const colors = theme[mode];
  const visibleText = content
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
  return subsetFont(fontSource, visibleText, { targetFormat: 'woff2' }).then((font) => `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title-${id}">
  <title id="title-${id}">${escapeXml(id)} profile card</title>
  <metadata>Simple Icons are CC0. Font Awesome Free 7.3.1 icons are CC BY 4.0; https://fontawesome.com.</metadata>
  <style>
    @font-face{font-family:JetBrainsMono;src:url(data:font/woff2;base64,${font.toString('base64')}) format('woff2');font-weight:400}
    .txt{font-family:JetBrainsMono,'Courier New',monospace;fill:${colors.text}}
    .secondary{fill:${colors.secondary}}
    .accent{fill:${colors.accent}}
    .card{fill:${colors.bg};stroke:${colors.border};stroke-width:2}
    .cell{transform-box:fill-box;transform-origin:center;animation:pop 12s ease-in-out infinite;animation-delay:var(--delay,0s)}
    .flip{transform-box:fill-box;transform-origin:center;animation:flip 12s cubic-bezier(.2,.8,.2,1) infinite;animation-delay:var(--delay,0s)}
    .drop{transform-box:fill-box;transform-origin:center;animation:drop 12s cubic-bezier(.2,.8,.2,1) infinite;animation-delay:var(--delay,0s)}
    .sweep{animation:sweep 12s ease-in-out infinite}
    .branch{stroke-dasharray:500;stroke-dashoffset:500;animation:draw 12s ease-in-out infinite}
    @keyframes pop{0%{opacity:.08;transform:scale(.62)}4%{opacity:1;transform:scale(1)}87%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(.7)}}
    @keyframes flip{0%{opacity:0;transform:perspective(90px) rotateY(90deg) scale(.8)}5%{opacity:1;transform:perspective(90px) rotateY(0) scale(1)}87%{opacity:1;transform:perspective(90px) rotateY(0) scale(1)}100%{opacity:0;transform:perspective(90px) rotateY(-80deg) scale(.8)}}
    @keyframes drop{0%{opacity:0;transform:translateY(-22px) scale(.8)}5%{opacity:1;transform:translateY(0) scale(1)}87%{opacity:1;transform:translateY(0) scale(1)}100%{opacity:0;transform:translateY(10px) scale(.8)}}
    @keyframes sweep{0%,68%{opacity:0;transform:translateX(-700px)}72%{opacity:.45}83%{opacity:0;transform:translateX(780px)}100%{opacity:0;transform:translateX(780px)}}
    @keyframes draw{0%,4%{stroke-dashoffset:500}30%,87%{stroke-dashoffset:0}100%{stroke-dashoffset:500}}
    @media(prefers-reduced-motion:reduce){.cell,.flip,.drop,.sweep,.branch{animation:none!important;opacity:1!important;transform:none!important;stroke-dashoffset:0!important}}
  </style>
  <rect class="card" x="1" y="1" width="${width - 2}" height="${height - 2}" rx="16"/>
  ${content}
</svg>`);
}

function drawHeader(mode) {
  const colors = theme[mode];
  const face = photoSquares(mode);
  const name = config.name.toUpperCase();
  const bitmap = {
    A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
    B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
    C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
    D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
    E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
    F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
    G: ['01111', '10000', '10000', '10111', '10001', '10001', '01111'],
    H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
    I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
    J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
    K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
    L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
    M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
    N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
    O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
    P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
    Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
    R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
    S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
    T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
    U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
    V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
    W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
    X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
    Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
    Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111']
  };
  const cell = 12;
  let pixels = '';
  let pixelIndex = 0;
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 64; col++) {
      const active = stableNumber(`${config.username}-${row}-${col}`) % 8 === 0;
      if (active) pixels += square(425 + col * 10, 78 + row * 10, 6, palettes[mode][1 + (row + col) % 6], 'cell', pixelIndex++, Math.min(0.9, pixelIndex / 500));
    }
  }
  let namePixels = '';
  for (let col = 0; col < name.length * 6 - 1; col++) {
    const character = name[Math.floor(col / 6)];
    const glyphCol = col % 6;
    if (glyphCol > 4) continue;
    for (let row = 0; row < 7; row++) {
      if (bitmap[character]?.[row]?.[glyphCol] === '1') {
        const delay = Math.min(0.9, (col / Math.max(1, name.length * 6 - 2)) * 0.9);
        namePixels += square(425 + col * cell, 190 + row * cell, 10, colors.accent, 'cell', pixelIndex++, delay);
      }
    }
  }
  const image = face.map(({ x, y, shade }) => shade
    ? square(80 + x * 6, 90 + y * 6, 5, palettes[mode][shade - 1], 'cell', pixelIndex++, (x + y * 40) / 1600 * 0.8)
    : '').join('');
  return `${text(80, 57, 'CONTRIBUTION PORTRAIT', 15, colors.secondary, 'letter-spacing="2"')}
    ${image}
    ${text(80, 352, '40 x 40 PIXEL STUDY', 12, colors.secondary)}
    ${pixels}${namePixels}
    <rect class="sweep" x="425" y="185" width="520" height="100" fill="url(#sweep-${mode})"/>
    <defs><linearGradient id="sweep-${mode}"><stop offset="0" stop-color="${colors.bg}" stop-opacity="0"/><stop offset=".5" stop-color="${colors.accent}" stop-opacity=".45"/><stop offset="1" stop-color="${colors.bg}" stop-opacity="0"/></linearGradient></defs>
    ${text(425, 322, config.role, 18, colors.text)}
    ${text(425, 360, config.location, 16, colors.secondary)}
    ${text(1130, 385, 'GITHUB PROFILE', 12, colors.secondary)}`;
}

function drawAbout(mode) {
  const colors = theme[mode];
  let result = `${text(42, 48, '$ git log --graph', 19, colors.text)}
    ${text(1238, 48, '--oneline --decorate', 12, colors.secondary, 'text-anchor="end"')}
    <path class="branch" d="M66 76 V302" fill="none" stroke="${colors.accent}" stroke-width="3"/>`;
  config.about.forEach((entry, index) => {
    const y = 105 + index * 59;
    const hash = createHash('sha1').update(`${entry.message}|${entry.date}`).digest('hex').slice(0, 7);
    result += `${square(58, y - 10, 16, colors.accent, 'cell', index, index * 0.12)}
      ${text(98, y + 3, hash, 14, colors.accent)}
      ${text(185, y + 3, entry.message, 16, colors.text)}
      ${text(1218, y + 3, index === 0 ? `${entry.date} - (HEAD -> main)` : entry.date, 13, index === 0 ? colors.accent : colors.secondary, 'text-anchor="end"')}`;
  });
  return result + `  ${text(42, 336, 'four moments in the dev log', 12, colors.secondary)}`;
}

function drawStack(mode) {
  const colors = theme[mode];
  const tileWidth = 146;
  const tileHeight = 146;
  const gap = 10;
  let result = text(28, 38, '$ ls stack/', 19, colors.text);
  config.stack.forEach((label, index) => {
    const col = index % 8;
    const row = Math.floor(index / 8);
    const x = 20 + col * (tileWidth + gap);
    const y = 57 + row * (tileHeight + 12);
    const icon = stackIcon(label);
    const short = wrapWords(label, 17);
    result += `<g class="flip" style="--delay:${(index * 0.055).toFixed(2)}s">
      <rect x="${x}" y="${y}" width="${tileWidth}" height="${tileHeight}" rx="9" fill="${mix(colors.bg, colors.border, 0.5)}" stroke="${colors.border}" stroke-width="1"/>
      ${square(x + 13, y + 15, 8, palettes[mode][1 + index % 6])}
      ${logo(icon, x + 61, y + 34, 24, colors.accent)}
      ${text(x + tileWidth / 2, y + 104, short[0] || label, 13, colors.text, 'text-anchor="middle"')}
      ${short[1] ? text(x + tileWidth / 2, y + 123, short[1], 11, colors.secondary, 'text-anchor="middle"') : ''}
    </g>`;
  });
  return result;
}

function drawStats(mode) {
  const colors = theme[mode];
  const values = [
    ['COMMITS', Number(github.commits) || 0],
    ['PULL REQUESTS', Number(github.pullRequests) || 0],
    ['ISSUES', Number(github.issues) || 0],
    ['STARS', Number(github.stars) || 0],
    ['REPOS', Number(github.repos) || 0]
  ];
  const baseline = 284;
  let result = text(27, 38, '$ git stats', 19, colors.text);
  if (isSample) result += sampleBadge(485, 20, mode);
  else result += text(600, 33, `${github.followers} FOLLOWERS`, 10, colors.secondary, 'text-anchor="end"');
  values.forEach(([label, amount], index) => {
    const x = 56 + index * 113;
    const blockCount = Math.max(1, Math.min(12, 1 + Math.round(Math.log10(amount + 1) * 2.2)));
    const blockSize = 16;
    const blockPitch = 18;
    result += text(x + 25, baseline - blockCount * blockPitch - 13, amount.toLocaleString('en-US'), 14, colors.text, 'text-anchor="middle"');
    for (let block = 0; block < blockCount; block++) {
      const delay = Math.max(0, 1 - blockCount / 12 + block * 0.055 + index * 0.1);
      result += square(x + 17, baseline - blockPitch + 1 - block * blockPitch, blockSize, palettes[mode][Math.min(6, 1 + Math.floor(block / 2))], 'drop', index * 18 + block, delay);
    }
    result += text(x + 25, 310, label, 12, colors.secondary, 'text-anchor="middle"');
  });
  result += `<path d="M32 ${baseline + 3} H598" stroke="${colors.border}" stroke-width="2"/>`;
  result += text(30, 351, 'contribution totals - public repositories - stars', 10, colors.secondary);
  return result;
}

function drawLanguages(mode) {
  const colors = theme[mode];
  const languages = languageShares(github.languages);
  const cells = [];
  let filled = 0;
  languages.forEach((language, index) => {
    const color = palettes[mode][1 + (index % 6)];
    for (let count = 0; count < language.percent; count++) cells.push({ color, language: language.name });
    filled += language.percent;
  });
  while (cells.length < 100) cells.push({ color: mix(colors.bg, colors.border, 0.5), language: 'Other' });
  cells.length = 100;
  let result = text(25, 38, '$ cloc --languages', 19, colors.text);
  if (isSample) result += sampleBadge(474, 20, mode);
  cells.forEach((item, index) => {
    const col = index % 10;
    const row = Math.floor(index / 10);
    const color = item.language === 'Other' ? mix(colors.bg, colors.border, 0.5) : item.color;
    result += square(27 + col * 29, 70 + row * 29, 23, color, 'cell', index, index * 0.004);
  });
  result += text(25, 351, '100 squares - 1% each', 10, colors.secondary);
  languages.slice(0, 6).forEach((language, index) => {
    const y = 103 + index * 42;
    result += square(350, y - 12, 12, palettes[mode][1 + (index % 6)]);
    result += text(375, y, truncate(language.name, 18), 13, colors.text);
    result += text(600, y, `${language.percent}%`, 12, colors.secondary, 'text-anchor="end"');
  });
  return result;
}

function drawStreak(mode) {
  const colors = theme[mode];
  const days = [...github.contributionDays].sort((a, b) => a.date.localeCompare(b.date));
  const stats = streakStats(days);
  const startWeekday = days.length ? new Date(`${days[0].date}T00:00:00Z`).getUTCDay() : 0;
  let result = text(38, 42, '$ git log --since="1 year ago"', 19, colors.text);
  if (isSample) result += sampleBadge(1050, 24, mode);
  const gap = 4;
  const size = 10;
  days.forEach((day, index) => {
    const offset = index + startWeekday;
    const col = Math.floor(offset / 7);
    const row = offset % 7;
    const count = Number(day.contributionCount) || 0;
    const shade = count === 0 ? 0 : Math.min(6, Math.max(1, Math.ceil(count / 2)));
    result += square(40 + col * (size + gap), 81 + row * (size + gap), size, shade ? palettes[mode][shade] : mix(colors.bg, colors.border, 0.38), 'cell', index, index * 0.0007);
  });
  result += text(40, 199, 'JAN', 10, colors.secondary);
  result += text(680, 199, 'DEC', 10, colors.secondary);
  const statsX = 880;
  result += text(statsX, 94, 'TOTAL CONTRIBUTIONS', 11, colors.secondary);
  result += text(statsX, 124, Number(github.totalContributions || 0).toLocaleString('en-US'), 23, colors.accent);
  result += text(statsX, 157, 'CURRENT STREAK', 11, colors.secondary);
  result += text(statsX, 186, `${stats.current} days`, 19, colors.accent);
  result += text(statsX, 203, stats.currentRange, 10, colors.secondary);
  result += text(statsX, 237, 'LONGEST STREAK', 11, colors.secondary);
  result += text(statsX, 266, `${stats.longest} days`, 19, colors.accent);
  result += text(statsX, 283, stats.longestRange, 10, colors.secondary);
  let highlightIndex = 0;
  for (const day of stats.longestDays) {
    const index = days.findIndex((candidate) => candidate.date === day.date);
    if (index < 0) continue;
    const offset = index + startWeekday;
    result += square(40 + Math.floor(offset / 7) * (size + gap), 81 + (offset % 7) * (size + gap), size + 1, colors.accent, 'cell', 1000 + highlightIndex++, Math.min(0.9, 0.2 + highlightIndex * 0.003));
  }
  result += text(40, 321, 'outlined squares = longest streak', 10, colors.secondary);
  return result;
}

function drawProjectsHeading(mode) {
  const colors = theme[mode];
  let result = text(36, 58, '$ ls projects/', 19, colors.text);
  for (let index = 0; index < 19; index++) {
    result += square(850 + index * 19, 40, 12, palettes[mode][1 + index % 6], 'cell', index, index * 0.025);
  }
  return result;
}

function drawProject(project, mode) {
  const colors = theme[mode];
  const tags = project.tags.slice(0, 3);
  let result = `${square(28, 29, 12, colors.accent)}
    ${text(54, 43, project.name, 18, colors.text)}
    ${text(600, 43, 'OPEN', 10, colors.accent, 'text-anchor="end"')}
    ${wrapTextLines(project.description, 54, 92, 520, 14, colors.secondary)}
    <circle cx="34" cy="155" r="6" fill="${languageColor(project.language, colors.accent)}"/>
    ${text(52, 160, project.language, 12, colors.text)}`;
  let x = 28;
  for (const tag of tags) {
    const width = Math.min(176, 20 + tag.length * 8);
    result += `<rect x="${x}" y="187" width="${width}" height="31" rx="8" fill="${mix(colors.bg, colors.border, 0.43)}"/>`;
    result += text(x + 10, 207, tag, 10, colors.secondary);
    x += width + 10;
  }
  return result;
}

function drawLink(item, index, mode) {
  const colors = theme[mode];
  const [label, url, iconKey] = item;
  const icon = iconKey.startsWith('fa') ? fontAwesomeIcons[iconKey] : simpleIcons[iconKey];
  return `<rect x="1" y="1" width="288" height="88" rx="12" fill="${colors.bg}" stroke="${colors.border}" stroke-width="2"/>
    ${logo(icon, 24, 31, 25, colors.accent)}
    ${text(65, 50, label, 16, colors.text)}
    ${url ? '' : text(65, 68, 'not configured', 9, colors.secondary)}`;
}

function drawFooter(mode) {
  const colors = theme[mode];
  let result = text(40, 42, '$ git push origin main', 16, colors.text);
  const cellSize = 17;
  const gap = 5;
  const start = 40;
  for (let index = 0; index < 48; index++) {
    result += square(start + index * (cellSize + gap), 69, cellSize, palettes[mode][1 + index % 6], 'cell', index, index * 0.012);
  }
  return result + text(40, 125, 'Everything up-to-date', 14, colors.accent);
}

function renderReadme() {
  const card = (id, alt, width = '100%') => `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${id}-dark.svg"><img src="profile/cards/${id}-light.svg" width="${width}" alt="${escapeHtml(alt)}"></picture>`;
  const full = (id, alt) => `<p align="center">${card(id, alt)}</p>`;
  const pairs = (leftId, leftAlt, rightId, rightAlt) => `<table><tbody><tr><td width="49%">${card(leftId, leftAlt)}</td><td width="49%">${card(rightId, rightAlt)}</td></tr></tbody></table>`;
  let links = '<table><tbody><tr>';
  linkItems.forEach(([label, url], index) => {
    const picture = `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/link-${index + 1}-dark.svg"><img src="profile/cards/link-${index + 1}-light.svg" width="100%" alt="${escapeHtml(`${label} ${url ? 'link' : 'not configured'}`)}"></picture>`;
    links += `<td width="23%">${url ? `<a href="${escapeHtml(url)}">${picture}</a>` : picture}</td>`;
  });
  links += '</tr></tbody></table>';
  const projectCards = config.projects.map((project, index) => {
    const id = `project-${index + 1}`;
    return `<td width="49%"><a href="${escapeHtml(project.url)}"><picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${id}-dark.svg"><img src="profile/cards/${id}-light.svg" width="100%" alt="${escapeHtml(`${project.name}: ${project.description}`)}"></picture></a></td>`;
  });
  const projectTable = `<table><tbody><tr>${projectCards.slice(0, 2).join('')}</tr><tr>${projectCards.slice(2).join('')}</tr></tbody></table>`;
  return [
    full('header', `${config.name} — ${config.role} in ${config.location}`),
    full('about', 'About me shown as a git log graph'),
    full('stack', 'Tools and areas of practice'),
    pairs('stats', 'Commits, pull requests, issues, stars, repositories and followers', 'languages', 'Programming language byte-share grid and legend'),
    full('streak', 'One-year contribution calendar and streaks'),
    full('projects-heading', 'Selected repositories'),
    projectTable,
    '<p align="center"><strong>LINKS</strong></p>',
    links,
    full('footer', 'Git push terminal animation')
  ].join('\n\n');
}

function renderPreview() {
  const cardsByWidth = [
    ['header', 'about', 'stack'],
    ['stats', 'languages'],
    ['streak', 'projects-heading'],
    ['project-1', 'project-2', 'project-3', 'project-4'],
    ['link-1', 'link-2', 'link-3', 'link-4'],
    ['footer']
  ];
  const idToWidth = Object.fromEntries(cards.map((card) => [card.id, card.width]));
  const sections = cardsByWidth.map((row) => `<section class="row">${row.map((id) => {
    const width = idToWidth[id] === 630 ? 'half' : idToWidth[id] === 290 ? 'quarter' : 'full';
    const alt = id.startsWith('project-') ? escapeHtml(config.projects[Number(id.slice(-1)) - 1].name) : escapeHtml(id.replaceAll('-', ' '));
    return `<figure class="${width}"><figcaption>${alt}</figcaption><div class="preview-pair"><img src="cards/${id}-light.svg" alt="${alt} light theme"><img src="cards/${id}-dark.svg" alt="${alt} dark theme"></div></figure>`;
  }).join('')}</section>`).join('\n');
  return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(config.name)} profile cards preview</title>
<style>
  *{box-sizing:border-box}body{margin:0;padding:24px;background:#0d1117;color:#e6edf3;font:14px system-ui,sans-serif}
  main{max-width:1280px;margin:auto}h1{font-size:18px}p{color:#8b949e}
  .row{display:flex;flex-wrap:wrap;gap:12px;margin:12px 0;align-items:flex-start}
  figure{margin:0;min-width:0}figure.full{width:100%}figure.half{width:calc(50% - 6px)}figure.quarter{width:calc(25% - 9px)}
  figcaption{padding:7px 10px;color:#8b949e;font:12px ui-monospace,monospace;text-transform:uppercase}
  .preview-pair img{display:block;width:100%;height:auto;margin-bottom:8px}
  @media(max-width:720px){body{padding:12px}.row{display:block}figure.full,figure.half{width:100%;margin-bottom:12px}}
</style>
<main><h1>${escapeHtml(config.name)} · SVG card preview</h1><p>Both themes are shown in sequence at a 1280px README width; half-width cards retain their 630px dimensions.</p>${sections}</main></html>`;
}

function photoSquares(mode) {
  return photoSquaresCache[mode];
}

async function readPhotoGrid(mode) {
  const photoPath = resolve(root, config.photo);
  const { data, info } = await sharp(photoPath)
    .resize(40, 40, { fit: 'cover', position: 'attention' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const borderPixels = [];
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      if (x === 0 || y === 0 || x === 39 || y === 39) {
        const offset = (y * 40 + x) * info.channels;
        borderPixels.push([data[offset], data[offset + 1], data[offset + 2]]);
      }
    }
  }
  const background = [0, 1, 2].map((channel) => borderPixels.reduce((sum, pixel) => sum + pixel[channel], 0) / borderPixels.length);
  const squares = [];
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const offset = (y * 40 + x) * info.channels;
      const rgb = [data[offset], data[offset + 1], data[offset + 2]];
      const distance = Math.sqrt(rgb.reduce((sum, value, channel) => sum + (value - background[channel]) ** 2, 0));
      const luminance = (rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722) / 255;
      squares.push({ x, y, shade: distance < 38 ? 0 : 1 + Math.round((1 - luminance) * 5) });
    }
  }
  return squares;
}

function streakStats(days) {
  let longestDays = [];
  let run = [];
  for (const day of days) {
    if ((Number(day.contributionCount) || 0) > 0) {
      if (run.length && daysConsecutive(run.at(-1), day)) run.push(day);
      else run = [day];
      if (run.length > longestDays.length) longestDays = [...run];
    } else {
      run = [];
    }
  }
  let currentDays = [];
  for (let index = days.length - 1; index >= 0; index--) {
    if ((Number(days[index].contributionCount) || 0) <= 0) break;
    if (currentDays.length && !daysConsecutive(days[index], currentDays.at(-1))) break;
    currentDays.unshift(days[index]);
  }
  return {
    longest: longestDays.length,
    current: currentDays.length,
    longestDays,
    longestRange: dateRange(longestDays),
    currentRange: dateRange(currentDays)
  };
}

function daysConsecutive(left, right) {
  const next = new Date(`${left.date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10) === right.date;
}

function dateRange(days) {
  if (!days.length) return 'N/A';
  return days.length === 1 ? formatDate(days[0].date) : `${formatDate(days[0].date)} - ${formatDate(days.at(-1).date)}`;
}

function formatDate(value) {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).toUpperCase();
}

function languageShares(sizes) {
  const entries = Object.entries(sizes || {}).filter(([, size]) => Number(size) > 0).sort((a, b) => b[1] - a[1]);
  if (!entries.length) return [{ name: 'No language data', percent: 0 }];
  const total = entries.reduce((sum, [, size]) => sum + Number(size), 0);
  const exact = entries.map(([name, size]) => ({ name, exact: Number(size) * 100 / total }));
  const shares = exact.map((entry) => ({ name: entry.name, percent: Math.floor(entry.exact), remainder: entry.exact % 1 }));
  let remaining = 100 - shares.reduce((sum, entry) => sum + entry.percent, 0);
  for (const entry of [...shares].sort((a, b) => b.remainder - a.remainder).slice(0, remaining)) entry.percent++;
  return shares.filter((entry) => entry.percent > 0).sort((a, b) => b.percent - a.percent);
}

function stackIcon(label) {
  const mappings = {
    'Software Engineering': 'siGit',
    'Enterprise Development': 'siOpenjdk',
    'Full-Stack Development': 'siNodedotjs',
    'Backend Architecture': 'siSpring',
    'DevOps Engineering': 'siDocker',
    'Cloud Infrastructure': 'siGooglecloud',
    Cybersecurity: 'siOwasp',
    'Database Architecture': 'siPostgresql',
    'API Engineering': 'siPostman',
    'Distributed Systems': 'siApachekafka',
    'Game Development': 'siUnity',
    'Minecraft Server Infrastructure': 'siSpigotmc',
    'Plugin Development': 'siOpenjdk',
    'Web Development': 'siJavascript',
    'System Administration': 'siLinux',
    'Performance Optimization': 'siRedis'
  };
  const iconName = mappings[label];
  return iconName.startsWith('fa') ? fontAwesomeIcons[iconName] : simpleIcons[iconName];
}

function logo(icon, x, y, size, color) {
  const fontAwesome = icon?.icon;
  const path = icon?.path || fontAwesome?.[4];
  if (!path) throw new Error('A requested stack or social icon is not available.');
  const viewWidth = fontAwesome?.[0] || 24;
  const viewHeight = fontAwesome?.[1] || 24;
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 ${viewWidth} ${viewHeight}" aria-hidden="true"><path fill="${color}" d="${Array.isArray(path) ? path.join(' ') : path}"/></svg>`;
}

function languageColor(_language, fallback) {
  return fallback;
}

function sampleBadge(x, y, mode) {
  return `<rect x="${x}" y="${y}" width="112" height="23" rx="6" fill="${mix(theme[mode].bg, theme[mode].border, 0.6)}"/>
    ${text(x + 9, y + 16, 'SAMPLE DATA', 9, theme[mode].secondary)}`;
}

function square(x, y, size, color, animation = '', index = 0, delay = 0) {
  const animationClass = animation ? ` class="${animation}" style="--delay:${Number(delay).toFixed(3)}s"` : '';
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.max(1, Math.round(size * 0.16))}" fill="${color}"${animationClass}/>`;
}

function text(x, y, value, size, color, extra = '') {
  return `<text class="txt" x="${x}" y="${y}" font-size="${size}" fill="${color}" ${extra}>${escapeXml(value)}</text>`;
}

function wrapTextLines(value, x, y, maxWidth, fontSize, color) {
  const maxChars = Math.floor(maxWidth / (fontSize * 0.61));
  const lines = wrapWords(value, maxChars).slice(0, 2);
  return lines.map((line, index) => text(x, y + index * (fontSize + 6), line, fontSize, color)).join('');
}

function wrapWords(value, maxChars) {
  const words = String(value).split(/\s+/);
  const lines = [''];
  for (const word of words) {
    const current = lines.at(-1);
    if (current && `${current} ${word}`.length > maxChars) lines.push(word);
    else lines[lines.length - 1] = current ? `${current} ${word}` : word;
  }
  return lines;
}

function truncate(value, limit) {
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value;
}

function stableNumber(value) {
  let hash = 2166136261;
  for (const char of value) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return hash >>> 0;
}

function mix(a, b, amount) {
  const left = a.match(/[a-f\d]{2}/gi).map((part) => parseInt(part, 16));
  const right = b.match(/[a-f\d]{2}/gi).map((part) => parseInt(part, 16));
  return `#${left.map((value, index) => Math.round(value * (1 - amount) + right[index] * amount).toString(16).padStart(2, '0')).join('')}`;
}

function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;'
  })[character]);
}

function escapeHtml(value) {
  return escapeXml(value);
}
