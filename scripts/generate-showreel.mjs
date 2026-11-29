import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { writeShowreelMusic } from './showreel-music.mjs';

const { values } = parseArgs({ options: {
  browser: { type: 'string', default: '/usr/bin/google-chrome' },
  puppeteer: { type: 'string' },
} });

const require = createRequire(import.meta.url);
const puppeteer = require(values.puppeteer ? resolve(values.puppeteer) : 'puppeteer-core');
const root = fileURLToPath(new URL('../', import.meta.url));
const destination = join(root, 'assets/evidence/showreel');
const scratch = mkdtempSync(join(tmpdir(), 'quantquer-showreel-'));
const css = readFileSync(new URL('./generate-showreel.css', import.meta.url), 'utf8');
const imageTypes = { '.png': 'png', '.webp': 'webp' };
const escape = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));

function image(path, alt, className = '') {
  const data = readFileSync(join(root, 'assets', path)).toString('base64');
  const src = `data:image/${imageTypes[extname(path)]};base64,${data}`;
  return `<img src="${src}" alt="${escape(alt)}" class="${escape(className)}">`;
}

const brand = `<span class="brand">${image('logo-mark.png', '')}Quantquer</span>`;

function frame(title, content, source) {
  return `<main><header><h1>${escape(title)}</h1>${brand}</header>
    ${content}<p class="source">${escape(source)}</p></main>`;
}

function vision() {
  const views = [
    ['hallway-input.webp', 'Before', 'A hallway photograph with an illustrated foreground person'],
    ['hallway-migan.webp', 'After', 'Actual MI-GAN inpainting output on the same photograph'],
  ];
  return frame('Image restoration', `<div class="vision-grid">${views.map(([file, label, alt]) => `<figure>
    ${image('evidence/vision/' + file, alt)}<figcaption>${label}</figcaption>
  </figure>`).join('')}</div>`, 'MI-GAN on desktop CPU · Controlled still image · Photo by Daderot');
}

async function captureWorkcell(page) {
  const route = '/en/labs/demos/robot-workcell/';
  const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript' };
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path !== route && !path.startsWith('/assets/')) return response.writeHead(404).end();
    const file = resolve(root, '.' + (path === route ? path + 'index.html' : path));
    if (path !== route && !file.startsWith(resolve(root, 'assets') + '/')) return response.writeHead(404).end();
    try {
      const body = readFileSync(file);
      response.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' });
      return response.end(body);
    } catch {
      return response.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    await page.setRequestInterception(true);
    page.on('request', request => request.url().startsWith(origin + '/') ? request.continue() : request.abort());
    await page.goto(origin + route, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('#demo-layout:enabled') !== null, { timeout: 8000 });
    const captures = [];
    for (const layout of ['direct', 'bypass']) {
      await page.select('#demo-layout', layout);
      captures.push(await page.evaluate(() => {
        const diagram = document.querySelector('.engineering-demo-plan').cloneNode(true);
        diagram.setAttribute('viewBox', '54 66 354 191');
        return {
          diagram: diagram.outerHTML,
          layout: document.querySelector('#engineering-demo-workcell-selected').textContent,
          collision: Boolean(diagram.querySelector('.is-collision')),
        };
      }));
    }
    if (!captures[0].collision || captures[1].collision) throw new Error('The two workcell routes must show their expected clearance results.');
    return captures;
  } finally {
    await page.close();
    await new Promise(resolve => server.close(resolve));
  }
}

function workcell(capture) {
  return frame('Robot workcell design', `<div class="workcell-shot">
    ${capture.diagram}
    <div class="workcell-result">
      <p>${escape(capture.layout)}</p>
      <strong class="${capture.collision ? 'warning' : ''}">${capture.collision ? 'Clearance check fails' : 'Detour clears obstacle'}</strong>
    </div>
  </div>`, 'Interactive concept demo · Synthetic factory floor');
}

function trace() {
  const record = JSON.parse(readFileSync(join(root, 'assets/evidence/gpu/trace.json'), 'utf8'));
  const job = name => {
    const row = record.jobs.find(entry => entry.id === name);
    if (!row || row.exitCode !== 0) throw new Error(`No successful trace entry for ${name}.`);
    const times = [row.submitted, row.started, row.finished];
    if (times.some(value => !Number.isFinite(value) || value < 0) || times[0] > times[1] || times[1] > times[2]) {
      throw new Error(`Invalid trace interval for ${name}.`);
    }
    return { name, times };
  };
  return ['GPU A', 'GPU B', 'CPU C'].map(job);
}

