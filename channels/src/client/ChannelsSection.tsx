/** Only the password field holds its unsubmitted secret. */
import { useEffect, useId, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import { liveLogin, type ChannelPageState, type ChannelSettingsController } from './controller.ts'
import type { ChannelLocaleKey } from './locales.ts'
import type { AccountView, LoginView } from '../types.ts'
import styles from './ChannelsSection.module.css'

export interface ChannelsSectionInjected {
  hooks: { page: ChannelSettingsController['store'] }
  controller: Pick<ChannelSettingsController, 'refresh' | 'start' | 'cancel' | 'verify' | 'resume' | 'update' | 'saveDingTalk' | 'retryAccount' | 'retryDelivery'>
  t: (key: ChannelLocaleKey) => string
}
export type ChannelsSectionProps = InjectFace<ChannelsSectionInjected>
type Translate = ChannelsSectionProps['t']
type Section = Pick<ChannelsSectionProps, 't' | 'controller'> & { state: ChannelPageState }
const statusKeys: Record<LoginView['state'], ChannelLocaleKey> = {
  waiting: 'waiting', scanned: 'scanned', 'verification-required': 'verificationRequired', saving: 'saving',
  confirmed: 'confirmed', expired: 'expired', blocked: 'blocked', cancelled: 'cancelled', error: 'error',
}
const list = (value: string) => [...new Set(value.split(/[,，\r\n]/).map(item => item.trim()).filter(Boolean))]
const draftFor = (account?: AccountView) => ({
  allowFrom: account?.allowFrom.join('\n') ?? '', groupAllowFrom: account?.groupAllowFrom.join('\n') ?? '',
  groupPolicy: account?.groupPolicy ?? 'disabled', enabled: account?.enabled ?? false,
  allowSending: account?.allowSending ?? false, autoReply: !!account?.allowSending && !!account?.autoReply,
})
type Draft = ReturnType<typeof draftFor>
const toPolicy = (draft: Draft) => ({
  allowFrom: list(draft.allowFrom), groupAllowFrom: list(draft.groupAllowFrom), groupPolicy: draft.groupPolicy,
})
function listError(items: string[], empty?: ChannelLocaleKey): ChannelLocaleKey | undefined {
  if (items.length > 1000 || items.some(item => item.length > 256)) return 'invalidList'
  return items.length ? undefined : empty
}
function validatePolicy(form: HTMLFormElement): boolean {
  const invalid = form.querySelector<HTMLElement>('[aria-invalid="true"]')
  invalid?.focus()
  return !invalid
}

function Notice({ t, state, target }: Pick<Section, 't' | 'state'> & { target: string }) {
  const { notice } = state
  if (notice?.target !== target) return null
  return <p role={notice.failed ? 'alert' : 'status'} className={notice.failed ? styles.error : styles.hint}>{t(notice.key)}</p>
}

function IdList({ t, name, value, disabled, required, set }: {
  t: Translate; name: 'allowFrom' | 'groupAllowFrom'; value: string; disabled: boolean; required: boolean; set: (value: string) => void
}) {
  const id = useId(), senders = name === 'allowFrom', values = list(value)
  const issue = listError(values, required ? (senders ? 'missingSenders' : 'missingGroups') : undefined)
  return <div className={styles.field}>
    <label htmlFor={id}>{t(senders ? 'senders' : 'groups')}</label>
    <textarea id={id} name={name} value={value} disabled={disabled} rows={2}
      aria-invalid={!!issue} aria-describedby={issue ? id + '-error' : undefined} onChange={e => set(e.target.value)} />
    {issue && <div id={id + '-error'} role="alert" className={styles.error}>{t(issue)}</div>}
    {senders && <div className={styles.hint}>{t('sendersHint')}</div>}
    {values.length > 0 && <div className={styles.preview}>
      <span aria-live="polite">{t('recognized')} {values.length}</span>
      {values.map(value => <bdi key={value}>{value}</bdi>)}
    </div>}
  </div>
}

function PolicyFields({ t, draft, set, disabled, ding }: {
  t: Translate; draft: Draft; disabled: boolean; ding: boolean; set: (changes: Partial<Draft>) => void
}) {
  return <>
    <IdList t={t} name="allowFrom" value={draft.allowFrom} required={draft.enabled} disabled={disabled} set={allowFrom => set({ allowFrom })} />
    <div className={styles.field}>
      <label className={styles.fieldLabel}>{t('groupPolicy')}
        <select name="groupPolicy" value={draft.groupPolicy} disabled={disabled} onChange={e => set({ groupPolicy: e.target.value as Draft['groupPolicy'] })}>
          <option value="disabled">{t('disabledGroups')}</option><option value="allowlist">{t('allowlistGroups')}</option><option value="open">{t('openGroups')}</option>
        </select>
      </label>
      {ding && <div className={styles.hint}>{t('dingScope')}</div>}
    </div>
    {draft.groupPolicy === 'allowlist' && <IdList t={t} name="groupAllowFrom" value={draft.groupAllowFrom} required disabled={disabled}
      set={groupAllowFrom => set({ groupAllowFrom })} />}
  </>
}

function AccountEditor({ t, state, controller, account }: Section & { account: AccountView }) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const data = draft ?? draftFor(account)
  const set = (patch: Partial<Draft>) => setDraft({ ...data, ...patch })
  // The controller may finish refreshing before React has committed the saved draft.
  const [submitting, setSubmitting] = useState(false)
  const saving = state.saving || submitting, ding = account.kind === 'dingtalk'
  const retry = account.enabled && (account.state === 'error' || account.state === 'stopped')
  const pending = !account.applied
  const changed = draft && JSON.stringify({ ...draft, ...toPolicy(draft) }) !==
    JSON.stringify({ ...draftFor(account), ...toPolicy(draftFor(account)) })
  return <section className={styles.section}>
    <div className={styles.row}>
      <h3>{t(ding ? 'dingAccount' : 'weixinAccount')} · {account.id}</h3>
      {changed && <span className={styles.hint}>{t('draft')}</span>}
    </div>
    <p className={styles.status} role="status">
      {t(account.configured ? 'configured' : 'missing')} · {t(account.enabled ? 'receiveOn' : 'receiveOff')} · {t(account.autoReply && account.allowSending ? 'autoOn' : 'autoOff')}
    </p>
    <div className={styles.row}>
      <span role="status" className={pending || retry || account.state === 'admission-failed' ? styles.error : undefined}>
        {t(pending ? 'pending' : account.state === 'error' ? 'statusError' : account.state)}
      </span>
      {(pending || retry) && <Button variant="outline" size="sm" disabled={saving} onClick={() => { void controller.retryAccount(account.id) }}>
        {t(pending ? 'retryApply' : 'retry')}
      </Button>}
    </div>
    {account.failedDeliveries.length > 0 && <div className={styles.failed}>
      <strong>{t('failedItems')} · {account.failedDeliveries.length}</strong>
      <p className={styles.hint}>{t('retryHint')}</p>
      {account.failedDeliveries.map(id => <div key={id} className={styles.row}>
        <bdi>{id}</bdi><Button size="sm" variant="outline" disabled={saving || pending || retry}
          onClick={() => { void controller.retryDelivery(account.id, id) }}>{t('retryItem')}</Button>
      </div>)}
    </div>}
    <form onSubmit={async event => {
      event.preventDefault()
      if (saving || !validatePolicy(event.currentTarget)) return
      setSubmitting(true)
      try {
        const saved = await controller.update({ id: account.id, ...toPolicy(data), enabled: data.enabled,
          allowSending: data.allowSending, autoReply: data.allowSending && data.autoReply })
        if (saved) setDraft(current => current === draft ? null : current)
      } finally {
        setSubmitting(false)
      }
    }}>
      <label className={styles.check}><input type="checkbox" name="enabled" checked={data.enabled} disabled={saving || (!account.configured && !data.enabled)}
        onChange={e => set({ enabled: e.target.checked })} />{t('enabled')}</label>
      <PolicyFields t={t} draft={data} set={set} disabled={saving} ding={ding} />
      <div className={styles.checks}>
        <label className={styles.check}><input type="checkbox" name="allowSending" checked={data.allowSending} disabled={saving}
          onChange={e => set({ allowSending: e.target.checked, autoReply: e.target.checked && data.autoReply })} />{t('sending')}</label>
        <label className={styles.check}><input type="checkbox" name="autoReply" checked={data.autoReply} disabled={saving || !data.allowSending}
          onChange={e => set({ autoReply: e.target.checked })} />{t('autoReply')}</label>
      </div>
      <p className={styles.hint}>{t(data.allowSending ? 'sendingHint' : 'requiresSending')}</p>
      <div className={styles.actions}><Button type="submit" variant="primary" disabled={saving}>{t('savePolicy')}</Button></div>
      {(!changed || state.notice?.failed) && <Notice state={state} target={account.id} t={t} />}
    </form>
  </section>
}

