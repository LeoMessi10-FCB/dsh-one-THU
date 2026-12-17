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
  // Preferences survive a restart. Only a verified submission or an explicit
  // owner decision clears the independent retry guard.
  private readonly disabledFile = join(this.path, '.one-thu-auto-login-disabled-v2')
  private readonly windowsFile = join(this.path, '.one-thu-windows-login-v1')
  private readonly pendingFile = join(this.path, '.one-thu-login-pending-v1')
  async loginSettings() {
    const off = { autoLogin: false, windowsLogin: false, loginPaused: false }
    if (!(await this.enabled())) return off
    try {
      if (!(await this.safeDirectory())) return off
      const marker = (file: string) =>
        lstat(file).catch((error) => {
          if (missing(error)) return undefined
          throw error
        })
      const [disabled, windows, pending] = await Promise.all([
        marker(this.disabledFile),
        marker(this.windowsFile),
        marker(this.pendingFile),
      ])
      if (disabled) return off
      return {
        autoLogin: true,
        windowsLogin: !!windows?.isFile() && windows.size === 0,
        loginPaused: !!pending,
      }
    } catch {
      throw new Notice(unsafe)
    }
  }
  async autoLoginEnabled() {
    const settings = await this.loginSettings()
    return settings.autoLogin && !settings.loginPaused
  }
  async windowsEnabled() {
    const settings = await this.loginSettings()
    return settings.windowsLogin && !settings.loginPaused
  }
  private async mark(file: string, present: boolean) {
    try {
      if (present) await writeFile(file, '', { flag: 'wx', mode: 0o600 })
      else await unlink(file)
    } catch (error) {
      if (present ? (error as NodeJS.ErrnoException).code !== 'EEXIST' : !missing(error))
        throw new Notice('无法更改本机自动登录设置，请检查校园资料。')
    }
  }
  async setLoginPending(pending: boolean) {
    check(this.held && (await this.safeDirectory()), unsafe)
    // Only the first attempt may create the guard. Never reuse an existing one.
    if (pending) {
      try {
        await writeFile(this.pendingFile, '', { flag: 'wx', mode: 0o600 })
      } catch {
        throw new Notice('自动登录已暂停，请在校园面板核对设置。')
      }
    } else await this.mark(this.pendingFile, false)
  }
  async setAutoLogin(enabled: boolean, mode: 'master' | 'windows' | 'resume') {
    check((await this.enabled()) && (await this.safeDirectory()), '请先在本机保留登录。')
    const borrowLock = !this.held
    if (borrowLock) await this.acquire()
    try {
      if (mode === 'windows') {
        check(!enabled || (await this.autoLoginEnabled()), '请先开启或恢复自动登录。')
        return await this.mark(this.windowsFile, enabled)
      }
      if (mode === 'resume') {
        check(enabled && (await this.loginSettings()).loginPaused, '当前没有暂停的自动登录。')
        return await this.setLoginPending(false)
      }
      // A fresh master opt-in authorizes Chrome only. Resume preserves both choices.
      await this.mark(this.windowsFile, false)
      await this.mark(this.disabledFile, !enabled)
      await this.setLoginPending(false)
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
