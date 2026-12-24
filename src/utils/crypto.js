'use strict';

const crypto = require('crypto');
const os = require('os');

const PREFIX = 'enc:v1:';

function encryptionKey() {
  const configured = process.env.INTEGRATION_ENCRYPTION_KEY;
  if (typeof configured !== 'string' || configured.length === 0) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('INTEGRATION_ENCRYPTION_KEY deve ser configurada em produção.');
    }
    return crypto.createHash('sha256')
      .update(`development-only:${os.hostname()}:${process.cwd()}`)
      .digest();
  }

  let key;
  if (/^[0-9a-fA-F]{64}$/.test(configured)) {
    key = Buffer.from(configured, 'hex');
  } else {
    key = Buffer.from(configured, 'base64');
  }
  if (key.length !== 32) {
    throw new Error('INTEGRATION_ENCRYPTION_KEY deve ser uma chave de 32 bytes em hexadecimal ou Base64.');
  }
  return key;
}

function encrypt(text) {
  if (typeof text !== 'string') {
    throw new TypeError('O valor a criptografar deve ser um texto.');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

function isEncrypted(text) {
  return typeof text === 'string' && text.startsWith(PREFIX);
}

function decrypt(value) {
  if (value === null || value === undefined) return value;
  if (!isEncrypted(value)) return value;

  const parts = value.slice(PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('Credencial criptografada possui formato inválido.');
  }
  const [encodedIv, encodedTag, encodedCiphertext] = parts;
  const iv = Buffer.from(encodedIv, 'base64');
  const tag = Buffer.from(encodedTag, 'base64');
  const ciphertext = Buffer.from(encodedCiphertext, 'base64');
  if (iv.length !== 12 || tag.length !== 16) {
    throw new Error('Credencial criptografada possui formato inválido.');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

module.exports = { decrypt, encrypt, isEncrypted };
