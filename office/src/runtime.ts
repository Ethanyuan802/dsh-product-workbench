/** Permission-preserving Office subprocess and workspace artifact publication. */
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-working-directory'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-sandbox-policy'

/** Validated deployment configuration; executable and assets belong to the operator. */
export interface OfficeRuntimeConfig {
  python: string
  timeoutMs: number
  maxFileBytes: number
  maxPayloadBytes: number
  graceMs: number
  assetRoot: string
}

/** Workspace file produced by a successful Office operation. */
export interface OfficeArtifact {
  path: string
  fileName: string
  size: number
  summary: string[]
}

/** Stable operational failure; no model-controlled traceback reaches the user. */
export class OfficeError extends HarnessError {
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'OfficeError'
  }
}

/** Validate a new artifact filename; paths and replacement of source files are disallowed. */
export function outputFilename(value: string, extension: '.pptx' | '.xlsx' | '.docx' | '.pdf'): string {
  const filename = value.trim()
  if (!filename || /[\\/\u0000-\u001f:*?"<>|]/u.test(filename) || filename === '.' || filename === '..' || filename.length > 180) {
    throw new OfficeError('OFFICE_OUTPUT_NAME', '输出名称必须是有效文件名，不能包含目录。')
  }
  if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]|conin\$|conout\$)\s*(?:\.|$)/iu.test(filename) || /[. ]$/u.test(filename)) {
    throw new OfficeError('OFFICE_OUTPUT_NAME', '请避开 Windows 保留名称及结尾的点号。')
  }
  if (filename.toLowerCase().endsWith(extension)) return filename
  if (filename.includes('.')) throw new OfficeError('OFFICE_OUTPUT_NAME', `输出文件扩展名必须是 ${extension}。`)
  return filename + extension
}

/** Select only a shipped interpreter for the active Host. */
export function packagedInterpreter(): string {
  if (process.platform === 'win32' && process.arch === 'x64') {
    return fileURLToPath(new URL('../runtime/win-x64/python.exe', import.meta.url))
  }
  if (process.platform === 'darwin' && process.arch === 'arm64') {
    return fileURLToPath(new URL('../runtime/mac-arm64/bin/python3', import.meta.url))
  }
  throw new OfficeError('OFFICE_PLATFORM_UNSUPPORTED', '当前平台没有内置的通用办公运行组件。')
}

/** Validate configured resources without running a model or changing workspace files. */
export async function checkRuntime(config: OfficeRuntimeConfig): Promise<void> {
  if (!isAbsolute(config.python) || !isAbsolute(config.assetRoot)) throw new OfficeError('OFFICE_CONFIG', '办公解释器与资产目录必须是绝对路径。')
  for (const value of [config.timeoutMs, config.maxFileBytes, config.maxPayloadBytes, config.graceMs]) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new OfficeError('OFFICE_CONFIG', '办公运行限额必须是正整数。')
  }
  if (config.timeoutMs > 2147483647 || config.graceMs > 2147483647) throw new OfficeError('OFFICE_CONFIG', '办公执行时限超过计时器支持范围。')
  for (const path of [config.python, join(config.assetRoot, 'office_engine.py')]) {
    try {
      if (!(await stat(path)).isFile()) throw new OfficeError('OFFICE_CONFIG', '办公运行资源缺失，请修复产品配置后重试。')
      await access(path, path === config.python ? constants.X_OK : constants.R_OK)
    } catch (cause) {
      throw new OfficeError('OFFICE_CONFIG', '办公运行资源缺失或不可读，请修复产品配置后重试。', { cause })
    }
  }
}

