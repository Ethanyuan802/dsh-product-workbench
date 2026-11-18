/** Knowledge imports, collections, search and cited excerpts in the Web shell. */
import { useEffect, useRef, useState } from 'react'
import { Button, IconArchiveOutlineRegular, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { RemoteResult, TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import type { CollectionId, DocumentId, KnowledgeCitation, KnowledgeDocument, KnowledgeExcerpt, KnowledgeHit, KnowledgeListing, UploadId } from '../types.ts'
import { en, type KnowledgeLocaleKey } from './locales.ts'
import css from './KnowledgePage.module.css'

type Api = TypertRemoteNamespaceMap['productPmKnowledge']
type Locale = PropsLocale<'productPmKnowledge'>
type Confirm = { kind: 'collection'; id: CollectionId; name: string } | { kind: 'document'; document: KnowledgeDocument }
type Pending = { cancel: AbortController; uploadId?: UploadId }

function unwrap<T>(result: RemoteResult<T>): T {
  if (result.ok) return result.value
  throw result.error
}

function encode(bytes: Uint8Array): string {
  let binary = ''
  for (let start = 0; start < bytes.length; start += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 16_384))
  }
  return btoa(binary)
}

/**
 * Render the icon inside the existing sidebar panel button.
 * @param props - icon size chosen by the sidebar.
 * @returns the standard archive icon.
 */
export function KnowledgeIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconArchiveOutlineRegular size={size} />
}

/**
 * Render the library's owner controls and source viewer.
 * @param props - localized slot properties and mounted Remote methods.
 * @returns the library panel.
 */
