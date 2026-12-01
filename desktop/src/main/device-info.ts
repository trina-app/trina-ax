// This computer as the team page tells its server on connect (DesktopBridge.device, docs/decisions/
// 20261201-device-facts-phase0.md): a plain name, the system's version and the computer's random id. Never the hostname
// (it often carries the person's real name, and "DESKTOP-8F3K2LQ" says nothing): a Mac by its model family, Windows and
// Linux by their system. Read once per run.
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import { macModelName, windowsVersionName } from '@mycel/shared/device'
import { readComputerId } from './chrome-profiles'

export interface DeviceInfo { name: string; osVersion: string; computer?: string }

let memo: DeviceInfo | undefined

/** `systemVersion`: Electron's process.getSystemVersion() ("15.1.0" on a Mac) */
export function deviceInfo(o: { userData: string; dataDirName: string; systemVersion?: string }): DeviceInfo {
  if (memo) return memo
  let name: string, osVersion: string
  if (process.platform === 'darwin') {
    let model = ''
    try { model = execFileSync('/usr/sbin/sysctl', ['-n', 'hw.model'], { encoding: 'utf8', timeout: 2000 }).trim() } catch { /* "Mac" */ }
    name = macModelName(model)
    const v = (o.systemVersion ?? '').replace(/(\.0)+$/, '')
    osVersion = v ? `macOS ${v}` : 'macOS'
  } else if (process.platform === 'win32') {
    name = 'Windows PC'
    osVersion = windowsVersionName(os.release())
  } else {
    name = 'Linux PC'
    osVersion = 'Linux'
  }
  const computer = readComputerId({ platform: process.platform, env: process.env, userData: o.userData, dataDirName: o.dataDirName })
  return (memo = { name, osVersion, ...(computer ? { computer } : {}) })
}
