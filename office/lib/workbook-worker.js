import { parentPort, workerData } from 'node:worker_threads';
import { applyXlsxOperations } from './xlsx.js';
import { renderExcelWorkbookFromTemplate } from './excel-generate.js';
if (parentPort) {
    const port = parentPort;
    const request = workerData;
    try {
        const result = request.kind === 'edit' ? await applyXlsxOperations(Buffer.from(request.input), request.edits, (stage)=>port.postMessage({
                stage
            })) : await renderExcelWorkbookFromTemplate(request.spec);
        port.postMessage({
            result
        });
    } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 600) : '无法处理工作簿，请检查文件及填写内容。';
        port.postMessage({
            message
        });
    }
}