function gpu(jobs, duration) {
  const interval = (start, end) => `--start:${100 * start / duration}%;--duration:${100 * (end - start) / duration}%`;
  const rows = jobs.map(job => {
    const [submit, start, end] = job.times;
    return `<span class="queue-name">${escape(job.name)}</span><div class="queue-track"><div class="queue-fill">
      ${start > submit ? `<span class="waiting" style="${interval(submit, start)}" aria-hidden="true"></span>` : ''}
      <span class="${job.name === 'CPU C' ? 'cpu' : ''}" style="${interval(start, end)}" aria-hidden="true"></span></div></div>`;
  });
  const second = jobs.find(job => job.name === 'GPU B');
  return frame('Two jobs, one GPU', `<div class="gpu-shot">
    <div class="queue-status"><strong id="queue-state">GPU B waits</strong><span id="trace-time">0.0 s</span></div>
    <div class="queue" data-admitted="${second.times[1]}" data-finished="${second.times[2]}">${rows.join('')}</div>
  </div>`, 'Recorded scheduler run · Playback sped up');
}

function updateTrace(progress, duration) {
  const queue = document.querySelector('.queue');
  const playback = Math.min(progress / .92, 1);
  const time = playback * duration;
  queue.style.setProperty('--progress', `${playback * 100}%`);
  document.getElementById('trace-time').textContent = `${time.toFixed(1)} s`;
  const label = document.getElementById('queue-state');
  const admitted = time >= Number(queue.dataset.admitted);
  const finished = time >= Number(queue.dataset.finished);
  label.classList.toggle('warning', !admitted);
  label.textContent = finished ? 'Both GPU jobs complete' : admitted ? 'GPU B gets the slot' : 'GPU B waits for the slot';
}

function close() {
  return `<main class="close">${image('logo-full-light.png', 'Quantquer')}
    <h1>Discuss your<br><span>engineering project.</span></h1>
    <p>Bring a model, device or dataset.</p>
  </main>`;
}

function cues(scenes, locale) {
  const stamp = seconds => `00:${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.000`;
  let start = 0;
  const lines = scenes.map(scene => {
    const caption = `${stamp(start)} --> ${stamp(start + scene.duration)} line:4% align:center\n${scene[locale]}`;
    start += scene.duration;
    return caption;
  });
  return `WEBVTT\n\n${lines.join('\n\n')}\n`;
}

function ffmpeg(...args) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
}

const videoSettings = ['-an', '-c:v', 'libx264', '-tune', 'stillimage', '-crf', '20', '-pix_fmt', 'yuv420p', '-threads', '2'];

