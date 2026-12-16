'use strict';
// Generates contrib/levels/*.json (server/mapgen schema). Run: node contrib/packs/gen-levels.js
// The JSON files are the source of truth once generated; this script exists so the maze / geometry stay reproducible.
const fs = require('fs'), path = require('path');
const out = path.join(__dirname, '..', 'levels');
const S = 128;
const levels = [];
const lvl = (o) => levels.push(Object.assign({ skeleton: 'DD_Entryway_03', lighting: 'dynamic' }, o));
const cube = (x, y, scale, material) => ({ mesh: 'cube', pos: [x, y], scale, material: material || 'wood' });
const C = k => 64 + S * k; // cell centre

// 1. open field -------------------------------------------------------------
lvl({
  name: 'Open Field', id: 'FG_OpenField', objective: 'Hold the crystal in the open: enemies come from every side!',
  waves: { final: 10, FirstWaveBuildTime: 75, EnemyNumMultiplier: 0.9, GlobalTreasureChestNum: 5 },
  rooms: [{ center: [0, 0], size: [3072, 3072] }],
  playerStart: { pos: [C(2), C(2)], yaw: 0 }, crystal: { pos: [64, 64] },
  forge: { pos: [C(4), 64] }, chest: { pos: [C(-5), 64] },
  spawns: [{ pos: [-1472, -1472] }, { pos: [-1472, 1472] }, { pos: [1472, -1472] }, { pos: [1472, 1472] }],
  props: [cube(-704, -704, 0.5), cube(704, -704, 0.5), cube(-704, 704, 0.5), cube(704, 704, 0.5), cube(0, 960, 0.35, 'floor'), cube(0, -960, 0.35, 'floor')],
});

// 2. ring ---------------------------------------------------------------------
{
  const R = 1600;
  lvl({
    name: 'The Ring', id: 'FG_Ring', objective: 'Enemies circle the wall: close the gaps before they reach the heart!',
    waves: { final: 12, FirstWaveBuildTime: 70, EnemyNumMultiplier: 1.0 },
    rooms: [{ center: [0, 0], size: [1024, 1024] }],
    lanes: [
      { id: 'ring', width: 384, path: [[-R, -R], [R, -R], [R, R], [-R, R], [-R, -R]] },
      { id: 'spokeE', width: 384, path: [[64, 64], [R, 64]] }, { id: 'spokeW', width: 384, path: [[64, 64], [-R, 64]] },
      { id: 'spokeN', width: 384, path: [[64, 64], [64, R]] }, { id: 'spokeS', width: 384, path: [[64, 64], [64, -R]] },
    ],
    playerStart: { pos: [-192, 64], yaw: 0 }, crystal: { pos: [64, 64] },
    spawns: [{ pos: [-R, -R] }, { pos: [R, R] }, { pos: [R, -R] }, { pos: [-R, R] }],
    props: [cube(320, 320, 0.4), cube(-192, -320, 0.4), cube(320, -320, 0.4, 'floor'), cube(-192, 320, 0.4, 'floor')],
  });
}

// 3. crossroads ---------------------------------------------------------------
lvl({
  name: 'Four Roads', id: 'FG_FourRoads', objective: 'Four roads, one crystal. Watch every gate!',
  waves: { final: 10, FirstWaveBuildTime: 80, EnemyNumMultiplier: 1.0, GlobalTreasureChestNum: 4 },
  rooms: [{ center: [0, 0], size: [1280, 1280] },
    { center: [-2688, 0], size: [768, 768] }, { center: [2688, 0], size: [768, 768] }, { center: [0, 2688], size: [768, 768] }, { center: [0, -2688], size: [768, 768] }],
  lanes: [
    { id: 'west', width: 384, path: [[-2688, 64], [64, 64]] }, { id: 'east', width: 384, path: [[64, 64], [2688, 64]] },
    { id: 'north', width: 384, path: [[64, 64], [64, 2688]] }, { id: 'south', width: 384, path: [[64, -2688], [64, 64]] },
  ],
  playerStart: { pos: [-320, -320], yaw: 0 }, crystal: { pos: [64, 64] }, forge: { pos: [320, -320] }, chest: { pos: [-320, 320] },
  spawns: [{ pos: [-2816, 64], lane: 'west' }, { pos: [2816, 64], lane: 'east' }, { pos: [64, 2816], lane: 'north' }, { pos: [64, -2816], lane: 'south' }],
  props: [cube(-192, 192, 0.35), cube(320, 320, 0.35), cube(320, -192, 0.35, 'floor'), cube(-192, -192, 0.35, 'floor')],
});

