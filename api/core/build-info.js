'use strict';
/**
 * 5TRADE PRO V2.0 — Métadonnées de build / déploiement (traçabilité SHA).
 * Résolution sans sous-processus :
 *   1. Fichier build-meta.json généré avec le code effectivement construit
 *   2. Checkout Git ou révision développée par git archive / export-subst
 *   3. Variable de plateforme, en dernier recours
 */
const fs = require('node:fs');
const path = require('node:path');

const SHA_ENV_KEYS = [
  'GIT_SHA',
  'HOSTLESS_GIT_COMMIT',
  'HOSTLESS_COMMIT_SHA',
  'HOSTLESS_SHA',
  'COMMIT_SHA',
  'GITHUB_SHA',
  'RENDER_GIT_COMMIT',
  'RAILWAY_GIT_COMMIT_SHA',
  'SOURCE_VERSION'
];

function cleanSha(value) {
  const s = String(value || '').trim();
  return /^[0-9a-f]{40}$/i.test(s) ? s.toLowerCase() : null;
}

function resolveGitDir(rootDir) {
  const dotGit = path.join(rootDir, '.git');
  if (!fs.existsSync(dotGit)) return null;
  const st = fs.statSync(dotGit);
  if (st.isDirectory()) return dotGit;
  if (st.isFile()) {
    const content = fs.readFileSync(dotGit, 'utf8');
    const m = content.match(/^gitdir:\s*(.+)\s*$/m);
    if (m) return path.resolve(rootDir, m[1].trim());
  }
  return null;
}

function readGitSha(rootDir) {
  try {
    const gitDir = resolveGitDir(rootDir);
    if (!gitDir) return null;
    const headPath = path.join(gitDir, 'HEAD');
    if (!fs.existsSync(headPath)) return null;
    const head = fs.readFileSync(headPath, 'utf8').trim();
    const direct = cleanSha(head);
    if (direct) return direct;
    const refMatch = head.match(/^ref:\s*(.+)$/);
    if (!refMatch) return null;
    const ref = refMatch[1].trim();
    const commonDirFile = path.join(gitDir, 'commondir');
    const baseDir = fs.existsSync(commonDirFile)
      ? path.resolve(gitDir, fs.readFileSync(commonDirFile, 'utf8').trim())
      : gitDir;
    const refPath = path.join(baseDir, ref);
    if (fs.existsSync(refPath)) {
      return cleanSha(fs.readFileSync(refPath, 'utf8'));
    }
    const packedPath = path.join(baseDir, 'packed-refs');
    if (fs.existsSync(packedPath)) {
      const lines = fs.readFileSync(packedPath, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        if (!line || line.startsWith('#') || line.startsWith('^')) continue;
        const [sha, name] = line.split(/\s+/);
        if (name === ref) return cleanSha(sha);
      }
    }
  } catch { /* lecture optionnelle */ }
  return null;
}

function readBuildMeta(rootDir) {
  try {
    const metaPath = path.join(rootDir, 'build-meta.json');
    if (!fs.existsSync(metaPath)) return null;
    const raw = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    const commitSha = cleanSha(raw?.commitSha);
    if (!commitSha) return null;
    return {
      commitSha,
      builtAt: typeof raw?.builtAt === 'string' && raw.builtAt ? raw.builtAt : null
    };
  } catch {
    return null;
  }
}

function readSourceRevision(rootDir) {
  try {
    // GitHub remet le commit complet dans les exports qui appliquent
    // export-subst. Un checkout ordinaire garde le marqueur non résolu.
    return cleanSha(fs.readFileSync(path.join(rootDir, 'source-revision.txt'), 'utf8'));
  } catch {
    return null;
  }
}

function getBuildInfo({ env = process.env, rootDir = path.resolve(__dirname, '../..'), includeBuildMeta = true } = {}) {
  const meta = includeBuildMeta ? readBuildMeta(rootDir) : null;
  if (meta) {
    return {
      commitSha: meta.commitSha,
      shortSha: meta.commitSha.slice(0, 7),
      source: 'build-meta',
      builtAt: meta.builtAt
    };
  }

  const gitSha = readGitSha(rootDir);
  if (gitSha) {
    return { commitSha: gitSha, shortSha: gitSha.slice(0, 7), source: 'git', builtAt: null };
  }

  const archiveSha = readSourceRevision(rootDir);
  if (archiveSha) {
    return { commitSha: archiveSha, shortSha: archiveSha.slice(0, 7), source: 'archive', builtAt: null };
  }

  for (const key of env?.BUILD_REQUIRE_STAMP === '1' ? [] : SHA_ENV_KEYS) {
    const sha = cleanSha(env?.[key]);
    if (sha) {
      return { commitSha: sha, shortSha: sha.slice(0, 7), source: 'env', builtAt: null };
    }
  }

  return { commitSha: null, shortSha: null, source: 'unknown', builtAt: null };
}

module.exports = { getBuildInfo, cleanSha };