/** Read an already-admitted file from this session through the verified attachment store. */
async function readAttachedDocument(
  ctx: Context, agent: NonNullable<ToolRunContext['agent']>, path: string, signal: AbortSignal, maxBytes: number,
): Promise<Buffer | undefined> {
  const store = ctx.get('attachments')
  if (!store) return undefined
  for (const message of agent.session.deriveMessages()) {
    if (message.role !== 'user' || message.source.kind !== 'user') continue
    for (const block of message.content) {
      signal.throwIfAborted()
      if (block.type !== 'file') continue
      const ref = block.attachment
      let hostPath: string | undefined
      try { hostPath = store.fileHostPath(ref) }
      catch { continue }
      if (hostPath === undefined || ctx.fs.processPathFromHostPath(hostPath) !== path) continue
      if (ref.bytes > maxBytes) throw new OfficeError('OFFICE_INPUT_LIMIT', '源文件超过办公处理大小限制，请拆分文档。')
      const chunks: Buffer[] = []
      let total = 0
      try {
        for await (const bytes of store.readFileStream(ref, signal)) {
          total += bytes.byteLength
          if (total > maxBytes) throw new OfficeError('OFFICE_INPUT_LIMIT', '源文件超过办公处理大小限制，请拆分文档。')
          chunks.push(Buffer.from(bytes))
        }
      } catch (cause) {
        signal.throwIfAborted()
        if (cause instanceof OfficeError) throw cause
        throw new OfficeError('OFFICE_INPUT', '无法读取已上传的源文档，请重新上传后重试。', { cause })
      }
      if (total !== ref.bytes) throw new OfficeError('OFFICE_INPUT', '附件读取不完整，请重新上传源文档。')
      return Buffer.concat(chunks, total)
    }
  }
  return undefined
}

/** Read an input through the active DSH filesystem with an explicit byte ceiling. */
export async function readInput(
  ctx: Context, exec: ToolRunContext, path: string, config: OfficeRuntimeConfig, expectedVersion?:string,
): Promise<Buffer> {
  if (!exec.agent) throw new OfficeError('OFFICE_SESSION', '办公任务需要当前会话。')
  const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
  const assertCurrent=async()=>{
    if(expectedVersion!==undefined && (await ctx.fs.lstat(path,{cwd},exec.signal))?.version!==expectedVersion)
      throw new OfficeError('OFFICE_CHANGED','选定的文件已经变化，请刷新并重新确认基稿。')
  }
  const target = await ctx.fs.resolve(path, { cwd, signal: exec.signal })
  const root = await ctx.fs.resolve(cwd, { cwd, signal: exec.signal })
  if (!ctx.fs.contains(root, target)) {
    if(expectedVersion!==undefined)throw new OfficeError('OFFICE_CHANGED','选定的项目文件必须在当前工作区。')
    const attachment = await readAttachedDocument(ctx, exec.agent, path, exec.signal, config.maxFileBytes)
    if (attachment !== undefined) return attachment
    throw new OfficeError('OFFICE_INPUT_PATH', '请选择当前工作区文件，或在当前对话上传源文档。')
  }
  if ((await ctx.fs.lstat(path, { cwd }, exec.signal))?.type !== 'file') {
    throw new OfficeError('OFFICE_INPUT', '请选择工作区中的普通 Office 文件；不支持目录或符号链接。')
  }
  const info = await ctx.fs.stat(target, exec.signal)
  if (!info || info.type !== 'file') throw new OfficeError('OFFICE_INPUT', '未找到输入文件，请上传或选择现有文件。')
  await assertCurrent()
  const bytes=Buffer.from(await ctx.fs.readBytes(target, exec.signal, config.maxFileBytes))
  await assertCurrent()
  return bytes
}

/**
 * Run the packaged engine under the session's actual sandbox policy and publish a new file.
 * Missing execution resources reject with OFFICE_RUNTIME_UNAVAILABLE before spawning or writing.
 */
