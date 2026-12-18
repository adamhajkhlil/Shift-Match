#!/usr/bin/env node
/**
 * Zero-dependency VAPID keypair generator for Web Push notifications.
 * Uses Node.js built-in crypto module (P-256 / prime256v1 ECDSA).
 * Run with: npm run generate:vapid
 */
import crypto from 'node:crypto';

const ecdh = crypto.createECDH('prime256v1');
ecdh.generateKeys();

const publicKey = ecdh
  .getPublicKey()
  .toString('base64')
  .replace(/\+/g, '-')
  .replace(/\//g, '_')
  .replace(/=+$/, '');

const privateKey = ecdh
  .getPrivateKey()
  .toString('base64')
  .replace(/\+/g, '-')
  .replace(/\//g, '_')
  .replace(/=+$/, '');

console.log('\nShiftMatch VAPID Keypair Generated (keep PRIVATE key secret!):\n');
console.log('Add to Cloudflare Pages & .env.local (PUBLIC):');
console.log(`VITE_VAPID_PUBLIC_KEY=${publicKey}\n`);
console.log('Add to Supabase Edge Function Secrets (SERVER-ONLY):');
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
console.log('VAPID_SUBJECT=mailto:your-email@example.com\n');
