import * as React from 'react'

// The inline vector artwork is shared with the approved home prototype.
export function Illustration() {
  const prefix = 'ph-' + React.useId().replace(/:/g, '') + '-'
  return <svg viewBox="0 0 360 222" width="360" height="222" fill="none" aria-hidden="true" className="ph-illustration">
    <defs>
    <linearGradient id={prefix + "card"} x1=".15" y1="0" x2=".9" y2="1"><stop stopColor="#fcfdff"/><stop offset="1" stopColor="#eeefff"/></linearGradient>
    <linearGradient id={prefix + "lav"} x1=".12" y1="0" x2=".6" y2="1"><stop stopColor="#b4a8ff"/><stop offset=".68" stopColor="#8b78ef"/><stop offset="1" stopColor="#7060e1"/></linearGradient>
    <linearGradient id={prefix + "mint"} x1=".15" y1=".1" x2=".85" y2="1"><stop stopColor="#50e8bd"/><stop offset="1" stopColor="#11ab89"/></linearGradient>
    <linearGradient id={prefix + "wing"} x1=".12" y1="0" x2=".7" y2="1"><stop stopColor="#71c4ff"/><stop offset="1" stopColor="#2674f9"/></linearGradient>
    <linearGradient id={prefix + "rowhead"}><stop stopColor="#8576f7"/><stop offset="1" stopColor="#a999ff"/></linearGradient>
    <filter id={prefix + "sh"} x="-55%" y="-65%" width="220%" height="240%"><feDropShadow dx="1" dy="10" stdDeviation="10" floodColor="#5752ae" floodOpacity=".18"/></filter>
    <filter id={prefix + "shadow"} x="-40%" y="-60%" width="190%" height="250%"><feDropShadow dx="0" dy="4" stdDeviation="3" floodColor="#4839aa" floodOpacity=".17"/></filter>
    <pattern id={prefix + "dots"} width="11" height="11" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.05" fill="#a49dfb" opacity=".42"/></pattern>
    </defs>
    <ellipse cx="209" cy="121" rx="123" ry="83" transform="rotate(-22 209 121)" fill="#dfdcff" opacity=".58"/>
    <path d="M25 174 286 23M34 208 340 30M140 215 347 94" stroke="white" strokeWidth="1" opacity=".48"/>
    <rect x="249" y="34" width="83" height="73" fill={"url(#" + prefix + "dots)"}/><rect x="57" y="139" width="77" height="56" fill={"url(#" + prefix + "dots)"}/>
    <g transform="rotate(12 202 111)" filter={"url(#" + prefix + "sh)"}>
    <rect x="130" y="39" width="151" height="143" rx="15" fill="#7162d6"/>
    <rect x="130" y="35" width="151" height="143" rx="15" fill={"url(#" + prefix + "lav)"} stroke="#b5a9fa" strokeWidth="1.5"/>
    <path d="M155 55h62M155 65h78" stroke="#d4cdff" strokeWidth="4" strokeLinecap="round"/>
    </g>
    <g transform="rotate(-10 185 115)" filter={"url(#" + prefix + "sh)"}>
    <rect x="106" y="41" width="151" height="146" rx="15" fill="#b4aaf3"/>
    <rect x="105" y="37" width="151" height="146" rx="15" fill={"url(#" + prefix + "card)"} stroke="#fff" strokeWidth="2"/>
    <rect x="121" y="55" width="47" height="6" rx="3" fill="#7564e9"/>
    <rect x="121" y="68" width="79" height="4" rx="2" fill="#d7d3f8"/>
    <circle cx="230" cy="59" r="3" fill="#b3abfb"/><circle cx="220" cy="59" r="3" fill="#d2ccfd"/>
    <rect x="120" y="85" width="120" height="80" rx="5" fill="#fff" stroke="#d7d5f9"/>
    <path d="M120 90a5 5 0 0 1 5-5h110a5 5 0 0 1 5 5v12H120Z" fill={"url(#" + prefix + "rowhead)"}/>
    <path d="M120 118h120m-120 16h120m-120 16h120M143 102v63m55-63v63" stroke="#d6d5fa" strokeWidth="1.4"/>
    <path d="M143 85v17m55-17v17" stroke="#ffffff" opacity=".45"/>
    <rect x="144" y="119" width="53" height="14" fill="#e9e6ff"/>
    <path d="m128 109 2.3 2.5 4.8-5m-7.1 18.5 2.3 2.5 4.8-5m-7.1 18.5 2.3 2.5 4.8-5" stroke="#7b6af6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M153 110h23m-23 16h32m-32 16h19m-19 16h26m28-48h17m-17 16h13" stroke="#c1bafd" strokeLinecap="round" strokeWidth="3.5"/>
    </g>
    <path d="M20 121c33 23 65 9 55-8-11-19-42 4-15 25 22 17 54-15 49-51" stroke="#8a82ee" strokeDasharray="4.2 5.4" strokeWidth="2.1" strokeLinecap="round"/>
    <g filter={"url(#" + prefix + "shadow)"} transform="rotate(-6 80 70)">
    <path d="m40 60 83-29-38 76-10-31Z" fill={"url(#" + prefix + "wing)"}/>
    <path d="m75 76 48-45-37 76Z" fill="#4364e3"/><path d="m75 76 48-45-40 52-2 17Z" fill="#a2d5ff"/>
    <path d="M40 60 123 31 75 76Z" fill={"url(#" + prefix + "wing)"}/><path d="M83 83 123 31 103 101Z" fill="#72baff"/>
    <path d="M43 60 122 31" stroke="#aedbff" strokeWidth="1.6" strokeLinecap="round"/>
    </g>
    <g filter={"url(#" + prefix + "shadow)"}><circle cx="253" cy="153" r="30" fill="#218e85"/><circle cx="253" cy="150" r="30" fill={"url(#" + prefix + "mint)"} stroke="#ecfffa" strokeWidth="3"/>
    <path d="m240 151 8 8 17-18" stroke="#fff" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"/></g>
    <path d="M301 87q1 11 12 12-11 1-12 12-1-11-12-12 11-1 12-12Z" fill="#877af2"/><path d="M103 161q1 10 11 11-10 1-11 11-1-10-11-11 10-1 11-11Z" fill="#b6a6ff"/><circle cx="164" cy="19" r="3" fill="#a69dfa"/><circle cx="316" cy="140" r="3.4" fill="#9a93ed"/>
    </svg>
}

