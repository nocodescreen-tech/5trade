'use strict';
/**
 * 5TRADE PRO V2.0 — Vérification syntaxique exhaustive de tous les fichiers JS frontend
 * et intégrité de l'en-tête HTML de frontend/index.html.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const INDEX_HTML = path.join(ROOT, 'frontend', 'index.html');
const FRONTEND_SRC = path.join(ROOT, 'frontend', 'src');
const FRONTEND_BUILD = path.join(ROOT, 'frontend', 'build');

// 1. Vérifier que frontend/index.html commence proprement par <!DOCTYPE html>
const html = fs.readFileSync(INDEX_HTML, 'utf8');
if (!html.startsWith('<!DOCTYPE html>')) {
  console.error('ERREUR: frontend/index.html ne commence pas par <!DOCTYPE html>');
  process.exit(1);
}

// 2. Collecter tous les fichiers .js dans frontend/src et frontend/build
function walkJs(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJs(full, acc);
    else if (entry.isFile() && entry.name.endsWith('.js')) acc.push(full);
  }
  return acc;
}

const files = [...walkJs(FRONTEND_SRC), ...walkJs(FRONTEND_BUILD)];
let checked = 0;
for (const file of files) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  checked += 1;
}

console.log(`OK: frontend/index.html valide + ${checked} fichiers JS frontend vérifiés (node --check).`);
