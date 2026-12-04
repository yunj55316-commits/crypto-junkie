import { formatEther, formatUnits, parseUnits } from 'viem';
import { EXPLORER_URL } from '../config.js';

export const shortAddress = (address, size = 4) =>
  address ? `${address.slice(0, size + 2)}…${address.slice(-size)}` : '';

export function fmtNumber(value, digits = 4) {
  if (value === null || value === undefined || Number.isNaN(value)) return '–';
  if (value === 0) return '0';
  if (Math.abs(value) < 1e-7) return value.toExponential(3);
  return value.toLocaleString(undefined, { maximumFractionDigits: digits });
}

export const fmtBnb = (wei, digits = 4) => fmtNumber(Number(formatEther(wei ?? 0n)), digits);
export const fmtTokens = (amount, decimals = 18, digits = 2) => fmtNumber(Number(formatUnits(amount ?? 0n, decimals)), digits);

export function fmtPrice(price) {
  if (!price) return '0';
  if (price >= 1) return fmtNumber(price, 4);
  if (price >= 1e-9) return fmtNumber(price, 9);
  return price.toExponential(3);
}

export const fmtBps = (bps) => `${(Number(bps) / 100).toFixed(2)}%`;

export function parseAmount(input, decimals = 18) {
  const text = String(input ?? '').trim();
  if (!/^\d*\.?\d*$/.test(text) || text === '' || text === '.') return 0n;
  try {
    return parseUnits(text, decimals);
  } catch {
    return 0n;
  }
}

export function timeAgo(unixSeconds) {
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - Number(unixSeconds));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

/** Seconds left in the anti-snipe window, 0 once it is over. */
export function snipeWindowLeft(launchedAt, windowSeconds) {
  return Math.max(0, Number(launchedAt) + Number(windowSeconds) - Math.floor(Date.now() / 1000));
}

export function explorerLink(value, type = 'address') {
  return EXPLORER_URL ? `${EXPLORER_URL}/${type}/${value}` : '';
}

/** Deterministic two-colour gradient for tokens without a working logo. */
export function avatarGradient(address) {
  const hex = (address || '0x0').replace('0x', '').padEnd(12, '0');
  const a = `#${hex.slice(0, 6)}`;
  const b = `#${hex.slice(6, 12)}`;
  return `linear-gradient(135deg, ${a}, ${b})`;
}

export function errorMessage(err) {
  if (!err) return 'Unknown error';
  return err.shortMessage || err.message || String(err);
}
