import { Worker } from 'node:worker_threads';
import { OfficeError } from './runtime.js';
export async function workbookTask(request, signal, timeoutMs, progress) {
    signal.throwIfAborted();
    const extension = import.meta.url.endsWith('.ts') ? 'ts' : 'js';
    const worker = new Worker(new URL('./workbook-worker.' + extension, import.meta.url), {
        workerData: request,
        env: {},
        execArgv: [],
        resourceLimits: {
            maxOldGenerationSizeMb: 512
        }
    });
    let timer;
    let abort = ()=>{};
    try {
        return await new Promise((resolve, reject)=>{
            abort = ()=>reject(signal.reason);
            signal.addEventListener('abort', abort, {
                once: true
            });
            timer = setTimeout(()=>reject(new OfficeError('OFFICE_TIMEOUT', '工作簿处理超时，本次未另存。请减少行数后再试。')), timeoutMs);
            worker.on('message', ({ stage, result, message })=>{
                if (stage) {
                    progress?.(stage);
                    return;
                }
                if (result) resolve({
                    ...result,
                    buffer: Buffer.from(result.buffer)
                });
                else reject(new OfficeError('OFFICE_WORKBOOK_INPUT', message));
            });
            worker.on('error', (cause)=>reject(new OfficeError('OFFICE_WORKBOOK_ENGINE', '工作簿处理进程出错，请检查可用内存及工作台安装。', {
                    cause
                })));
            worker.once('exit', ()=>reject(new OfficeError('OFFICE_WORKBOOK_EXIT', '工作簿处理意外结束，文件未另存。')));
        });
    } finally{
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        await worker.terminate();
    }
}