export async function runOffice(
  ctx: Context, config: OfficeRuntimeConfig, exec: Pick<ToolRunContext,'agent'|'signal'>,
  filename: string, payload: Record<string, unknown>, postRead?:(bytes:Buffer)=>Promise<string[]>,
): Promise<OfficeArtifact> {
  if (!exec.agent) throw new OfficeError('OFFICE_SESSION', '办公任务需要当前会话。')
  exec.signal.throwIfAborted()
  const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
  const policy = ctx.sandboxPolicy.resolve({ session: exec.agent.session })
  if (policy.mode === 'read-only') throw new OfficeError('OFFICE_READ_ONLY', '当前会话只读，无法生成文件。请通过权限面板选择允许工作区写入后重试。')
  const root = await ctx.fs.resolve(cwd, { cwd, signal: exec.signal })
  const target = await ctx.fs.resolve(filename, { cwd, signal: exec.signal })
  if (!ctx.fs.contains(root, target)) throw new OfficeError('OFFICE_OUTPUT_PATH', '输出文件必须位于当前工作区。')
  if (await ctx.fs.lstat(filename, { cwd }, exec.signal)) throw new OfficeError('OFFICE_OUTPUT_EXISTS', '同名文件已存在，请使用新名称；现有文件保持不变。')
  const outputPath = ctx.fs.processPath(target)
  const input = JSON.stringify({ ...payload, receiptVersion: 2, outputPath, maxFileBytes: config.maxFileBytes })
  const {outcome,result}=await invokeEngine(ctx,config,exec,cwd,input)
  const signal=exec.signal
  const receipt = readReceipt(result?.text ?? '')
  if (receipt.error) throw receipt.error
  const confirmed = outcome.exitCode === 0 && !result?.lossy && receipt.summary !== undefined
  if (!receipt.digest) {
    if (await ctx.fs.lstat(filename, { cwd }, signal)) {
      throw new OfficeError('OFFICE_UNCONFIRMED', '文件已存在但缺少可靠回执。请从当前工作区核对该文件，再决定是否另存新名称。')
    }
    throw new OfficeError('OFFICE_ENGINE_OUTPUT', '未收到有效文件校验信息，请检查运行资源并重试。')
  }
  if ((await ctx.fs.lstat(filename, { cwd }, signal))?.type !== 'file') {
    throw new OfficeError('OFFICE_UNPUBLISHED', '生成已结束，但文件未保存成功。请核对工作区写入权限和可用空间。')
  }
  const bytes = await ctx.fs.readBytes(target, signal, config.maxFileBytes)
  if (createHash('sha256').update(bytes).digest('hex') !== receipt.digest) {
    throw new OfficeError('OFFICE_INVALID_FILE', '保存后的文件内容与已验证的成果不同。请保留现场并检查工作区同步状态。')
  }
  const summary = confirmed ? receipt.summary! : ['最终回执中断，已按生成前记录的文件摘要找回并校验本次成果。']
  if (postRead) {
    try { summary.push(...await postRead(Buffer.from(bytes))) }
    catch { summary.push('文件已校验并另存。未能完成文字差异提取，请用双稿复查核对具体改动。') }
  }
  if (Array.isArray(payload.notes)) summary.push(...payload.notes.filter(note=>typeof note==='string'))
  if (typeof payload.sourceName === 'string') summary.unshift('本次另存自 ' + payload.sourceName + '，原文件保留。')
  try {
    if(exec.agent.session.header?.cwd===cwd && payload.diagnostic!==true) {
      const info=await ctx.fs.lstat(filename,{cwd},signal)
      if(info?.type==='file')ctx.get('productPmKnowledge')?.recordDelivery(cwd,filename,info.version,exec.agent.id)
    }
  } catch { /* A missing optional recent-file index cannot invalidate a verified file. */ }
  return { path: outputPath, fileName: filename, size: bytes.length, summary }
}

