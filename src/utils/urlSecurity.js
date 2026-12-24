'use strict';

const dns = require('dns').promises;
const net = require('net');

const blockedIpv4 = new net.BlockList();
[
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4]
].forEach(([address, prefix]) => blockedIpv4.addSubnet(address, prefix, 'ipv4'));

function ipv6ToBigInt(address) {
  let value = address.toLowerCase().split('%')[0];
  if (value.includes('.')) {
    const splitAt = value.lastIndexOf(':');
    const ipv4 = value.slice(splitAt + 1).split('.').map(Number);
    if (ipv4.length !== 4 || ipv4.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
      return null;
    }
    value = `${value.slice(0, splitAt)}:${((ipv4[0] << 8) | ipv4[1]).toString(16)}:${((ipv4[2] << 8) | ipv4[3]).toString(16)}`;
  }

  const halves = value.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 1)) return null;
  const words = [...left, ...Array(missing).fill('0'), ...right];
  if (words.length !== 8 || words.some((word) => !/^[0-9a-f]{1,4}$/.test(word))) return null;
  return words.reduce((result, word) => (result << 16n) | BigInt(`0x${word}`), 0n);
}

function inIpv6Range(address, network, prefix) {
  const value = ipv6ToBigInt(address);
  const base = ipv6ToBigInt(network);
  if (value === null || base === null) return false;
  const shift = 128n - BigInt(prefix);
  return (value >> shift) === (base >> shift);
}

function isPrivateAddress(address) {
  const version = net.isIP(address.split('%')[0]);
  if (version === 4) return blockedIpv4.check(address, 'ipv4');
  if (version !== 6) return true;

  if (
    inIpv6Range(address, '::', 128) ||
    inIpv6Range(address, '::1', 128) ||
    inIpv6Range(address, 'fc00::', 7) ||
    inIpv6Range(address, 'fe80::', 10) ||
    inIpv6Range(address, 'ff00::', 8) ||
    inIpv6Range(address, '2001:db8::', 32) ||
    inIpv6Range(address, '2001::', 32) ||
    inIpv6Range(address, '2002::', 16) ||
    inIpv6Range(address, '64:ff9b::', 96) ||
    inIpv6Range(address, '64:ff9b:1::', 48) ||
    inIpv6Range(address, '::', 96) ||
    inIpv6Range(address, 'fec0::', 10)
  ) {
    return true;
  }
  return false;
}

async function validateExternalUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('URL externa inválida.');
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('URL externa deve usar HTTP ou HTTPS e não pode conter credenciais.');
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.lan') ||
    hostname.endsWith('.home.arpa')
  ) {
    throw new Error('URL externa deve apontar para um host público.');
  }

  const literalVersion = net.isIP(hostname);
  if (literalVersion) {
    if (isPrivateAddress(hostname)) throw new Error('URL externa deve apontar para um endereço público.');
    return url;
  }

  if (process.env.NODE_ENV === 'test') return url;

  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('Não foi possível resolver o host da URL externa.');
  }
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new Error('URL externa deve resolver somente para endereços públicos.');
  }

  return url;
}

module.exports = { isPrivateAddress, validateExternalUrl };