export function KnowledgePage({ t, api }: PropsRuntime<'main'> & Locale & InjectFace<{ api: Api }>) {
  const [listing, setListing] = useState<KnowledgeListing>()
  const [filter, setFilter] = useState('')
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<KnowledgeHit[]>()
  const [excerpt, setExcerpt] = useState<KnowledgeExcerpt>()
  const [collectionDialog, setCollectionDialog] = useState<'create' | 'rename'>()
  const [name, setName] = useState('')
  const [confirm, setConfirm] = useState<Confirm>()
  const [failure, setFailure] = useState<KnowledgeLocaleKey>()
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [loadFailure, setLoadFailure] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const replacementInput = useRef<HTMLInputElement>(null)
  const replacementId = useRef<DocumentId>()
  const pending = useRef<Pending>()
  const collection = filter === 'unfiled' ? null : filter ? filter as CollectionId : undefined
  const selected = listing?.collections.find(item => item.collectionId === collection)

  useEffect(() => {
    let active = true
    setLoadFailure(false)
    void api.list(collection, offset, 20).then(unwrap).then(
      (result) => { if (active) setListing(result) },
      () => { if (active) setLoadFailure(true) },
    )
    return () => { active = false }
  }, [api, collection, offset, revision])

  useEffect(() => () => {
    const current = pending.current
    current?.cancel.abort()
    if (current?.uploadId !== undefined) {
      void api.cancelUpload(current.uploadId).catch(() => { setFailure('failure') })
    }
  }, [api])

  function refresh(): void {
    setRevision(value => value + 1)
    setHits(undefined)
  }

  function choose(value: string): void {
    setFilter(value)
    setOffset(0)
    setHits(undefined)
  }

  async function act(work: () => Promise<void>): Promise<void> {
    setBusy(true)
    setFailure(undefined)
    try {
      await work()
    } catch (error) {
      const details = error instanceof Error && 'details' in error ? error.details : undefined
      const reason = details !== null && typeof details === 'object' && 'reason' in details ? details.reason : undefined
      setFailure(typeof reason === 'string' && Object.hasOwn(en, reason) ? reason as KnowledgeLocaleKey : 'failure')
    } finally {
      setBusy(false)
    }
  }

  function cancelImport(): void {
    const current = pending.current
    current?.cancel.abort()
    if (current?.uploadId !== undefined) {
      void api.cancelUpload(current.uploadId).catch(() => { setFailure('failure') })
    }
  }

  async function importFile(file: File, documentId?: DocumentId): Promise<void> {
    const upload: Pending = { cancel: new AbortController() }
    pending.current = upload
    setUploading(true)
    try {
      await act(async () => {
        const receipt = unwrap(await (documentId === undefined
          ? api.beginUpload(file.name, file.size, collection)
          : api.beginSourceReplacement(documentId, file.name, file.size)))
        upload.uploadId = receipt.uploadId
        const signal = upload.cancel.signal
        let committed = false
        try {
          for (let index = 0; index < file.size;) {
            signal.throwIfAborted()
            const bytes = new Uint8Array(await file.slice(index, index + receipt.chunkBytes).arrayBuffer())
            signal.throwIfAborted()
            index = unwrap(await api.appendUpload(receipt.uploadId, index, encode(bytes)))
          }
          signal.throwIfAborted()
          unwrap(await api.finishUpload(receipt.uploadId))
          committed = true
          setOffset(0)
        } catch (error) {
          if (!signal.aborted) throw error
        } finally {
          if (!committed) await api.cancelUpload(receipt.uploadId)
          refresh()
        }
      })
    } finally {
      setUploading(false)
      pending.current = undefined
    }
  }

  function openSource(item: Pick<KnowledgeCitation, 'documentId' | 'startLine'>): void {
    void act(async () => { setExcerpt(unwrap(await api.documentGet(item.documentId, item.startLine, 40))) })
  }

  function editCollection(kind: 'create' | 'rename'): void {
    setName(kind === 'rename' ? selected?.name ?? '' : '')
    setCollectionDialog(kind)
  }

  function saveCollection(): void {
    const value = name.trim()
    if (!value) return
    void act(async () => {
      const result = collectionDialog === 'rename' && selected !== undefined
        ? await api.renameCollection(selected.collectionId, value) : await api.createCollection(value)
      choose(unwrap(result).collectionId)
      setCollectionDialog(undefined)
      refresh()
    })
  }

  function deleteSelected(): void {
    if (confirm === undefined) return
    void act(async () => {
      if (confirm.kind === 'collection') {
        unwrap(await api.deleteCollection(confirm.id))
        choose('unfiled')
      } else {
        unwrap(await api.deleteDocument(confirm.document.documentId))
        if (listing?.documents.length === 1 && offset > 0) setOffset(Math.max(0, offset - 20))
      }
      setConfirm(undefined)
      refresh()
    })
  }

  const collections = listing?.collections ?? []
  const lineLabel = (item: KnowledgeCitation): string => t('lines', { start: item.startLine, end: item.endLine })

  return <main className={css.page} aria-label={t('title')}>
    <div className={css.body}>
      <div className={css.controls}>
        <div>
          <h1 className={css.title}>{t('title')}</h1>
          <p className={css.secondary}>{t('description')}</p>
        </div>
        <div className={css.row}>
          <input ref={fileInput} type="file" hidden accept=".txt,.md,.csv,.pdf,.docx,.xlsx,.pptx"
            aria-label={t('upload')} onChange={(event) => {
              const file = event.currentTarget.files?.item(0)
              event.currentTarget.value = ''
              if (file != null) void importFile(file)
            }} />
          <input ref={replacementInput} type="file" hidden accept=".txt,.md,.csv,.pdf,.docx,.xlsx,.pptx"
            aria-label={t('replaceSource')} onChange={(event) => {
              const file = event.currentTarget.files?.item(0)
              const id = replacementId.current
              event.currentTarget.value = ''
              replacementId.current = undefined
              if (file != null && id !== undefined) void importFile(file, id)
            }} />
          <Button variant="primary" disabled={busy} onClick={() => { fileInput.current?.click() }}>{t('upload')}</Button>
          {uploading && <><span role="status">{t('uploading')}</span><Button onClick={cancelImport}>{t('cancel')}</Button></>}
        </div>
      </div>
      <div className={css.controls}>
        <div className={css.row}>
          <label className={css.row}>
            {t('collection')}
            <select className={css.select} value={filter} disabled={busy} onChange={(event) => { choose(event.target.value) }}>
              <option value="">{t('all')}</option>
              <option value="unfiled">{t('unfiled')}</option>
              {collections.map(item => <option key={item.collectionId} value={item.collectionId}>{item.name}</option>)}
            </select>
          </label>
          <Button size="sm" disabled={busy} onClick={() => { editCollection('create') }}>{t('create')}</Button>
          {selected !== undefined && <>
            <Button size="sm" disabled={busy} onClick={() => { editCollection('rename') }}>{t('rename')}</Button>
            <Button size="sm" disabled={busy} onClick={() => { setConfirm({ kind: 'collection', id: selected.collectionId, name: selected.name }) }}>
              {t('deleteCollection')}
            </Button>
          </>}
        </div>
        <form className={css.search} onSubmit={(event) => {
          event.preventDefault()
          if (!busy && query.trim()) void act(async () => { setHits(unwrap(await api.search(query, collection, 12))) })
        }}>
          <Input aria-label={t('query')} placeholder={t('query')} value={query} maxLength={512} onChange={(event) => { setQuery(event.target.value) }} />
          <Button type="submit" variant="outline" disabled={busy || !query.trim()}>{t('search')}</Button>
          {hits !== undefined && <Button disabled={busy} onClick={() => { setHits(undefined); setQuery('') }}>{t('clear')}</Button>}
        </form>
      </div>
      <p className={css.secondary}>{t('replacementHint')}</p>
      {(failure || loadFailure) && <div className={css.row} role="alert">
        {t(failure ?? 'failure')}{loadFailure && <Button onClick={refresh}>{t('retry')}</Button>}
      </div>}
      {hits !== undefined ? (hits.length > 0
        ? <ul className={css.list}>{hits.map((item, index) => <li className={css.item} key={`${item.documentId}:${item.startLine}:${index}`}>
          <span className={css.name}>{item.fileName} · {lineLabel(item)}</span>
          <p className={css.snippet}>{item.snippet}</p>
          <div><Button size="sm" variant="outline" disabled={busy} onClick={() => { openSource(item) }}>{t('source')}</Button></div>
        </li>)}</ul> : <p className={css.secondary}>{t('noHits')}</p>)
        : listing === undefined ? (!loadFailure && <p role="status">{t('loading')}</p>)
          : listing.documents.length === 0 ? <p className={css.secondary}>{t('empty')}</p>
            : <ul className={css.list}>{listing.documents.map(item => <li className={css.item} key={item.documentId}>
              <span className={css.name}>{item.fileName}</span>
              <span className={css.secondary}>{t(item.status)}{item.issue === null ? '' : ' · ' + t(item.issue)}</span>
              <div className={css.row}>
                <Button size="sm" variant="outline" disabled={busy || item.status !== 'indexed'}
                  onClick={() => { openSource({ documentId: item.documentId, startLine: 1 }) }}>{t('source')}</Button>
                <Button size="sm" disabled={busy} onClick={() => {
                  void act(async () => { unwrap(await api.reindex(item.documentId)); refresh() })
                }}>{t('reindex')}</Button>
                <Button size="sm" disabled={busy} onClick={() => {
                  replacementId.current = item.documentId
                  replacementInput.current?.click()
                }}>{t('replaceSource')}</Button>
                <select className={css.select} aria-label={t('move')} value={item.collectionId ?? ''} disabled={busy}
                  onChange={(event) => {
                    const value = event.target.value
                    void act(async () => {
                      unwrap(await api.moveDocument(item.documentId, value ? value as CollectionId : null))
                      refresh()
                    })
                  }}>
                  <option value="">{t('unfiled')}</option>
                  {collections.map(group => <option value={group.collectionId} key={group.collectionId}>{group.name}</option>)}
                </select>
                <Button size="sm" disabled={busy} onClick={() => { setConfirm({ kind: 'document', document: item }) }}>{t('delete')}</Button>
              </div>
            </li>)}</ul>}
      {hits === undefined && listing !== undefined && (offset > 0 || listing.nextOffset !== null) && <div className={css.row}>
        <Button size="sm" disabled={offset === 0 || busy} onClick={() => { setOffset(Math.max(0, offset - 20)) }}>{t('previous')}</Button>
        <Button size="sm" disabled={listing.nextOffset === null || busy} onClick={() => { setOffset(listing.nextOffset ?? offset) }}>{t('next')}</Button>
      </div>}
    </div>
    <Modal open={collectionDialog !== undefined} onClose={() => { if (!busy) setCollectionDialog(undefined) }}
      title={t(collectionDialog === 'rename' ? 'rename' : 'create')} closeLabel={t('close')}>
      <form className={css.row} onSubmit={(event) => { event.preventDefault(); saveCollection() }}>
        <Input aria-label={t('collectionName')} data-modal-autofocus value={name} maxLength={80} onChange={(event) => { setName(event.target.value) }} />
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>{t(collectionDialog === 'rename' ? 'rename' : 'create')}</Button>
      </form>
      {failure && <p role="alert">{t(failure)}</p>}
    </Modal>
    <Modal open={confirm !== undefined} onClose={() => { if (!busy) setConfirm(undefined) }} tone="warning"
      title={t(confirm?.kind === 'collection' ? 'deleteCollection' : 'deleteDocument')} closeLabel={t('close')}
      description={t(confirm?.kind === 'collection' ? 'deleteCollectionDetail' : 'deleteDocumentDetail')}
      footer={<Button variant="outline" disabled={busy} onClick={deleteSelected}>{t('delete')}</Button>}>
      <p>{confirm?.kind === 'collection' ? confirm.name : confirm?.document.fileName}</p>
      {failure && <p role="alert">{t(failure)}</p>}
    </Modal>
    <Modal open={excerpt !== undefined} onClose={() => { setExcerpt(undefined) }} title={excerpt?.fileName ?? t('source')} closeLabel={t('close')}>
      {excerpt !== undefined && <>
        <p className={css.secondary}>{lineLabel(excerpt)}</p>
        <ol className={css.source} start={excerpt.startLine}>
          {excerpt.lines.map((line, index) => <li key={excerpt.startLine + index}>{line}</li>)}
        </ol>
        {excerpt.truncated && <p className={css.secondary}>{t('truncated')}</p>}
        {failure && <p role="alert">{t(failure)}</p>}
        {excerpt.nextLine !== null && <Button size="sm" disabled={busy} onClick={() => {
          if (excerpt.nextLine !== null) openSource({ documentId: excerpt.documentId, startLine: excerpt.nextLine })
        }}>{t('nextLines')}</Button>}
      </>}
    </Modal>
  </main>
}