async function invokeEngine(ctx:Context,config:OfficeRuntimeConfig,exec:Pick<ToolRunContext,'agent'|'signal'>,cwd:string,input:string){
  if(!exec.agent)throw new OfficeError('OFFICE_SESSION','办公任务需要当前会话。')
  const policy=ctx.sandboxPolicy.resolve({session:exec.agent.session})
  if (Buffer.byteLength(input) > config.maxPayloadBytes) throw new OfficeError('OFFICE_INPUT_LIMIT', '办公任务内容超出大小限制，请拆分任务。')
  try {
    await checkRuntime(config)
  } catch (cause) {
    exec.signal.throwIfAborted()
    throw new OfficeError('OFFICE_RUNTIME_UNAVAILABLE', '办公组件缺失或不可访问，文件未交付。请修复工作台办公组件后重试。', { cause })
  }
  const controller = new AbortController()
  const signal = AbortSignal.any([exec.signal, controller.signal])
  const timer = setTimeout(() => { controller.abort(new OfficeError('OFFICE_TIMEOUT', '办公处理超时，请缩小文件或拆分操作后重试。')) }, config.timeoutMs)
  try {
    // Passing a file avoids the Windows command-line limit. The packaged engine is read-only.
    const command = [config.python, '-I', '-B', '-X', 'utf8', join(config.assetRoot, 'office_engine.py')]
    const argv = policy.mode === 'danger-full-access' ? command : (await ctx.sandbox.confine(command, { ...policy, mode: policy.mode }, signal)).argv
    signal.throwIfAborted()
    const child = ctx.subprocess.spawn({ argv, cwd, signal, graceMs: config.graceMs,
      stdio: { stdin: { data: input }, stdout: { maxBytes: 65536 }, stderr: { maxBytes: 8192 } } })
    const outcome = await (async () => {
      try { return await child.done }
      catch (cause) {
        signal.throwIfAborted()
        // A broken result transport can occur after atomic publication.
        return {exitCode:null, cause}
      }
      finally {
        // Success, cancellation and plugin disposal all join the managed range.
        // The trusted engine has no background work that may outlive its result.
        child.terminate()
        await child.waitForExit()
      }
    })()
    signal.throwIfAborted()
    return {outcome,result:child.collected.stdout?.readFrom(0)}
  } finally {
    clearTimeout(timer)
  }
}

/** Use actual pagination. A section can start on a different page after evidence images are inserted. */
export function reviewReportTitles(pages:unknown[]):string[]{
  const warnings:string[]=[]
  for (const [i,v] of pages.entries()){
    if(typeof v!=='string'||/^(?:“[^”]+”|「[^」]+」|(?:原话|客户原话|引文|需求原话)[：:].*)$/u.test(v))continue
    let fix=''
    if(/(?:先|再).{0,12}(?:可用|可复制|做深|做透|走通|跑通|做实|算清)|从.{0,6}(?:连接|可用|能用).{0,10}(?:延伸|走向|迈向)|从.{1,6}到.{1,6}的跨越/u.test(v))
      fix='说明要验证的具体业务、使用对象及预期变化。不要把推进顺序、抽象阶段或内部口令当结论。'
    else if(/(?:[怎为]么|如何|什么|哪些|能否|谁来|哪一步|[？?])|(?:打通|补齐|消除).{0,24}(?:断点|堵点|闭环)/u.test(v))
      fix='对正式汇报，直接写明客户在哪个环节减少了什么操作，或拟采取的具体措施。保留指定的问答体。'
    else if(/(?:示意图?|截图|展示图?|效果图)$/u.test(v)&&/(?:界面|页面|入口|卡片|功能|操作|产品)/u.test(v))
      fix='说明图中能看到的功能和使用变化。图示性质和适用条件可放在图旁。'
    if(fix)warnings.push('汇报文风提醒（正式呈报时）第'+(i+1)+'页标题「'+v.slice(0,56)+'」。'+fix)
    if(warnings.length===6)break
  }
  return warnings
}