async function renderFrames(scenes, page) {
  const clips = [];
  for (const [index, scene] of scenes.entries()) {
    await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><style>${css}</style>${scene.data}</html>`);
    await page.evaluate(() => Promise.all([document.fonts.ready, ...Array.from(document.images, image => image.decode())]));
    const clip = join(scratch, `scene-${index}.mp4`);
    if (scene.motion) {
      const fps = 10;
      const frames = scene.duration * fps;
      for (let frame = 0; frame < frames; frame++) {
        await page.evaluate(scene.motion, frame / (frames - 1), scene.traceDuration);
        await page.screenshot({ path: join(scratch, `frame-${index}-${String(frame).padStart(3, '0')}.png`) });
      }
      ffmpeg('-framerate', String(fps), '-i', join(scratch, `frame-${index}-%03d.png`), '-vf', 'fps=24', ...videoSettings, clip);
    } else {
      const png = join(scratch, `scene-${index}.png`);
      await page.screenshot({ path: png });
      ffmpeg('-loop', '1', '-framerate', '24', '-i', png, '-t', String(scene.duration), ...videoSettings, clip);
    }
    clips.push(clip);
  }
  return clips;
}

function assemble(clips, destination) {
  const list = destination + '.txt';
  writeFileSync(list, clips.map(path => `file '${path}'`).join('\n') + '\n');
  ffmpeg('-f', 'concat', '-safe', '0', '-i', list, '-map_metadata', '-1', '-c', 'copy', '-movflags', '+faststart', destination);
}

function addMusic(picture, soundtrack, settings, output) {
  ffmpeg('-i', picture, '-i', soundtrack, '-map', '0:v:0', '-map', '1:a:0', '-map_metadata', '-1', ...settings, output);
}

const mp4Settings = ['-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart'];

let browser;
try {
  browser = await puppeteer.launch({ executablePath: values.browser, headless: true,
    userDataDir: join(scratch, 'profile'),
    args: ['--no-sandbox', '--disable-background-networking'] });
  const sourcePage = await browser.newPage();
  const layouts = await captureWorkcell(sourcePage);
  const jobs = trace();
  const traceDuration = Math.ceil(Math.max(...jobs.map(job => job.times[2])));
  const scenes = [
    { duration: 7, data: vision(), en: 'MI-GAN inpainting on a desktop CPU.', zh: 'MI-GAN 在桌面 CPU 上的修補結果。' },
    { duration: 9, data: gpu(jobs, traceDuration), motion: updateTrace, traceDuration, en: 'Recorded run. GPU B starts after GPU A finishes.', zh: '受控實跑。GPU B 等 GPU A 結束後接棒。' },
    { duration: 4, data: workcell(layouts[0]), en: 'Concept demo. The direct route fails clearance.', zh: '概念示範。直行路線未通過淨距檢查。' },
    { duration: 5, data: workcell(layouts[1]), en: 'Concept demo. The detour clears the obstacle.', zh: '概念示範。切換配置，路線改為繞行。' },
    { duration: 5, data: close(), en: 'Bring a model, device or dataset to your first discussion.', zh: '帶上你的模型、設備或資料，討論可行性。' },
  ];
  const outputPage = await browser.newPage();
  await outputPage.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  const clips = await renderFrames(scenes, outputPage);
  const mp4 = join(scratch, 'quantquer-technical-showreel.mp4');
  const webm = join(scratch, 'quantquer-technical-showreel.webm');
  const poster = join(scratch, 'poster.webp');
  const short = join(scratch, 'quantquer-technical-showreel-short.mp4');
  const picture = join(scratch, 'showreel-picture.mp4');
  const soundtrack = join(scratch, 'showreel-music.wav');
  assemble(clips, picture);
  writeShowreelMusic(soundtrack, scenes.map(scene => scene.duration));
  addMusic(picture, soundtrack, mp4Settings, mp4);
  addMusic(picture, soundtrack, ['-c:v', 'libvpx-vp9', '-deadline', 'good', '-cpu-used', '5',
    '-threads', '2', '-crf', '32', '-b:v', '0', '-c:a', 'libopus', '-b:a', '96k'], webm);
  ffmpeg('-i', join(scratch, 'scene-0.png'), '-frames:v', '1', '-vf', 'scale=1280:720', '-c:v', 'libwebp', '-quality', '83', poster);
  const shortTimeline = [4, 7, 2, 4, 3].map((duration, scene) => ({ ...scenes[scene], duration, scene }));
  const shortClips = shortTimeline.map(({ scene, duration }, shortIndex) => {
    const clip = join(scratch, `short-${shortIndex}.mp4`);
    ffmpeg('-i', clips[scene], '-t', String(duration), ...videoSettings, clip);
    return clip;
  });
  const shortPicture = join(scratch, 'short-picture.mp4');
  const shortMusic = join(scratch, 'short-music.wav');
  assemble(shortClips, shortPicture);
  writeShowreelMusic(shortMusic, shortTimeline.map(scene => scene.duration));
  addMusic(shortPicture, shortMusic, mp4Settings, short);
  mkdirSync(destination, { recursive: true });
  for (const name of ['quantquer-technical-showreel.mp4', 'quantquer-technical-showreel.webm', 'quantquer-technical-showreel-short.mp4', 'poster.webp']) {
    copyFileSync(join(scratch, name), join(destination, name));
  }
  for (const locale of ['zh', 'en']) {
    writeFileSync(join(destination, `captions-${locale}.vtt`), cues(scenes, locale));
    writeFileSync(join(destination, `captions-short-${locale}.vtt`), cues(shortTimeline, locale));
  }
  console.log(`Generated a ${scenes.reduce((sum, scene) => sum + scene.duration, 0)} second bilingual-captioned showreel.`);
} finally {
  await browser?.close();
  rmSync(scratch, { recursive: true, force: true });
}