// 4. maze ---------------------------------------------------------------------
{
  let seed = 424242; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const N = 7, P = 4 * S, half = (N * P) / 2; // pitch 4 cells: 3 cell rooms + 1 cell gaps
  const rx = i => -half + i * P + 1.5 * S;          // room covers cells [i*4 .. i*4+2]
  const vis = Array.from({ length: N }, () => Array(N).fill(false)), links = [];
  const stack = [[0, 0]]; vis[0][0] = true;
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(d => [x + d[0], y + d[1]]).filter(([a, b]) => a >= 0 && b >= 0 && a < N && b < N && !vis[a][b]);
    if (!nb.length) { stack.pop(); continue; }
    const [a, b] = nb[Math.floor(rnd() * nb.length)]; vis[a][b] = true; links.push([x, y, a, b]); stack.push([a, b]);
  }
  const have = new Set(links.map(l => l.join()).concat(links.map(l => [l[2], l[3], l[0], l[1]].join())));
  let extra = 0; // knock out a few walls for loops
  for (let t = 0; t < 400 && extra < 7; t++) {
    const x = Math.floor(rnd() * (N - 1)), y = Math.floor(rnd() * N), horiz = rnd() < 0.5;
    const l = horiz ? [x, y, x + 1, y] : [y, x, y, x + 1];
    if (!have.has(l.join())) { have.add(l.join()); links.push(l); extra++; }
  }
  const rooms = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) rooms.push({ center: [rx(i), rx(j)], size: [3 * S, 3 * S] });
  for (const [a, b, c, d] of links) {
    if (a !== c) rooms.push({ center: [(rx(a) + rx(c)) / 2, rx(b)], size: [S, 3 * S] });
    else rooms.push({ center: [rx(a), (rx(b) + rx(d)) / 2], size: [3 * S, S] });
  }
  const m = (N - 1) / 2;
  lvl({
    name: 'Stone Labyrinth', id: 'FG_Labyrinth', objective: 'Wind your way through the maze. The enemy will too!',
    waves: { final: 10, FirstWaveBuildTime: 90, EnemyNumMultiplier: 0.8, WaveIntervalMultiplier: 1.2 },
    rooms, playerStart: { pos: [rx(m) - S, rx(m) - S], yaw: 0 }, crystal: { pos: [rx(m), rx(m)] },
    spawns: [{ pos: [rx(0), rx(0)] }, { pos: [rx(N - 1), rx(N - 1)] }],
    props: [],
  });
}

// 5. boss arena ---------------------------------------------------------------
{
  // 30x30 cell arena (3840) with an 8x8 raised platform (z 32, within the 40-unit step limit) in the middle. Floor is four rectangles around it.
  const H = 1920, P = 512; // platform half size 512 (8 cells) -> edges +-512
  lvl({
    name: 'Champions Pit', id: 'FG_Pit', objective: 'Hold the dais! A great beast walks the pit.',
    waves: { final: 15, FirstWaveBuildTime: 90, EnemyNumMultiplier: 0.7, EnemyDifficultyIncreasePerWave: 0.3, GlobalTreasureChestNum: 6 },
    rooms: [
      { center: [0, (H + P) / 2], size: [2 * H, H - P] }, { center: [0, -(H + P) / 2], size: [2 * H, H - P] },
      { center: [-(H + P) / 2, 0], size: [H - P, 2 * P] }, { center: [(H + P) / 2, 0], size: [H - P, 2 * P] },
      { center: [0, 0], size: [2 * P, 2 * P], z: 32, material: 'plain' },
      { center: [0, 2432], size: [768, 1024] }, { center: [0, -2432], size: [768, 1024] },
    ],
    playerStart: { pos: [-192, 64], yaw: 0 }, crystal: { pos: [64, 64] }, forge: { pos: [320, 64] }, chest: { pos: [-320, 320] },
    spawns: [{ pos: [64, 2688] }, { pos: [64, -2688] }],
    props: [cube(-1408, 1408, 0.6, 'floor'), cube(1408, 1408, 0.6, 'floor'), cube(-1408, -1408, 0.6, 'floor'), cube(1408, -1408, 0.6, 'floor'), cube(-704, 64, 0.3), cube(832, 64, 0.3)],
  });
}

// 6. snail spiral -------------------------------------------------------------
lvl({
  name: 'Snail Shell', id: 'FG_Snail', objective: 'The shell winds inward. Every turn is a chance to defend!',
  waves: { final: 12, FirstWaveBuildTime: 80, EnemyNumMultiplier: 0.9, BuildTimeDecreasePerWave: 0.95 },
  lanes: [{ id: 'shell', width: 384, path: [
    [-1600, -1600], [1600, -1600], [1600, 1600], [-1600, 1600], [-1600, -832], [832, -832], [832, 832], [-832, 832], [-832, -64], [64, -64], [64, 64]] }],
  rooms: [{ center: [0, 0], size: [512, 512] }],
  playerStart: { pos: [-192, 64], yaw: 0 }, crystal: { pos: [64, 64] },
  spawns: [{ pos: [-1600, -1600] }, { pos: [-1600, 1600] }],
  props: [cube(-64, 192, 0.3)],
});

