'use strict';
// Scan Kismet variable objects for references to level actors.
// Returns {refs:Set of actor refs referenced, lists:[{ref, notes:[...]}]} (lists = SeqVar_ObjectList whose members are all Note actors = enemy spawn lists).
function scanKismet(pkg, actorSet) {
  const refs = new Set(), lists = [];
  const cn = r => pkg.nameOf(pkg.exports[r - 1].cls);
  pkg.exports.forEach((e, k) => {
    if (!e.cls) return;
    const c = pkg.nameOf(e.cls);
    if (!/^(SeqVar_|DunDef_SeqVar_)/.test(c) || e.size > 4096) return;
    const o = pkg.parseObj(k + 1); if (!o) return;
    for (const q of o.props) {
      if (q.type === 'ObjectProperty') { const v = q.raw.readInt32LE(0); if (actorSet.has(v)) refs.add(v); }
      else if (q.type === 'ArrayProperty' && q.raw.length >= 8) {
        const cnt = q.raw.readInt32LE(0);
        if (cnt * 4 + 4 !== q.raw.length) continue;
        const rs = []; for (let j = 0; j < cnt; j++) rs.push(q.raw.readInt32LE(4 + 4 * j));
        if (rs.every(v => actorSet.has(v))) {
          rs.forEach(v => refs.add(v));
          if (c === 'SeqVar_ObjectList' && rs.length && rs.every(v => /^(Note|DunDefCustomNode)$/.test(cn(v)))) lists.push({ ref: k + 1, notes: rs });
        }
      }
    }
  });
  lists.sort((a, b) => a.ref - b.ref);
  return { refs, lists };
}
module.exports = { scanKismet };
