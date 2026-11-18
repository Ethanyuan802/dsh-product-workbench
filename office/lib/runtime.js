import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HarnessError } from '@deepseek-ai/dsh-llm';
export class OfficeError extends HarnessError {
    constructor(code, message, options){
        super(message, code, options);
        this.name = 'OfficeError';
    }
}
export function outputFilename(value, extension) {
    const filename = value.trim();
    if (!filename || /[\\/\u0000-\u001f:*?"<>|]/u.test(filename) || filename === '.' || filename === '..' || filename.length > 180) {
        throw new OfficeError('OFFICE_OUTPUT_NAME', '输出名称必须是有效文件名，不能包含目录。');
    }
    if (filename.toLowerCase().endsWith(extension)) return filename;
    if (filename.includes('.')) throw new OfficeError('OFFICE_OUTPUT_NAME', `输出文件扩展名必须是 ${extension}。`);
    return filename + extension;
}
export function packagedInterpreter() {
    if (process.platform === 'win32' && process.arch === 'x64') {
        return fileURLToPath(new URL('../runtime/win-x64/python.exe', import.meta.url));
    }
    if (process.platform === 'darwin' && process.arch === 'arm64') {
        return fileURLToPath(new URL('../runtime/mac-arm64/bin/python3', import.meta.url));
    }
    throw new OfficeError('OFFICE_PLATFORM_UNSUPPORTED', '当前平台没有内置的通用办公运行组件。');
}
export async function checkRuntime(config) {
    if (!isAbsolute(config.python) || !isAbsolute(config.assetRoot)) throw new OfficeError('OFFICE_CONFIG', '办公解释器与资产目录必须是绝对路径。');
    for (const value of [
        config.timeoutMs,
        config.maxFileBytes,
        config.maxPayloadBytes,
        config.graceMs
    ]){
        if (!Number.isSafeInteger(value) || value <= 0) throw new OfficeError('OFFICE_CONFIG', '办公运行限额必须是正整数。');
    }
    if (config.timeoutMs > 2147483647 || config.graceMs > 2147483647) throw new OfficeError('OFFICE_CONFIG', '办公执行时限超过计时器支持范围。');
    for (const path of [
        config.python,
        join(config.assetRoot, 'office_engine.py')
    ]){
        try {
            if (!(await stat(path)).isFile()) throw new OfficeError('OFFICE_CONFIG', '办公运行资源缺失，请修复产品配置后重试。');
            await access(path, path === config.python ? constants.X_OK : constants.R_OK);
        } catch (cause) {
            throw new OfficeError('OFFICE_CONFIG', '办公运行资源缺失或不可读，请修复产品配置后重试。', {
                cause
            });
        }
    }
}
async function readAttachedDocument(ctx, agent, path, signal, maxBytes) {
    const store = ctx.get('attachments');
    if (!store) return undefined;
    for (const message of agent.session.deriveMessages()){
        if (message.role !== 'user' || message.source.kind !== 'user') continue;
        for (const block of message.content){
            signal.throwIfAborted();
            if (block.type !== 'file') continue;
            const ref = block.attachment;
            let hostPath;
            try {
                hostPath = store.fileHostPath(ref);
            } catch  {
                continue;
            }
            if (hostPath === undefined || ctx.fs.processPathFromHostPath(hostPath) !== path) continue;
            if (ref.bytes > maxBytes) throw new OfficeError('OFFICE_INPUT_LIMIT', '源文件超过办公处理大小限制，请拆分文档。');
            const chunks = [];
            let total = 0;
            try {
                for await (const bytes of store.readFileStream(ref, signal)){
                    total += bytes.byteLength;
                    if (total > maxBytes) throw new OfficeError('OFFICE_INPUT_LIMIT', '源文件超过办公处理大小限制，请拆分文档。');
                    chunks.push(Buffer.from(bytes));
                }
            } catch (cause) {
                signal.throwIfAborted();
                if (cause instanceof OfficeError) throw cause;
                throw new OfficeError('OFFICE_INPUT', '无法读取已上传的源文档，请重新上传后重试。', {
                    cause
                });
            }
            if (total !== ref.bytes) throw new OfficeError('OFFICE_INPUT', '附件读取不完整，请重新上传源文档。');
            return Buffer.concat(chunks, total);
        }
    }
    return undefined;
}
export async function readInput(ctx, exec, path, config) {
    if (!exec.agent) throw new OfficeError('OFFICE_SESSION', '办公任务需要当前会话。');
    const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal);
    const target = await ctx.fs.resolve(path, {
        cwd,
        signal: exec.signal
    });
    const root = await ctx.fs.resolve(cwd, {
        cwd,
        signal: exec.signal
    });
    if (!ctx.fs.contains(root, target)) {
        const attachment = await readAttachedDocument(ctx, exec.agent, path, exec.signal, config.maxFileBytes);
        if (attachment !== undefined) return attachment;
        throw new OfficeError('OFFICE_INPUT_PATH', '请选择当前工作区文件，或在当前对话上传源文档。');
    }
    if ((await ctx.fs.lstat(path, {
        cwd
    }, exec.signal))?.type !== 'file') {
        throw new OfficeError('OFFICE_INPUT', '请选择工作区中的普通 Office 文件；不支持目录或符号链接。');
    }
    const info = await ctx.fs.stat(target, exec.signal);
    if (!info || info.type !== 'file') throw new OfficeError('OFFICE_INPUT', '未找到输入文件，请上传或选择现有文件。');
    return Buffer.from(await ctx.fs.readBytes(target, exec.signal, config.maxFileBytes));
}
export async function runOffice(ctx, config, exec, filename, payload) {
    if (!exec.agent) throw new OfficeError('OFFICE_SESSION', '办公任务需要当前会话。');
    exec.signal.throwIfAborted();
    const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal);
    const policy = ctx.sandboxPolicy.resolve({
        session: exec.agent.session
    });
    if (policy.mode === 'read-only') throw new OfficeError('OFFICE_READ_ONLY', '当前会话只读，无法生成文件。请通过权限面板选择允许工作区写入后重试。');
    const root = await ctx.fs.resolve(cwd, {
        cwd,
        signal: exec.signal
    });
    const target = await ctx.fs.resolve(filename, {
        cwd,
        signal: exec.signal
    });
    if (!ctx.fs.contains(root, target)) throw new OfficeError('OFFICE_OUTPUT_PATH', '输出文件必须位于当前工作区。');
    if (await ctx.fs.lstat(filename, {
        cwd
    }, exec.signal)) throw new OfficeError('OFFICE_OUTPUT_EXISTS', '同名文件已存在，请使用新名称；现有文件保持不变。');
    const outputPath = ctx.fs.processPath(target);
    const input = JSON.stringify({
        ...payload,
        outputPath,
        maxFileBytes: config.maxFileBytes
    });
    if (Buffer.byteLength(input) > config.maxPayloadBytes) throw new OfficeError('OFFICE_INPUT_LIMIT', '办公任务内容超出大小限制，请拆分任务。');
    try {
        await checkRuntime(config);
    } catch (cause) {
        exec.signal.throwIfAborted();
        throw new OfficeError('OFFICE_RUNTIME_UNAVAILABLE', '办公组件缺失或不可访问，文件未交付。请修复工作台办公组件后重试。', {
            cause
        });
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([
        exec.signal,
        controller.signal
    ]);
    const timer = setTimeout(()=>{
        controller.abort(new OfficeError('OFFICE_TIMEOUT', '办公处理超时，请缩小文件或拆分操作后重试。'));
    }, config.timeoutMs);
    try {
        const command = [
            config.python,
            '-I',
            '-B',
            join(config.assetRoot, 'office_engine.py')
        ];
        const argv = policy.mode === 'danger-full-access' ? command : (await ctx.sandbox.confine(command, {
            ...policy,
            mode: policy.mode
        }, signal)).argv;
        signal.throwIfAborted();
        const child = ctx.subprocess.spawn({
            argv,
            cwd,
            signal,
            graceMs: config.graceMs,
            stdio: {
                stdin: {
                    data: input
                },
                stdout: {
                    maxBytes: 65536
                },
                stderr: {
                    maxBytes: 8192
                }
            }
        });
        const outcome = await (async ()=>{
            try {
                return await child.done;
            } finally{
                child.terminate();
                await child.waitForExit();
            }
        })();
        signal.throwIfAborted();
        const result = child.collected.stdout?.readFrom(0);
        if (outcome.exitCode !== 0 || !result || result.lossy) throw new OfficeError('OFFICE_ENGINE', '办公处理失败，文件未交付。请检查输入内容；如已存在同名文件，请换名重试。');
        const parsed = JSON.parse(result.text);
        if (payload.mode === 'editDocument' && parsed && typeof parsed === 'object' && 'ok' in parsed && parsed.ok === false && 'code' in parsed) {
            if (parsed.code === 'DOCX_EDIT_NOT_FOUND') throw new OfficeError(parsed.code, '正文或表格中未找到可编辑的精确文字。请核对原文。');
            if (parsed.code === 'DOCX_EDIT_AMBIGUOUS') throw new OfficeError(parsed.code, '找到多处相同文字。请提供更长的原文，或确认要修改第几处。');
            if (parsed.code === 'DOCX_EDIT_FORMAT') throw new OfficeError(parsed.code, '此 Word 文件的结构或大小不支持定点编辑，请另存为普通 DOCX 后重试。');
        }
        if (!parsed || typeof parsed !== 'object' || !('ok' in parsed) || parsed.ok !== true || !('summary' in parsed) || !Array.isArray(parsed.summary) || !parsed.summary.every((line)=>typeof line === 'string')) {
            throw new OfficeError('OFFICE_ENGINE_OUTPUT', '办公组件返回无效结果，文件未交付，请修复运行环境后重试。');
        }
        const bytes = await ctx.fs.readBytes(target, signal, config.maxFileBytes);
        const valid = filename.toLowerCase().endsWith('.pdf') ? Buffer.from(bytes.subarray(0, 5)).toString() === '%PDF-' : bytes.length >= 4 && bytes[0] === 80 && bytes[1] === 75;
        if (!valid) throw new OfficeError('OFFICE_INVALID_FILE', '生成文件校验失败，不能作为成果交付。');
        return {
            path: outputPath,
            fileName: filename,
            size: bytes.length,
            summary: parsed.summary
        };
    } finally{
        clearTimeout(timer);
    }
}
