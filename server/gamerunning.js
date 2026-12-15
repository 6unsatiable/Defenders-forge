'use strict';
// Same check server.js uses, for scripts that run without the server (server/sync-saves.js).
// Either build counts: both are called DunDefGame.exe. Tests against a copied tree set
// DD_GAME and DD_IGNORE_RUNNING_GAME=1 so a real game that happens to be open does not matter.
const { execSync } = require('child_process');

module.exports = function gameRunning() {
  if (process.env.DD_GAME && process.env.DD_FAKE_RUNNING === '1') return true; // tests of the refusal path
  if (process.env.DD_GAME && process.env.DD_IGNORE_RUNNING_GAME === '1') return false;
  try {
    const out = process.platform === 'win32' ? execSync('tasklist /fo csv /nh', { encoding: 'utf8' }) : execSync('ps -A -o comm=,args=', { encoding: 'utf8', maxBuffer: 1 << 24 });
    return /DunDefGame|DungeonDefenders/i.test(out);
  } catch { return false; }
};
