import * as React from 'react'
import { knownVersion, matches, pin } from './selection.js'

export function VersionChanges({ t, changes, selected, onSelect, disabled }) {
  if (!changes.length) return null
  return <div role="alert" className="pm-warning pm-changes">
    <strong>{t('scope.changed')}</strong>
    {changes.map(({file, current}) => <div key={file.path}>
      <bdi>{file.path}</bdi>
      <div>{t('was')} <bdi>{file.version || t('unknown')}</bdi> → {t('now')} <bdi>{current ? current.version || t('unknown') : t('gone')}</bdi></div>
      <div className="pm-row">
        {knownVersion(current) && <button type="button" disabled={disabled} className="pm-link"
          onClick={() => onSelect(selected.map(item => item === file ? {...pin(current), archived:file.archived} : item))}>{t('reselect')}</button>}
        <button type="button" disabled={disabled} className="pm-link"
          onClick={() => onSelect(selected.filter(item => item !== file))}>{t('remove')}</button>
      </div>
    </div>)}
  </div>
}

export function FileChecks({ t, files, selected, onSelect }) {
  return files.map(file => {
    const previous = selected.find(item => item.path === file.path)
    const known = knownVersion(file)
    function toggle(event) {
      if (!event.target.checked) onSelect(selected.filter(item => item !== previous))
      else if (!previous) onSelect([...selected, pin(file)])
      else onSelect(selected.map(item => item === previous ? {...pin(file), archived:previous.archived} : item))
    }
    return <label key={file.path}><input type="checkbox" checked={matches(previous, file)} disabled={!known}
      onChange={toggle} />
      <bdi>{file.path}</bdi>
      <span className="pm-muted">{t(known ? 'origin.' + (file.origin || 'unknown') : 'VERSION_UNKNOWN')}</span>
    </label>
  })
}