export function DingIcon() {
  return <svg viewBox="0 0 24 24" className="ph-ding" aria-hidden="true"><path fill="#168bff" d="M2 4.5C2 2.85 3.4 1.5 5 1.5h14c1.7 0 3 1.35 3 3V19a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3Z"/><path d="m5.6 5.3 12.1 3.2c.7.2.9.6.5 1.4l-2.8 4.5h2.1l-5.2 5.9 1-4.1h-2.6l1-2.1-2.7-.5q-1-.2-1.7-2l5.6.7-5.2-2q-.7-.3-1.3-2.1l7 1.7-6.2-2.5Q6 7 5.6 5.3" fill="#fff"/></svg>
}

export function FileIcon({ file }) {
  const extension = file.name.split('.').pop().toLowerCase()
  const type = ({ xlsx:'xls', xlsm:'xls', docx:'doc', pptx:'ppt', pdf:'pdf' })[extension] || extension.slice(0, 3)
  return <span className="ph-file-type" data-type={type} aria-hidden="true">
    <svg viewBox="0 0 31 36" fill="none"><path d="M7 1h12l9 9v21c0 2-1.7 3.5-3.5 3.5H7c-2 0-3.5-1.5-3.5-3.5V4.5C3.5 2.5 5 1 7 1Z" fill="currentColor" opacity=".11"/><path d="M7 1h12l9 9v21c0 2-1.7 3.5-3.5 3.5H7c-2 0-3.5-1.5-3.5-3.5V4.5C3.5 2.5 5 1 7 1Z" stroke="currentColor" strokeWidth="1.3"/><path d="M19 1v6a3 3 0 0 0 3 3h6" fill="currentColor" opacity=".75"/><path d="M9 14h13M9 18h9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity=".6"/></svg>
    <b data-label={type.toUpperCase()} />
  </span>
}

const marks = {
  fill: <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M3 15h18M9 9v12m6-12v12" /></>,
  'task-weekly': <path d="M12 2H5a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M13 2v5h5M13 2l5 5M6 18h3m3-4 6-6q2-1 3 1t-1 3l-5 5-4 1Z" />,
  'task-requirements': <path d="m3 7 2 2 4-4M13 6h8M13 12h8M3 16l2 2 4-4m4 4h8" />,
  'task-roadmap': <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 2v5M16 2v5M8 14h.2m3.8 0h.2m3.8 0h.2M8 17h.2m3.8 0h.2m3.8 0h.2" /></>,
  'task-competition': <path d="m3 14 7-8 3 4 8-7M5 18v3m5-7v7m5-5v5m5-11v11" />,
  search: <><circle cx="10.5" cy="10.5" r="8" /><path d="m16.5 16.5 5 5" /></>,
  arrow: <path d="M4 12h16m-7-7 7 7-7 7" />,
}

export function HomeIcon({ name, size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{marks[name]}</svg>
}
