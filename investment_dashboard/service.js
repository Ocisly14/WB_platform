import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { writeFileSync, mkdirSync, existsSync, unlinkSync } from 'node:fs'
const label = 'local.meridian.investment-dashboard'
const agentDir = join(homedir(), 'Library/LaunchAgents')
const path = join(agentDir, label + '.plist')
const target = 'gui/' + process.getuid()
const cwd = process.cwd()
const xml = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
const launch = (...args) =>
  execFileSync('launchctl', args, { stdio: 'inherit' })
if (process.argv[2] === 'install') {
  mkdirSync(agentDir, { recursive: true })
  mkdirSync('data', { recursive: true, mode: 0o700 })
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
 <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
 <plist version="1.0"><dict>
 <key>Label</key><string>${label}</string>
 <key>WorkingDirectory</key><string>${xml(cwd)}</string>
 <key>ProgramArguments</key><array><string>${xml(process.execPath)}</string><string>server.js</string></array>
 <key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(dirname(process.execPath))}:/usr/local/bin:/usr/bin:/bin:/opt/homebrew/bin</string></dict>
 <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
 <key>StandardOutPath</key><string>${xml(cwd)}/data/server.log</string>
 <key>StandardErrorPath</key><string>${xml(cwd)}/data/error.log</string>
 </dict></plist>`
  writeFileSync(path, plist, { flag: 'wx', mode: 0o600 })
  launch('bootstrap', target, path)
} else if (process.argv[2] === 'remove' && existsSync(path)) {
  launch('bootout', target + '/' + label)
  unlinkSync(path)
} else if (process.argv[2] === 'restart')
  launch('kickstart', '-k', target + '/' + label)
else throw Error('install | remove | restart')
