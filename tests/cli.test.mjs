import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

test('venue helper never retries submissions, cancellations or lottery registration', async () => {
  const source = await readFile('dist/adapters/venue-helper.js', 'utf8')
  const calls = source
    .split('\n')
    .filter(
      (s) =>
        s.includes("'POST'") &&
        /\/api\/(?:reserve\/(?:addReserve|cancelReserve)|lottery\/plan\/instance)'/.test(s),
    )
  assert.equal(calls.length, 3)
  for (const line of calls) assert.match(line, /await apiCall\(/)
})
for (const [area, script, folder] of [
  ['sport', 'venue-helper.js', '.thu-sports-venue'],
  ['space', 'space-helper.js', '.thu-lib-space'],
  ['seat', 'seat-helper.js', '.thu-lib-seat'],
  ['room', 'wechat-room-api.py', '.thu-sports-venue'],
]) {
  test(
    area + ' packaged helper fails closed on a fresh isolated account, leaves legacy files intact',
    async () => {
      await mkdir('.smoke', { recursive: true })
      const home = await mkdtemp(resolve('.smoke/helper-'))
      const legacy = join(home, folder, 'browser-profile')
      await mkdir(legacy, { recursive: true })
      await writeFile(join(legacy, 'keep'), 'keep')
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          ([key]) => !/^(THU_|NODE_OPTIONS|PYTHONPATH)|TOKEN|SECRET|PASSWORD|API_KEY/i.test(key),
        ),
      )
      env.USERPROFILE = home
      env.HOME = home
      const py = area === 'room'
      const bin = py ? 'python' : process.execPath
      const opts = { cwd: home, env, timeout: 10000, encoding: 'utf8', windowsHide: true }
      const probe = spawnSync(
        bin,
        py ? ['-c', 'import os; print(os.path.expanduser("~"))'] : ['-p', 'require("os").homedir()'],
        opts,
      )
      assert.equal(probe.stdout?.trim(), home)
      const r = spawnSync(
        bin,
        [
          ...(py ? ['-B', '-X', 'utf8'] : []),
          resolve('dist/adapters', script),
          py ? 'check' : 'status',
          '--json',
        ],
        opts,
      )
      assert.equal(r.status, 2, r.stderr)
      const value = JSON.parse(r.stdout)
      assert.equal(py ? value.ready_for_query : value.ok, false)
      assert.equal(await readFile(join(legacy, 'keep'), 'utf8'), 'keep')
    },
  )
}
