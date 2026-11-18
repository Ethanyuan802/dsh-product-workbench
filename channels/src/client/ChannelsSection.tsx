/** Settings UI uses injected controller state and keeps password drafts only in its form. */
import { useEffect } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type { ChannelSettingsController } from './controller.ts'
import type { ChannelLocaleKey } from './locales.ts'
import type { AccountView, LoginView } from '../types.ts'
import styles from './ChannelsSection.module.css'

/** Registration face consumed by the settings renderer. */
export interface ChannelsSectionInjected {
  hooks: { page: ChannelSettingsController['store'] }
  controller: Pick<ChannelSettingsController, 'refresh' | 'start' | 'cancel' | 'verify' | 'update' | 'saveDingTalk'>
  t: (key: ChannelLocaleKey) => string
}
/** Props after ui-renderer binds the observable snapshot. */
export type ChannelsSectionProps = InjectFace<ChannelsSectionInjected>
type Translate = ChannelsSectionProps['t']
const text = (value: FormDataEntryValue | null): string => typeof value === 'string' ? value : ''
const list = (value: FormDataEntryValue | null): string[] => text(value).split(/[,\n]/).map(item => item.trim()).filter(Boolean)
const statusKeys: Record<LoginView['state'], ChannelLocaleKey> = {
  waiting: 'waiting', scanned: 'scanned', 'verification-required': 'verificationRequired', saving: 'saving',
  confirmed: 'confirmed', expired: 'expired', blocked: 'blocked', cancelled: 'cancelled', error: 'error',
}

function PolicyFields({ t, account, disabled }: { t: Translate; account?: AccountView; disabled: boolean }) {
  return <>
    <label className={styles.field}>{t('senders')}<textarea name="allowFrom" defaultValue={account?.allowFrom.join('\n') ?? ''} disabled={disabled} rows={2} /></label>
    <p className={styles.hint}>{t('sendersHint')}</p>
    <label className={styles.field}>{t('groupPolicy')}<select name="groupPolicy" defaultValue={account?.groupPolicy ?? 'disabled'} disabled={disabled}>
      <option value="disabled">{t('disabledGroups')}</option><option value="allowlist">{t('allowlistGroups')}</option><option value="open">{t('openGroups')}</option>
    </select></label>
    <label className={styles.field}>{t('groups')}<textarea name="groupAllowFrom" defaultValue={account?.groupAllowFrom.join('\n') ?? ''} disabled={disabled} rows={2} /></label>
  </>
}

/** @param props - injected settings controller, snapshot hook and locale. @returns the owner-only channel settings form. */
export function ChannelsSection(props: ChannelsSectionProps) {
  const { controller, t } = props
  const state = props.usePage(snapshot => snapshot)
  useEffect(() => { void controller.refresh() }, [controller])
  const activeLogin = state.login && ['waiting', 'scanned', 'verification-required', 'saving'].includes(state.login.state)
  return <div className={styles.root}>
    <p>{t('intro')}</p>
    {state.failed && <p role="alert" className={styles.error}>{t('error')}</p>}
    {state.loading && <p role="status">{t('loading')}</p>}
    <section className={styles.section}>
      <h3>{t('weixin')}</h3>
      <div className={styles.actions}>
        <Button disabled={state.busy || Boolean(activeLogin)} onClick={() => { void controller.start() }}>{t('qrStart')}</Button>
        {(state.busy || activeLogin) && <Button disabled={state.login?.state === 'saving'} onClick={() => { void controller.cancel() }}>{t('qrCancel')}</Button>}
      </div>
      {state.login && <div aria-live="polite">
        {state.login.image && <img className={styles.qr} src={state.login.image} alt={t('qrAlt')} width={256} height={256} />}
        <p role="status">{t(statusKeys[state.login.state])}</p>
        {state.login.state === 'verification-required' && <form className={styles.actions} onSubmit={(event) => {
          event.preventDefault(); const form = event.currentTarget; const code = text(new FormData(form).get('code')); form.reset(); void controller.verify(code)
        }}>
          <label className={styles.field}>{t('verify')}<input name="code" inputMode="numeric" pattern="[0-9]{1,12}" maxLength={12} autoComplete="one-time-code" required disabled={state.busy} /></label>
          <Button type="submit" disabled={state.busy}>{t('verifySubmit')}</Button>
        </form>}
      </div>}
    </section>
    <section className={styles.section}>
      <h3>{t('ding')}</h3>
      <form onSubmit={(event) => {
        event.preventDefault(); const form = event.currentTarget, data = new FormData(form)
        const secret = text(data.get('clientSecret'))
        const secretField = form.elements.namedItem('clientSecret') as HTMLInputElement | null
        if (secretField) secretField.value = ''
        void controller.saveDingTalk({ id: text(data.get('id')), clientId: text(data.get('clientId')), clientSecret: secret,
          allowFrom: list(data.get('allowFrom')), groupPolicy: text(data.get('groupPolicy')) as AccountView['groupPolicy'], groupAllowFrom: list(data.get('groupAllowFrom')) })
      }}>
        <label className={styles.field}>{t('accountId')}<input name="id" defaultValue="default" required maxLength={100} disabled={state.busy} /></label>
        <label className={styles.field}>{t('clientId')}<input name="clientId" required maxLength={256} autoComplete="off" disabled={state.busy} /></label>
        <label className={styles.field}>{t('secret')}<input name="clientSecret" type="password" autoComplete="new-password" disabled={state.busy} /></label>
        <p className={styles.hint}>{t('secretHint')}</p>
        <PolicyFields t={t} disabled={state.busy} />
        <Button type="submit" disabled={state.busy}>{t('save')}</Button>
      </form>
    </section>
    <div className={styles.actions}><Button disabled={state.busy} onClick={() => { void controller.refresh() }}>{t('refresh')}</Button></div>
    {!state.loading && state.accounts.length === 0 && <p>{t('noAccounts')}</p>}
    {state.accounts.map(account => <section className={styles.section} key={account.id}>
      <h3>{account.kind === 'weixin' ? t('weixin') : t('ding')} · {account.id}</h3>
      <p role="status">{t(account.configured ? 'configured' : 'missing')} · {t(account.state === 'error' ? 'statusError' : account.state)}</p>
      <form key={JSON.stringify(account)} onSubmit={(event) => {
        event.preventDefault(); const data = new FormData(event.currentTarget)
        void controller.update({ id: account.id, enabled: data.get('enabled') === 'on', allowSending: data.get('allowSending') === 'on',
          autoReply: data.get('autoReply') === 'on',
          allowFrom: list(data.get('allowFrom')), groupPolicy: text(data.get('groupPolicy')) as AccountView['groupPolicy'], groupAllowFrom: list(data.get('groupAllowFrom')) })
      }}>
        <PolicyFields t={t} account={account} disabled={state.busy} />
        <label className={styles.check}><input type="checkbox" name="enabled" defaultChecked={account.enabled} disabled={state.busy || !account.configured} />{t('enabled')}</label>
        <label className={styles.check}><input type="checkbox" name="allowSending" defaultChecked={account.allowSending} disabled={state.busy} />{t('sending')}</label>
        <label className={styles.check}>
          <input type="checkbox" name="autoReply" defaultChecked={account.autoReply === true} disabled={state.busy} />
          {t('autoReply')}
        </label>
        <p className={styles.hint}>{t('sendingHint')}</p>
        <Button type="submit" disabled={state.busy}>{t('savePolicy')}</Button>
      </form>
    </section>)}
  </div>
}
