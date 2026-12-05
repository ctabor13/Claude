#!/usr/bin/env node
// npm run test:cloud: the sync-engine and security-rules tests (src/lib/cloud/*.cloud.test.ts) against the local
// Firebase emulators (Auth + Firestore, demo project, nothing leaves the machine).
//
// Needs Java 11+ (the Firestore emulator is a .jar) and firebase-tools 15: set FIREBASE_BIN to a firebase binary,
// or have `firebase` on the PATH; otherwise `npx firebase-tools@15` is used (downloads it once).
import { spawnSync } from 'node:child_process'

const win = process.platform === 'win32'
const onPath = (cmd) => spawnSync(win ? 'where' : 'which', [cmd], { stdio: 'ignore' }).status === 0

let bin = process.env.FIREBASE_BIN
let pre = []
if (!bin) {
  if (onPath('firebase')) bin = 'firebase'
  else {
    bin = 'npx'
    pre = ['--yes', 'firebase-tools@15']
  }
}

const tests = 'npx vitest run src/lib/cloud --no-file-parallelism'
const args = [...pre, 'emulators:exec', '--project', 'demo-igloo', '--only', 'auth,firestore', tests]
const r = spawnSync(bin, args, { stdio: 'inherit', shell: win, env: { ...process.env, VITE_FIREBASE_EMULATOR: '1' } })
process.exit(r.status ?? 1)
