'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const roots = ['src', 'public', 'scripts'];
const files = [];

function collectJavaScript(directory) {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  entries.forEach((entry) => {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      collectJavaScript(fullPath);
    } else if (entry.isFile() && path.extname(entry.name) === '.js') {
      files.push(fullPath);
    }
  });
}

roots.forEach((root) => {
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error('Diretório obrigatório para lint não encontrado: ' + root);
  }
  collectJavaScript(root);
});

files.sort();
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write((result.stderr || result.stdout || '').trim() + '\n');
    process.exit(result.status || 1);
  }
}

console.log('Sintaxe válida em ' + files.length + ' arquivos JavaScript.');