function DingEditor({ t, state, controller }: Section) {
  const [draft, setDraft] = useState(() => draftFor())
  const [invalid, setInvalid] = useState<{ field: string; reason: ChannelLocaleKey } | null>(null)
  const fieldError = (name: string) => invalid?.field === name && <span role="alert" className={styles.error}>{t(invalid.reason)}</span>
  return <section className={styles.section}>
    <h3>{t('ding')}</h3>
    <form noValidate onSubmit={event => {
      event.preventDefault()
      if (state.saving) return
      const form = event.currentTarget
      const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement
      const id = input('id').value.trim(), clientId = input('clientId').value.trim(), secret = input('clientSecret')
      const account = state.accounts.find(item => item.id === (id.startsWith('dingtalk:') ? id : 'dingtalk:' + id))
      const fail = (field: string, reason: ChannelLocaleKey) => { setInvalid({ field, reason }); input(field).focus() }
      if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(id)) return fail('id', 'invalidId')
      if (!clientId) return fail('clientId', 'missingKey')
      if (!secret.value.trim() && !account?.configured) return fail('clientSecret', 'missingSecret')
      if (!validatePolicy(form)) return
      const clientSecret = secret.value.trim()
      secret.value = ''
      void controller.saveDingTalk({ id, clientId, clientSecret, ...toPolicy(draft) })
    }} onInput={() => setInvalid(null)}>
      <div className={styles.grid}>
        <label className={styles.field}>{t('accountId')}<input name="id" defaultValue="default" required maxLength={100} disabled={state.saving} />{fieldError('id')}</label>
        <label className={styles.field}>{t('clientId')}<input name="clientId" required maxLength={256} autoComplete="off" disabled={state.saving} />{fieldError('clientId')}</label>
      </div>
      <label className={styles.field}>{t('secret')}<input name="clientSecret" type="password" autoComplete="new-password" disabled={state.saving} />{fieldError('clientSecret')}</label>
      <p className={styles.hint}>{t('secretHint')}</p>
      <PolicyFields t={t} draft={draft} set={part => setDraft({ ...draft, ...part })} disabled={state.saving} ding />
      <Button type="submit" variant="outline" disabled={state.saving || state.loading}>{t('save')}</Button>
      <Notice state={state} target="ding" t={t} />
    </form>
  </section>
}

