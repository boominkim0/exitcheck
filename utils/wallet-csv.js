import { formatSaleAmount } from './display.js'
import { exclusionReason, saleMethod } from './exitmath.js'
import { messages } from './messages.js'
import { shortAddress } from './recent-wallets.js'
import { walletCoverage } from './wallet-coverage.js'

const columns = [
  'Symbol', 'Token address', 'Selected quantity', 'Method', 'Listed in total (USD)',
  'Solana estimate (USD)', 'Sale estimate (USD)', 'Listed outside total (USD)', 'Reason excluded',
  'Sale size (%)', 'Wallet', 'Last successful check (UTC)', 'Scan notes',
]

function csvCell(value) {
  if (value == null) return ''
  let text = String(value)
  // Token symbols come from market data. Keep formula-like text literal on import.
  if (/^[\s\u0000-\u001f]*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text)) text = "'" + text
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text
}

export function walletCsv(wallet, { portion, summary }) {
  const label = wallet.practice ? messages.en.practiceWallet : shortAddress(wallet.address)
  const checkedAt = wallet.fetchedAt ? new Date(wallet.fetchedAt).toISOString() : ''
  const notes = walletCoverage(wallet, 'en', { forCard: true }).notes.join(' ')
  const lines = [columns.join(',')]
  for (const [index, token] of wallet.tokens.entries()) {
    const sale = summary.exits[index]
    const method = saleMethod(sale)
    const reason = exclusionReason(token, sale, portion, wallet.practice)
    // Older results have only a decimal amount. Keep its numeric value without display abbreviations.
    const quantity = sale.rawAmount == null ? sale.amount : formatSaleAmount(sale, token.decimals, 'en').replaceAll(',', '')
    const cells = [
      token.symbol, token.mint, quantity, method && messages.en[method], method ? sale.value : null,
      method ? (sale.onchainReceived ?? sale.received) : null, method ? sale.received : null,
      sale.excludedListedUsd, reason && messages.en[reason], portion * 100, label, checkedAt, notes,
    ]
    lines.push(cells.map(csvCell).join(','))
  }
  return lines.join('\r\n') + '\r\n'
}

export function downloadWalletCsv(wallet, selectedSale) {
  const blob = new Blob(['\uFEFF', walletCsv(wallet, selectedSale)], { type: 'text/csv;charset=utf-8' })
  const link = document.createElement('a')
  const url = window.URL.createObjectURL(blob)
  try {
    link.href = url
    link.download = `ExitCheck-${wallet.practice ? 'practice' : 'wallet'}-${selectedSale.portion * 100}pct-USD.csv`
    document.body.append(link)
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000)
  }
}
