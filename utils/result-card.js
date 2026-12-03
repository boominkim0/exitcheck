import { resultHeading } from './display.js'
import { translate } from './messages.js'

// Build a fresh canvas from text only. No page images, links or wallet metadata
// are copied into the PNG.
export function drawResultCard(canvas, data) {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D unavailable')
  const t = (key, values) => translate(data.language, key, values)
  const width = 960
  const inset = 52
  const contentWidth = width - inset * 2
  const family = '"Helvetica Neue", Arial, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK KR", "Noto Sans KR", system-ui, sans-serif'
  const lines = []
  let y = 50

  function add(text, size, color, weight = 400, after = 10) {
    const font = `${weight} ${size}px ${family}`
    ctx.font = font
    let line = ''
    // Keep the nonbreaking spaces used inside localized amounts.
    for (const word of text.split(/[ \t\r\n]+/u)) {
      const next = line ? line + ' ' + word : word
      if (line && ctx.measureText(next).width > contentWidth) {
        lines.push({ text: line, font, color, y })
        y += size * 1.4
        line = word
      } else line = next
    }
    lines.push({ text: line, font, color, y })
    y += size * 1.4 + after
  }

  const white = '#e8eefc', muted = '#b0beda', green = '#5fe39a'
  add('ExitCheck', 36, green, 700, 18)
  const heading = resultHeading(data, data.language)
  add(heading.title, 44, white, 700)
  add(heading.label, 26, muted)
  add(t(data.rounded ? 'roundedShare' : 'cardShare', { share: data.share }) + ' · ' + data.currency.toUpperCase(), 26, muted, 400, 28)
  if (data.empty) {
    add(data.empty, 29, white, 600)
  } else {
    add(t('listed'), 26, muted, 400, 0)
    add(data.listed, 42, white, 600, 18)
    if (data.onchain != null) {
      add(t('solanaOnly'), 26, muted, 400, 0)
      add(data.onchain, 42, green, 700, 18)
    }
    add(t(data.onchain != null ? 'withExchanges' : 'saleValue'), 26, muted, 400, 0)
    add(data.estimated, data.onchain != null ? 42 : 54, green, 700, 24)
    if (data.methodRows?.length) {
      add(t('methodsTitle'), 25, white, 600)
      for (const row of data.methodRows) add(row.label + ' · ' + row.amount, 24, muted)
    }
    if (data.difference) add(data.difference, 25, white)
  }
  add(data.coverage, 25, white)
  if (data.excludedListedNote) add(data.excludedListedNote, 25, white)
  const panelTop = y
  if (data.limited) {
    y += 16
    add(t('limited'), 26, '#ffc857', 700)
  }
  for (const note of data.coverageNotes ?? data.supplyNotes ?? []) add(note, 24, white)
  const panelBottom = y + 6
  if (data.limited) y = panelBottom + 18
  if (data.nativeFeeNote) add(data.nativeFeeNote, 24, muted)
  if (data.exchange) add(data.exchange, 24, muted)
  if (!data.practice) {
    add(t(data.refreshFailed ? 'refreshFailedAt' : 'checkedAt', { time: data.time }), 22, muted)
    if (data.oldestPriceNote) add(data.oldestPriceNote, 22, muted)
    add(t('cardNote'), 22, muted)
  }

  // Setting the bitmap dimensions resets the drawing state.
  canvas.width = width
  canvas.height = Math.ceil(y + 26)
  ctx.fillStyle = '#121b2e'
  ctx.fillRect(0, 0, width, canvas.height)
  ctx.fillStyle = green
  ctx.fillRect(0, 0, 12, canvas.height)
  if (data.limited) {
    ctx.fillStyle = '#302a20'
    ctx.fillRect(inset - 18, panelTop, contentWidth + 36, panelBottom - panelTop)
    ctx.fillStyle = '#ffc857'
    ctx.fillRect(inset - 18, panelTop, 4, panelBottom - panelTop)
  }
  ctx.textBaseline = 'top'
  for (const line of lines) {
    ctx.fillStyle = line.color
    ctx.font = line.font
    ctx.fillText(line.text, inset, line.y, contentWidth)
  }
  return canvas
}

export function saveResultCard(data) {
  const canvas = drawResultCard(document.createElement('canvas'), data)
  const url = canvas.toDataURL('image/png')
  if (!url.startsWith('data:image/png;base64,')) throw new Error('PNG unavailable')
  const link = document.createElement('a')
  link.download = 'ExitCheck.png'
  link.href = url
  document.body.append(link)
  try { link.click() } finally { link.remove() }
}