function WeixinEditor({ t, state, controller }: Section) {
  const { login, loginBusy, interrupted } = state
  const active = liveLogin(login)
  return <section className={styles.section}>
    <div className={styles.row}>
      <h3>{t('weixin')}</h3>
      <div className={styles.actions}>
        {interrupted && <Button variant="primary" onClick={() => controller.resume()}>{t('resume')}</Button>}
        <Button variant="outline" disabled={loginBusy || (active && !interrupted)} onClick={() => { void controller.start() }}>{t('qrStart')}</Button>
        {(loginBusy || active) && <Button disabled={login?.state === 'saving'} onClick={() => { void controller.cancel() }}>{t('qrCancel')}</Button>}
      </div>
    </div>
    {state.loginError && <div className={styles.error} role="alert">{t(state.loginError)}</div>}
    {login && <div aria-live="polite">
      {login.image && <img className={styles.qr} src={login.image} alt={t('qrAlt')} width={256} height={256} />}
      {interrupted ? <p role="alert" className={styles.error}>{t('interrupted')}</p> : <p role="status">{t(statusKeys[login.state])}</p>}
      {login.state === 'verification-required' && !interrupted && <form className={styles.actions} onSubmit={event => {
        event.preventDefault()
        const form = event.currentTarget, code = String(new FormData(form).get('code') ?? '')
        form.reset()
        void controller.verify(code)
      }}>
        <label className={styles.field}>{t('verify')}<input name="code" inputMode="numeric" pattern="[0-9]{1,12}" maxLength={12} autoComplete="one-time-code" required disabled={loginBusy} /></label>
        <Button type="submit" disabled={loginBusy}>{t('verifySubmit')}</Button>
      </form>}
    </div>}
  </section>
}

export function ChannelsSection(props: ChannelsSectionProps) {
  const { controller, t } = props
  const state = props.usePage(snapshot => snapshot)
  useEffect(() => { void controller.refresh() }, [controller])
  const common = { t, state, controller }
  return <div className={styles.root}>
    <p className={styles.intro}>{t('intro')}</p>
    <div className={styles.row}>
      <h3>{t('accountList')}</h3>
      <Button size="sm" variant="outline" disabled={state.saving} onClick={() => { void controller.refresh(true) }}>{t('refresh')}</Button>
    </div>
    {state.readFailed && <p role="alert" className={styles.error}>{t('readFailed')}</p>}
    {state.loading && <p role="status">{t('loading')}</p>}
    {!state.loading && !state.readFailed && !state.accounts.length && <p className={styles.hint}>{t('noAccounts')}</p>}
    {state.accounts.map(account => <AccountEditor key={account.id} account={account} {...common} />)}
    <WeixinEditor {...common} />
    <DingEditor {...common} />
  </div>
}
