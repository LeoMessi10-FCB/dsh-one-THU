import { createDecipheriv } from 'node:crypto'

// Tsinghua WebVPN wraps a school page as /<scheme>/<encrypted host>/<path>.
// The wrapper rewrites requests inside the page, but Node only sees the
// webvpn.tsinghua.edu.cn URL. Recover the logical campus URL so the plugin
// keeps checking the original site identity instead of the tunnel host.
function decryptHost(hex: string) {
  if (hex.length < 34 || hex.length % 2) return undefined
  try {
    const raw = Buffer.from(hex, 'hex')
    if (raw.length < 17) return undefined
    const key = raw.subarray(0, 16)
    const decipher = createDecipheriv('aes-128-cfb', key, key)
    const host = Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('ascii')
    return /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+tsinghua\.edu\.cn$/i.test(host) ? host : undefined
  } catch {
    return undefined
  }
}

export function logicalUrl(url: URL): URL {
  if (url.hostname !== 'webvpn.tsinghua.edu.cn') return url
  const match = /^\/(https?)\/([0-9a-f]+)(\/.*)?$/i.exec(url.pathname)
  if (!match) return url
  const host = decryptHost(match[2])
  if (!host) return url
  try {
    return new URL(`${match[1]}://${host}${match[3] || '/'}${url.search}${url.hash}`)
  } catch {
    return url
  }
}

export function pageUrl(page: { url(): string }): URL {
  return logicalUrl(new URL(page.url()))
}
