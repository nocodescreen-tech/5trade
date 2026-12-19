'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const COMMITS = 'https://api.github.com/repos/nocodescreen-tech/5trade/commits?sha=main&per_page=30';
const EXACT = /^[0-9a-f]{40}$/;
const MAX_FILES = 5000;
const MAX_BYTES = 80 * 1024 * 1024;
// Hostless/Railpack embeds these generated root entries outside the Git source.
// The real api/package-lock.json is tracked and remains part of verification.
const RAILPACK_ROOT_FILES = new Set(['package-lock.json', 'railpack-info.json', 'railpack-plan.json']);
function gitObject(type, bytes) {
  return createHash('sha1').update(type + ' ' + bytes.length + '\0').update(bytes).digest();
}

// Hash the unmodified source with Git's ordinary tree format. Ignore only
// build infrastructure not in this repository, not different source bytes.
function sourceTree(root) {
  let files = 0, size = 0;
  function walk(dir, depth) {
    if (depth > 30) throw new Error('source depth exceeds bound');
    const parts = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = entry.name;
      if (name === 'node_modules' && entry.isDirectory()) continue;
      if (depth === 0 && (name === '.git' || name === 'build-meta.json')) continue;
      if (depth === 0 && ((name === '.cache' && entry.isDirectory()) || (RAILPACK_ROOT_FILES.has(name) && entry.isFile()))) continue;
      if (/^\.env(?:\.|$)/.test(name) && !/^\.env\.(?:deploy\.)?example$/.test(name)) {
        throw new Error('non-source environment file in build context');
      }
      const abs = path.join(dir, name);
      let mode, oid;
      if (entry.isDirectory()) {
        mode = '40000';
        oid = walk(abs, depth + 1);
        if (!oid) continue;
      } else if (entry.isFile()) {
        const st = fs.statSync(abs);
        if (++files > MAX_FILES || (size += st.size) > MAX_BYTES) throw new Error('source exceeds bound');
        mode = (st.mode & 0o100) ? '100755' : '100644';
        oid = gitObject('blob', fs.readFileSync(abs));
      } else {
        throw new Error('unsupported entry in build context');
      }
      parts.push({ key: Buffer.from(name + (mode === '40000' ? '/' : '')), bytes: Buffer.concat([Buffer.from(mode + ' ' + name + '\0'), oid]) });
    }
    parts.sort((a,b) => Buffer.compare(a.key,b.key));
    return parts.length ? gitObject('tree', Buffer.concat(parts.map(x=>x.bytes))) : null;
  }
  if (!fs.existsSync(path.join(root, 'source-revision.txt'))) return null;
  return walk(root, 0)?.toString('hex') || null;
}

async function resolveHostlessSource({ rootDir, fetchImpl = fetch } = {}) {
  const tree = sourceTree(rootDir);
  if (!tree) return null;
  const response = await fetchImpl(COMMITS, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': '5trade-build-provenance' },
    redirect: 'error',
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) return null;
  const result = await response.json();
  if (!Array.isArray(result) || result.length > 30) return null;
  // Hostless production deploys main. GitHub's list also includes PR-side
  // commits; a merge commit normally has the same tree as its PR head.
  // Only follow main's first parents, and refuse ambiguous releases there.
  const bySha=new Map(result.filter(x=>EXACT.test(x?.sha || '')).map(x=>[x.sha,x]));
  const visited=new Set(),matches=[];
  for (let current=bySha.get(result[0]?.sha); current && !visited.has(current.sha); current=bySha.get(current.parents?.[0]?.sha)) {
    visited.add(current.sha);
    if (current.commit?.tree?.sha===tree) matches.push(current.sha);
  }
  return matches.length === 1 ? { commitSha: matches[0], tree } : null;
}
module.exports = { sourceTree, resolveHostlessSource };
