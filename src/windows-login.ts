import { windowsTarget } from './shared.ts'
import { Notice } from './input.ts'

export type CampusLogin = { account: string; password: string }
const unavailable = 'Windows 凭据接口不可用，请检查可选依赖及本机调试设置。'
const missing = '请在 Windows 凭据管理器中核对普通凭据「' + windowsTarget + '」的名称、账号和密码。'

// No enumeration, write access, arbitrary target or subprocess. Load only on explicit opt-in.
// https://learn.microsoft.com/windows/win32/api/wincred/nf-wincred-credreadw
async function bind() {
  const { default: ffi } = await import('koffi')
  const api = ffi.load('advapi32.dll')
  const read = api.func('int __stdcall CredReadW(str16, uint32_t, uint32_t, _Out_ void **)')
  const free = api.func('void __stdcall CredFree(void *)')
  const layout = ffi.struct({
    flags: 'uint32_t',
    type: 'uint32_t',
    target: 'str16',
    comment: 'void *',
    writtenLow: 'uint32_t',
    writtenHigh: 'uint32_t',
    size: 'uint32_t',
    blob: 'void *',
    persist: 'uint32_t',
    count: 'uint32_t',
    attributes: 'void *',
    alias: 'void *',
    user: 'str16',
  })
  return (): CampusLogin | undefined => {
    const out = [null]
    if (!read(windowsTarget, 1, 0, out) || !out[0]) return
    try {
      const { target, user, type, size, blob } = ffi.decode(out[0], layout)
      if (type !== 1 || target !== windowsTarget || !user || !blob || !size || size > 2560 || size % 2) return
      const bytes = Buffer.from(ffi.view(blob, size))
      try {
        const password = bytes.toString('utf16le').replace(/\0$/, '')
        const account = user.trim()
        if (!account || !password || /[\0\r\n]/.test(password) || /[\0\r\n]/.test(account)) return
        return { account, password }
      } finally {
        bytes.fill(0)
      }
    } finally {
      free(out[0])
    }
  }
}

let reader: Awaited<ReturnType<typeof bind>> | undefined
export const windowsLogin = {
  async check() {
    // Playwright protocol debugging could record evaluate arguments.
    if (process.platform !== 'win32' || process.env.PWDEBUG || process.env.DEBUG || process.env.NODE_DEBUG)
      throw new Notice(unavailable)
    try {
      reader ??= await bind()
    } catch {
      throw new Notice(unavailable)
    }
  },
  async read() {
    await this.check()
    let entry: CampusLogin | undefined
    try {
      entry = reader!()
    } catch {
      throw new Notice(unavailable)
    }
    if (!entry) throw new Notice(missing)
    return entry
  },
}
