import { mkdir, lstat, readFile, realpath, rm, writeFile, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { check, Notice } from './input.ts'

function home() {
  const configured = process.env.DSH_HOME?.trim()
  return resolve(configured ? configured.replace(/^~(?=[\\/]|$)/, () => homedir()) : join(homedir(), '.dsh'))
}
const busy = '保留的校园窗口正在使用中，请先关闭其他 DSH 实例中的校园窗口。'
const inHost =
  '当前 DSH 正在使用保留的校园窗口（可能在后台）。如刚重载插件，请稍后重试。若持续出现，请正常重启 DSH，无需退出校园登录。'
const unsafe = '无法安全访问本机校园资料，请检查 DSH 数据目录权限。'
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === 'ENOENT'

// Only Chromium manages site data. No browser profile path is accepted from a
// client or tool, and no authentication state is serialized by the plugin.
export class BrowserProfile {
  private readonly root = join(home(), 'plugins-data', 'one-thu', 'web')
  readonly path = join(this.root, 'campus-browser')
  private readonly flag = join(this.root, 'remember-v1')
  private readonly lock = join(this.root, 'browser.lock')
  private held = false
  async enabled() {
    try {
      return (await readFile(this.flag, 'utf8')) === 'one-thu-browser-v1'
    } catch (e) {
      if (missing(e)) return false
      throw new Notice(unsafe)
    }
  }
  private async safeDirectory() {
    const physical = await realpath(this.root)
    check(physical === join(await realpath(home()), 'plugins-data', 'one-thu', 'web'), unsafe)
    const stat = await lstat(this.path).catch((e) => {
      if (missing(e)) return undefined
      throw e
    })
    check(!stat || (stat.isDirectory() && !stat.isSymbolicLink()), unsafe)
    return !!stat
  }
  async acquire() {
    check(!this.held, inHost)
    try {
      await mkdir(this.root, { recursive: true, mode: 0o700 })
      const exists = await this.safeDirectory()
      check(!exists || (await this.enabled()), unsafe)
      const claim = () => writeFile(this.lock, String(process.pid), { flag: 'wx', mode: 0o600 })
      try {
        await claim()
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
        const owner = Number(await readFile(this.lock, 'utf8'))
        check(Number.isSafeInteger(owner) && owner > 0, busy)
        // A sibling plugin instance may still own a live headless Chromium.
        check(owner !== process.pid, inHost)
        let exited = false
        try {
          process.kill(owner, 0)
        } catch (error) {
          exited = (error as NodeJS.ErrnoException).code === 'ESRCH'
        }
        check(exited, busy)
        await unlink(this.lock)
        await claim()
      }
      this.held = true
      if (!(await this.enabled()))
        await writeFile(this.flag, 'one-thu-browser-v1', { flag: 'wx', mode: 0o600 })
    } catch (e) {
      await this.release()
      throw e instanceof Notice ? e : new Notice(unsafe)
    }
  }
  async release() {
    if (!this.held) return
    this.held = false
    await unlink(this.lock).catch(() => {})
  }
  // An explicit opt-out or an interrupted attempt survives restarts, but not logout.
  private readonly disabledFile = join(this.path, '.one-thu-auto-login-disabled-v2')
  async autoLoginEnabled() {
    if (!(await this.enabled())) return false
    try {
      if (!(await this.safeDirectory())) return false
      return await lstat(this.disabledFile).then(
        () => false,
        (error) => {
          if (missing(error)) return true
          throw error
        },
      )
    } catch {
      throw new Notice(unsafe)
    }
  }
  private readonly windowsFile = join(this.path, '.one-thu-windows-login-v1')
  async windowsEnabled() {
    if (!(await this.autoLoginEnabled())) return false
    try {
      const stat = await lstat(this.windowsFile)
      return stat.isFile() && stat.size === 0
    } catch (error) {
      if (missing(error)) return false
      throw new Notice(unsafe)
    }
  }
  async setAutoLogin(enabled: boolean, mode: 'temporary' | 'master' | 'windows' = 'temporary') {
    check((await this.enabled()) && (await this.safeDirectory()), '请先在本机保留登录。')
    const borrowLock = !this.held
    if (borrowLock) await this.acquire()
    const mark = async (file: string, present: boolean) => {
      try {
        if (present) await writeFile(file, '', { flag: 'wx', mode: 0o600 })
        else await unlink(file)
      } catch (error) {
        if (present ? (error as NodeJS.ErrnoException).code !== 'EEXIST' : !missing(error))
          throw new Notice('无法更改本机自动登录设置，请检查校园资料。')
      }
    }
    try {
      if (mode === 'windows') {
        check(!enabled || (await this.autoLoginEnabled()), '请先开启自动登录。')
        return await mark(this.windowsFile, enabled)
      }
      // After an interrupted submission the next manual opt-in authorizes Chrome alone.
      if (mode === 'master') await mark(this.windowsFile, false)
      await mark(this.disabledFile, !enabled)
    } finally {
      if (borrowLock) await this.release()
    }
  }
  // Only a clean, blank shutdown may opt the next launch into Chromium's
  // own session restore. The marker contains no browser or account data.
  private readonly cleanFile = join(this.path, '.one-thu-clean-session-v1')
  async markClean() {
    check(this.held && (await this.safeDirectory()), unsafe)
    await writeFile(this.cleanFile, '', { flag: 'wx', mode: 0o600 })
  }
  async consumeClean() {
    check(this.held, unsafe)
    try {
      const stat = await lstat(this.cleanFile)
      await unlink(this.cleanFile)
      return stat.isFile() && stat.size === 0 && (await this.autoLoginEnabled())
    } catch (error) {
      if (missing(error)) return false
      throw new Notice(unsafe)
    }
  }
  async forget() {
    if (!(await this.enabled())) return
    await this.acquire()
    try {
      if (await this.safeDirectory())
        await rm(this.path, { recursive: true, force: false, maxRetries: 4, retryDelay: 250 })
      await unlink(this.flag)
    } catch {
      throw new Notice('本机校园资料未清除，请关闭该校园窗口后再次确认退出。')
    } finally {
      await this.release()
    }
  }
}
