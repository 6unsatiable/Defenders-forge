'use strict';
// Unpacks the same game file repeatedly. A healthy PC gets identical results every time.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { decompress } = require('./upk');

const file = path.resolve(__dirname, '..', '..', 'UDKGame', 'CookedPCConsole', 'Startup_INT.upk');
const source = fs.readFileSync(file);
const ROUNDS = 10;
let first = null, bad = 0;
for (let i = 1; i <= ROUNDS; i++) {
  let result;
  try { result = crypto.createHash('sha1').update(decompress(source)).digest('hex'); }
  catch (e) { result = 'error: ' + e.message; }
  first ||= result;
  const ok = result === first && !result.startsWith('error');
  if (!ok) bad++;
  console.log(`Round ${i} of ${ROUNDS}: ${ok ? 'same' : 'DIFFERENT'}`);
}
console.log(bad
  ? `\nFAILED: ${bad} of ${ROUNDS} rounds were wrong. This PC is corrupting data in memory.`
  : '\nPassed this time. That does not prove the memory is good; run a full memory test too.');