// 7. figure eight -------------------------------------------------------------
{
  const A = 1088, B = 1600; // two loops sharing the crossing at the origin
  lvl({
    name: 'Figure Eight', id: 'FG_Infinity', objective: 'Two loops meet at the crystal. Which way will they come?',
    waves: { final: 10, FirstWaveBuildTime: 75, EnemyNumMultiplier: 1.0 },
    rooms: [{ center: [0, 0], size: [768, 768] }],
    lanes: [
      { id: 'left', width: 384, path: [[64, 64], [-1600, 64], [-1600, 1600], [-3136, 1600], [-3136, -1472], [-1600, -1472], [-1600, 64], [64, 64]] },
      { id: 'right', width: 384, path: [[64, 64], [1600, 64], [1600, -1472], [3136, -1472], [3136, 1600], [1600, 1600], [1600, 64], [64, 64]] },
    ],
    playerStart: { pos: [-192, -192], yaw: 0 }, crystal: { pos: [64, 64] },
    spawns: [{ pos: [-3136, 1600] }, { pos: [3136, -1472] }],
    props: [cube(256, 256, 0.3), cube(-128, -128, 0.3, 'floor')],
  });
}

// 8. archipelago --------------------------------------------------------------
lvl({
  name: 'Archipelago', id: 'FG_Archipelago', objective: 'Islands joined by narrow bridges: hold the middle one!',
  waves: { final: 12, FirstWaveBuildTime: 80, EnemyNumMultiplier: 0.85, GlobalTreasureChestNum: 5 },
  rooms: [{ center: [0, 0], size: [1280, 1280], material: 'floor' },
    { center: [-2304, 1792], size: [896, 896], material: 'wood' }, { center: [2304, 1792], size: [896, 896], material: 'wood' },
    { center: [-2304, -1792], size: [896, 896], material: 'wood' }, { center: [2304, -1792], size: [896, 896], material: 'wood' }],
  lanes: [
    { id: 'bridgeNW', width: 256, path: [[-2304, 1792], [-640, 1792], [-640, 640]], material: 'wood' },
    { id: 'bridgeNE', width: 256, path: [[2304, 1792], [640, 1792], [640, 640]], material: 'wood' },
    { id: 'bridgeSW', width: 256, path: [[-2304, -1792], [-640, -1792], [-640, -640]], material: 'wood' },
    { id: 'bridgeSE', width: 256, path: [[2304, -1792], [640, -1792], [640, -640]], material: 'wood' },
    { id: 'shoreW', width: 256, path: [[-2304, 1792], [-2304, -1792]], material: 'wood' },
  ],
  playerStart: { pos: [-192, 64], yaw: 0 }, crystal: { pos: [64, 64] },
  spawns: [{ pos: [-2304, 1792] }, { pos: [2304, 1792] }, { pos: [-2304, -1792] }, { pos: [2304, -1792] }],
  props: [cube(320, 320, 0.4), cube(-320, -320, 0.4, 'floor')],
});

// 9. gauntlet -----------------------------------------------------------------
lvl({
  name: 'The Gauntlet', id: 'FG_Gauntlet', objective: 'One long road, three killing rooms. Make every tower count!',
  waves: { final: 14, FirstWaveBuildTime: 60, EnemyNumMultiplier: 1.1, WaveIntervalMultiplier: 0.9 },
  rooms: [{ center: [-4096, 0], size: [768, 768] }, { center: [-2432, 0], size: [1024, 1280] }, { center: [-256, 0], size: [1280, 1280] },
    { center: [2048, 0], size: [1280, 1280] }, { center: [4096, 0], size: [1024, 1024] }],
  lanes: [{ id: 'road', width: 384, path: [[-4096, 64], [4096, 64]] }],
  playerStart: { pos: [3584, 64], yaw: 180 }, crystal: { pos: [4288, 64] }, forge: { pos: [3776, 320] }, chest: { pos: [3776, -192] },
  spawns: [{ pos: [-4160, 64] }],
  props: [cube(-2432, 448, 0.4), cube(-2432, -320, 0.4), cube(-256, 448, 0.4, 'floor'), cube(-256, -320, 0.4, 'floor'), cube(2048, 448, 0.4), cube(2048, -320, 0.4)],
});

// 10. tiny duel ---------------------------------------------------------------
lvl({
  name: 'Duelling Circle', id: 'FG_Duel', objective: 'A tiny ring and no room to run. Fight!',
  waves: { final: 8, FirstWaveBuildTime: 45, EnemyNumMultiplier: 0.6, GlobalTreasureChestNum: 2 },
  rooms: [{ center: [0, 0], size: [1280, 1280], material: 'floor' }],
  playerStart: { pos: [-320, 64], yaw: 0 }, crystal: { pos: [320, 64] }, forge: { pos: [64, 448] }, chest: { pos: [64, -320] },
  spawns: [{ pos: [-512, -512] }, { pos: [-512, 576] }],
  props: [cube(-64, 64, 0.3)],
});

fs.mkdirSync(out, { recursive: true });
for (const l of levels) fs.writeFileSync(path.join(out, l.id.replace(/^FG_/, '').toLowerCase() + '.json'), JSON.stringify(l, null, 1) + '\n');
console.log('wrote', levels.length, 'levels to', out);
