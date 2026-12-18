import { BlockAssembler, isQuotaExceededError } from '@deepseek-ai/dsh-llm';
function failureReason(error) {
    const own = (value, key)=>value == null ? undefined : Object.getOwnPropertyDescriptor(value, key)?.value;
    try {
        for (const value of [
            error,
            own(error, 'failure')
        ]){
            const code = own(value, 'code');
            if (code === 'ACCOUNT_QUOTA' || code === 'QUOTA' || own(value, 'status') === 402) return 'quota';
            const message = typeof value === 'string' ? value : own(value, 'message');
            if (typeof message === 'string' && (/\b(?:ACCOUNT_QUOTA|HTTP\s+402)\b/i.test(message) || isQuotaExceededError(message))) return 'quota';
        }
    } catch  {}
    return 'failed';
}
export async function runEditorModel(ctx, exec, input) {
    const { agent, signal } = exec;
    if (signal.aborted) return {
        ok: false,
        reason: 'cancelled'
    };
    if (!agent?.session?.id) return {
        ok: false,
        reason: 'unavailable'
    };
    const { system, text, timeoutMs = 90_000, maxTokens = 24_576 } = input;
    if (typeof system !== 'string' || !system.trim() || typeof text !== 'string' || !text.trim() || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000 || !Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 32_768) {
        return {
            ok: false,
            reason: 'invalid'
        };
    }
    const deadline = new AbortController();
    const timer = setTimeout(()=>deadline.abort(), timeoutMs);
    const combined = AbortSignal.any([
        signal,
        deadline.signal
    ]);
    try {
        const route = agent.session.requestHeader?.()?.config ?? agent.model?.current?.();
        const llm = (agent.ctx ?? ctx).get('llm');
        if (!route?.provider || !route.model || !llm?.stream) return {
            ok: false,
            reason: 'unavailable'
        };
        const output = new BlockAssembler();
        const stream = llm.stream({
            provider: route.provider,
            model: route.model,
            ...route.reasoningEffort === undefined ? {} : {
                reasoningEffort: route.reasoningEffort
            },
            purpose: 'product-workbench-editor',
            sessionId: agent.session.id,
            system,
            messages: [
                {
                    role: 'user',
                    content: [
                        {
                            type: 'text',
                            text
                        }
                    ]
                }
            ],
            tools: [],
            maxTokens,
            signal: combined
        });
        let finished = false;
        for await (const chunk of stream){
            combined.throwIfAborted();
            if (finished) {
                if (chunk.type === 'usage') continue;
                return {
                    ok: false,
                    reason: 'incomplete',
                    detail: 'after-finish'
                };
            }
            finished = chunk.type === 'finish';
            output.push(chunk);
        }
        combined.throwIfAborted();
        if (!finished) return {
            ok: false,
            reason: 'incomplete',
            detail: 'missing-finish'
        };
        if (output.finish?.kind === 'aborted') return {
            ok: false,
            reason: 'cancelled'
        };
        if (output.finish?.kind === 'error') return {
            ok: false,
            reason: failureReason(output.finish.failure)
        };
        if (output.finish?.kind !== 'stop') {
            const kind = output.finish?.kind;
            return {
                ok: false,
                reason: 'incomplete',
                detail: kind === 'max-tokens' || kind === 'tool-calls' ? kind : 'unknown-finish'
            };
        }
        const blocks = output.blocks();
        if (blocks.some((b)=>b.type !== 'text' && b.type !== 'reasoning')) return {
            ok: false,
            reason: 'incomplete',
            detail: 'unexpected-block'
        };
        const answer = blocks.flatMap((b)=>b.type === 'text' ? [
                b.text
            ] : []).join('').trim();
        return answer ? {
            ok: true,
            text: answer,
            model: route.model
        } : {
            ok: false,
            reason: 'incomplete',
            detail: blocks.some((b)=>b.type === 'reasoning') ? 'reasoning-only' : 'empty'
        };
    } catch (error) {
        return {
            ok: false,
            reason: signal.aborted ? 'cancelled' : deadline.signal.aborted ? 'timeout' : failureReason(error)
        };
    } finally{
        clearTimeout(timer);
    }
}