export async function previewPresentation(ctx:Context,config:OfficeRuntimeConfig,exec:ToolRunContext,payload:Record<string,unknown>){
  if(!exec.agent)throw new OfficeError('OFFICE_SESSION','办公任务需要当前会话。')
  const cwd=await ctx.workingDirectory.ensure(exec.agent,exec.signal)
  const input=JSON.stringify({...payload,mode:'previewTemplate',maxFileBytes:config.maxFileBytes})
  const {outcome,result}=await invokeEngine(ctx,config,exec,cwd,input)
  const data=JSON.parse(result?.text||'{}')
  if(outcome.exitCode!==0||result?.lossy||!Array.isArray(data.pages)||!data.pages.length){
    throw new OfficeError('OFFICE_PREVIEW','无法预排页面，请缩短过长内容并检查字段与图表。')
  }
  const checks=Array.isArray(payload.notes)?[...payload.notes]:[]
  if(payload.presentationMode==='discussion')checks.push(...reviewReportTitles(data.pages))
  return {...data,checks}
}

const messages: Record<string,string> = {
  DOCX_EDIT_NOT_FOUND: '正文或表格中未找到可编辑的精确文字。请核对原文。',
  DOCX_EDIT_AMBIGUOUS: '找到多处相同文字。请给出原文中的序号或更长的上下文。',
  DOCX_EDIT_FORMAT: '此文件结构不支持定点编辑。请另存为普通 DOCX 后重试。',
  DOCX_EDIT_CONFLICT: '多项修改指向同一段原文或范围重叠。请合并后重试。',
  SHAPE_CONFLICT: '同一对象被重复赋值，或与新页标题、正文位置冲突。请只保留一次填写。',
  SHAPES_REQUIRED: '请提供包含对象名称和文字的非空列表。',
  SHAPE_AMBIGUOUS: '多个对象同名，请指定页码或使用唯一对象名称。',
  SHAPE_NOT_FOUND: '该页没有指定名称的对象。请核对页码与对象名。',
  TITLE_MISSING: '选择的版式没有标题位置。请改用带标题的版式。',
  BODY_MISSING: '选择的版式没有正文位置。请改用带正文的版式。',
  EMPTY_SLIDE: '新页缺少标题和内容，请补充后重试。',
  TEXT_REQUIRED: '标题、正文和替换内容须为有效文字。仅明确删除原文时可传空字符串。',
  PPT_NOT_FOUND: '指定范围未找到原文。请核对页码、表格和文字。',
  INVALID_FILE: '文件结构无法重新打开。请检查格式与扩展名，或重新生成。',
  LAYOUT_INVALID: '版式编号或名称不存在。请先核对原稿的幻灯片版式。',
  OUTPUT_EXISTS: '同名文件已经存在，现有文件未覆盖。请使用新名称。',
  PAGINATION_LIMIT: '密表拆分后超过20页，请分册输出并保留续表。',
  OUTPUT_LIMIT: '输出文件超过大小上限，请拆分材料或压缩图片。',
  PUBLISH_UNSUPPORTED: '此目录不支持安全另存。请切换到本地可写工作区后重试。',
  OFFICE_ENGINE: '文件处理失败。请检查源文件、输入字段和操作类型。',
}
export function readReceipt(text:string): {digest?:string; summary?:string[]; error?:OfficeError} {
  let digest: string | undefined
  for (const line of text.trim().split(/\r?\n/u)) {
    let data
    try { data = JSON.parse(line) } catch { continue }
    if (!data || typeof data !== 'object') continue
    if (data.ok === false) {
      const key = typeof data.code === 'string' && Object.hasOwn(messages,data.code) ? data.code : 'OFFICE_ENGINE'
      const at = Number.isSafeInteger(data.operation) ? '第' + data.operation + '项操作未完成。' : ''
      return {error:new OfficeError(key,at+messages[key])}
    }
    if (typeof data.prepared === 'string' && /^[0-9a-f]{64}$/u.test(data.prepared)) digest = data.prepared
    if (data.ok === true && digest && data.digest === digest && Array.isArray(data.summary)
        && data.summary.every((v:unknown) => typeof v === 'string')) return {digest,summary:data.summary}
  }
  return {digest}
}
