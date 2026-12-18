/** Owner-gated click-through from completed answers to freshly authorized source lines. */
import { useEffect, useRef, useState } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import type { KnowledgeExcerpt } from '../types.ts'
import { sourceMarkers, sourceWindowMatches, sourceWindowPayload, type KnowledgeSourceReceipt } from '../citation.ts'
import type {} from './citation-definition.ts'
import css from './KnowledgePage.module.css'

/** Session-local retrieval receipts, with the existing owner-only Remote. */
export interface CitationCardsInjected {
  api: TypertRemoteNamespaceMap['productPmKnowledge']
  keyedHooks: { sources: (turn: string) => ObservableSnapshot<readonly KnowledgeSourceReceipt[]> }
}

/** Re-read on every click; a deleted, changed or denied source never falls back to logged text. */
export function CitationCards({ turn, useSources, api, t }: PropsRuntime<'conversation.chat.turnTail'> & InjectFace<CitationCardsInjected> & PropsLocale<'productPmKnowledge'>) {
  const receipts = useSources(String(turn.turn))
  const [open, setOpen] = useState(false)
  const [excerpt, setExcerpt] = useState<KnowledgeExcerpt>()
  const [status, setStatus] = useState<'loading' | 'sourceUnavailable' | 'sourceChanged'>()
  const [change, setChange] = useState<string>()
  const generation = useRef(0)
  useEffect(() => () => { generation.current++ }, [])
  async function show(citation: KnowledgeSourceReceipt): Promise<void> {
    const current = ++generation.current
    setOpen(true); setExcerpt(undefined); setChange(undefined); setStatus('loading')
    try {
      const result = await api.documentGet(citation.documentId, citation.startLine, citation.endLine - citation.startLine + 1, citation.startOffset ?? 0)
      if (current !== generation.current) return
      if (!result.ok) { setStatus('sourceUnavailable'); return }
      if (citation.fileName !== result.value.fileName || (citation.sourceVersion && result.value.sourceVersion !== citation.sourceVersion)) {
        setChange(t('versionChanged', { oldName: citation.fileName, newName: result.value.fileName }))
        setStatus(undefined)
        return
      }
      if (!sourceWindowMatches(result.value, citation)) { setStatus('sourceChanged'); return }
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sourceWindowPayload(result.value, !citation.sourceVersion)))
      if (current !== generation.current) return
      const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
      if (hash !== citation.sourceDigest) { setStatus('sourceChanged'); return }
      if (!citation.sourceVersion) setChange(t('legacyCitation'))
      setExcerpt(result.value); setStatus(undefined)
    } catch { if (current === generation.current) setStatus('sourceUnavailable') }
  }
  if (receipts === undefined || receipts.length === 0) return null
  const sources = [...new Map(receipts.map(item => [`${item.documentId}:${item.startLine}:${item.endLine}:${item.sourceDigest}`, item])).values()]
  const marks = sourceMarkers(sources)
  return <section aria-label={t('answerSources')} data-knowledge-sources>
    <p className={css.secondary}>{t('answerSources')}</p>
    <div className={css.row}>{sources.map((item,index) => <Button key={`${item.documentId}:${item.startLine}:${item.sourceDigest}`}
      variant="outline" size="sm" onClick={() => { void show(item) }}>
      {marks[index] && <bdi>{marks[index]} · </bdi>}{item.fileName} · {t('lines', { start: item.startLine, end: item.endLine })}
    </Button>)}</div>
    <Modal open={open} onClose={() => { generation.current++; setOpen(false); setExcerpt(undefined); setStatus(undefined) }}
      title={excerpt?.fileName ?? t('source')} closeLabel={t('close')}>
      {change && <p role="alert">{change}</p>}
      {status !== undefined && <p role={status === 'loading' ? 'status' : 'alert'}>{t(status)}</p>}
      {excerpt !== undefined && <>
        <p>{t('lines', { start: excerpt.startLine, end: excerpt.endLine })}</p>
        <ol className={css.source} start={excerpt.startLine}>
          {excerpt.lines.map((text, index) => <li key={excerpt.startLine + index}>{text}</li>)}
        </ol>
        {excerpt.truncated && <p>{t('truncated')}</p>}
      </>}
    </Modal>
  </section>
}
