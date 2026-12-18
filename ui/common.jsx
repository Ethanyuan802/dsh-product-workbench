import * as React from 'react'

// Simple single-stroke marks; visible labels carry the meaning.
const paths = {
  'task-requirements': 'M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4M8 9h8M8 12h8M8 15h5',
  'task-competition': 'M4 8V4h4m8 0h4v4M4 16v4h4M15 15l5 5M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  'task-roadmap': 'M4 4h16v16H4zM7 8h5m-3 4h6m-3 4h5',
  'task-weekly': 'M4 6h16v14H4zM4 10h16M8 4v4m8-4v4M8 14h1m3 0h1m3 0h1M8 17h1m3 0h1',
  'material-product-delivery-plan': 'M7 17h9a3 3 0 0 0 0-6H8a3 3 0 1 1 0-6h9M7 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0M21 5a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  'material-rd-acceptance': 'M8 5H5v16h14V5h-3M9 3h6v4H9zM8 13l3 3 5-5',
  'material-product-progress-roadmap': 'M4 20V4m0 16h16M8 16v-2m5 2v-5m5 5V8M7 10l4-4 3 1 4-4',
  'material-product-launch-plan': 'M3 4h18M5 4v12h14V4M12 16v3m-4 2 4-2 4 2',
  open: 'M6 18 18 6M7 6h11v11',
  right: 'M9 5l7 7-7 7',
  down: 'M5 9l7 7 7-7',
  folder: 'M3 19V5h6l2 3h9v3m-17 8 3-8h16l-3 8z',
  file: 'M5 3h9l5 5v13H5zM14 3v5h5M9 12h6m-6 4h6',
  sheet: 'M5 3h9l5 5v13H5zM14 3v5h5M8 11h8v7H8zM8 14h8m-4-3v7',
  eye: 'M2 12Q12-3 22 12 12 27 2 12M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  refresh: 'M19 9A8 8 0 1 0 20 14M19 4v5h-5',
  add: 'M12 5v14M5 12h14',
}

export function Icon({ name, size = 16 }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width={size} height={size} fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name] || paths.file} />
  </svg>
}

export function FileName({ file }) {
  const [, stem, suffix] = /^(.*?)([_. -]?[vV]\d+(?:\.\d+)*\.[a-zA-Z0-9]+|\.[a-zA-Z0-9]+)$/u.exec(file.name) || [null, file.name, '']
  return <span className="pm-filename" title={file.path}><span>{stem}</span><span>{suffix}</span></span>
}

export function Modal({ title, close, closeLabel, children }) {
  const dialog = React.useRef(null)
  const id = React.useId()
  React.useLayoutEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])
  return <dialog ref={dialog} className="pm-dialog" aria-labelledby={id} onCancel={close}>
    <div className="pm-row pm-spread"><h2 id={id}>{title}</h2>
      <button type="button" className="pm-link" onClick={close}>{closeLabel}</button>
    </div>
    {children}
  </dialog>
}
