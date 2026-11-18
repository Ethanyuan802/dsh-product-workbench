/** Version-checked workspace Office conversion with managed, no-overwrite PDF publication. */
import { extname } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { OfficeSourceKey } from '@deepseek-ai/dsh-office-to-pdf'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { FsInfo, FsTarget } from '@deepseek-ai/dsh-fs'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { OfficeError, runOffice, type OfficeArtifact, type OfficeRuntimeConfig } from './runtime.ts'

function changed(): OfficeError {
  return new OfficeError('OFFICE_SOURCE_CHANGED', '源文件在导出期间发生变化，未交付 PDF；请保存源文件后重试。')
}

/**
 * Export one regular workspace Office file without overwriting any output.
 * @param ctx - the active Office plugin and its composed services.
 * @param config - existing Office byte, time and publication limits.
 * @param exec - current Session, permissions and cancellation lifetime.
 * @param path - Office source relative to the current workspace, or an absolute path inside it.
 * @param filename - validated new PDF filename.
 * @returns a separate workspace PDF and any missing-font warning reported by the converter.
 */
export async function exportOfficePdf(
  ctx: Context, config: OfficeRuntimeConfig, exec: ToolRunContext, path: string, filename: string,
): Promise<OfficeArtifact> {
  if (!exec.agent) throw new OfficeError('OFFICE_SESSION', 'PDF 导出需要当前会话。')
  exec.signal.throwIfAborted()
  const extension = extname(path).slice(1).toLowerCase()
  if (extension !== 'docx' && extension !== 'xlsx' && extension !== 'pptx') {
    throw new OfficeError('OFFICE_PDF_FORMAT', '仅支持将工作区中的 DOCX、XLSX、PPTX 导出为新 PDF；不支持 PDF 内容编辑。')
  }
  const provider = ctx.get('officeToPdf')
  if (!provider) throw new OfficeError('OFFICE_PDF_UNAVAILABLE', 'PDF 转换服务未启用，请启用官方 Office 转换能力后重试。')
  const timeout = new AbortController()
  const signal = AbortSignal.any([exec.signal, timeout.signal])
  const timer = setTimeout(() => { timeout.abort(new OfficeError('OFFICE_TIMEOUT', 'PDF 导出超时，请缩小文档或稍后重试。')) }, config.timeoutMs)
  try {
    const agent = exec.agent
    const fs = ctx.fs
    const cwd = await ctx.workingDirectory.ensure(agent, signal)
    if (ctx.sandboxPolicy.resolve({ session: agent.session }).mode === 'read-only') {
      throw new OfficeError('OFFICE_READ_ONLY', '当前会话只读，无法导出 PDF。请通过权限面板选择允许工作区写入后重试。')
    }
    const root = await fs.resolve(cwd, { cwd, signal })
    const output = await fs.resolve(filename, { cwd, signal })
    if (!fs.contains(root, output)) throw new OfficeError('OFFICE_OUTPUT_PATH', '输出文件必须位于当前工作区。')
    if (await fs.lstat(filename, { cwd }, signal)) throw new OfficeError('OFFICE_OUTPUT_EXISTS', '同名文件已存在，请使用新名称；现有文件保持不变。')

    const inspect = async (upstream: AbortSignal): Promise<{ target: FsTarget; info: FsInfo }> => {
      upstream.throwIfAborted()
      const entry = await fs.lstat(path, { cwd }, upstream)
      if (entry?.type !== 'file') throw new OfficeError('OFFICE_INPUT', '请选择工作区中的普通 Office 文件；不支持目录或符号链接。')
      const target = await fs.resolve(path, { cwd, signal: upstream })
      if (!fs.contains(root, target)) throw new OfficeError('OFFICE_INPUT_PATH', '源文件必须位于当前工作区，请先将文件导入工作区。')
      const info = await fs.stat(target, upstream)
      if (info?.type !== 'file') throw new OfficeError('OFFICE_INPUT', '源文件已不存在或不是普通文件。')
      return { target, info }
    }
    const source = await inspect(signal)
    if (source.info.size !== undefined && source.info.size > config.maxFileBytes) {
      throw new OfficeError('OFFICE_INPUT_LIMIT', '源文件超过办公处理大小限制，请拆分文档。')
    }
    const unchanged = async (upstream: AbortSignal): Promise<FsTarget> => {
      const current = await inspect(upstream)
      if (current.target.targetKey !== source.target.targetKey || current.info.version !== source.info.version) throw changed()
      return current.target
    }
    const result = await provider.convert({
      extension, priority: 'foreground', source: {
        key: brandString<OfficeSourceKey>(JSON.stringify([agent.id, root.targetKey, source.target.targetKey])),
        version: source.info.version,
        ...(source.info.size === undefined ? {} : { bytes: source.info.size }),
        read: async (upstream, maxBytes) => {
          const target = await unchanged(upstream)
          let bytes: Uint8Array
          try { bytes = await fs.readBytes(target, upstream, Math.min(maxBytes, config.maxFileBytes)) }
          catch (cause) { await unchanged(upstream); throw cause }
          await unchanged(upstream)
          return { bytes, version: source.info.version }
        },
      },
    }, signal).catch((cause: unknown) => {
      signal.throwIfAborted()
      if (cause instanceof OfficeError) throw cause
      throw new OfficeError('OFFICE_PDF_CONVERSION', 'PDF 转换失败，请检查源文档是否损坏、加密或过大，并确认转换服务可用后重试。', { cause })
    })
    signal.throwIfAborted()
    await unchanged(signal)
    if (result.pdf.byteLength > config.maxFileBytes) throw new OfficeError('OFFICE_OUTPUT_LIMIT', 'PDF 超过办公输出大小限制，请拆分文档后重试。')
    const summary = ['已从工作区 Office 文件导出新 PDF，源文件保持不变。']
    if (result.missingFonts.length) summary.push(`缺少字体，已使用替代字体；请检查排版：${result.missingFonts.join('、')}`)
    return await runOffice(ctx, config, { ...exec, signal }, filename, {
      mode: 'writePdf', bufferBase64: Buffer.from(result.pdf).toString('base64'), summary,
    })
  } finally { clearTimeout(timer) }
}
