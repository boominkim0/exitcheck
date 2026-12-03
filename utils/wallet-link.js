import { SALE_PORTIONS } from './exitmath.js'

export function linkedSalePortion(search, address) {
  const params = new URLSearchParams(search)
  return params.get('w')?.trim() === address ? salePortion(params) : 1
}

export function linkedPracticePortion(search) {
  const page = walletPageFromSearch(search)
  return page.view === 'practice' ? page.portion : null
}

export function walletPageFromSearch(search) {
  const params = new URLSearchParams(search)
  const address = params.get('w')
  if (address) return { view: 'wallet', address: address.trim(), portion: salePortion(params) }
  if (!params.has('w') && params.getAll('practice').length === 1 && params.get('practice') === '1') {
    return { view: 'practice', portion: salePortion(params) }
  }
  return { view: 'home' }
}

function salePortion(params) {
  const sizes = params.getAll('sell')
  if (sizes.length !== 1) return 1
  return SALE_PORTIONS.find(portion => String(portion * 100) === sizes[0]) ?? 1
}

export function walletSearch(address, portion) {
  return saleSearch({ w: address }, portion)
}

export function practiceSearch(portion) {
  return saleSearch({ practice: '1' }, portion)
}

// Back should visit the previous screen, even after several sale-size changes.
export function updateWalletHistory({ location, history }, search) {
  if (location.search === search) return
  const current = walletPageFromSearch(location.search)
  const next = walletPageFromSearch(search)
  const url = location.pathname + search
  if (current.view === next.view && current.address === next.address) {
    history.replaceState(history.state, '', url)
  } else {
    const fromForm = current.view === 'home' && next.view === 'wallet'
    const state = fromForm ? { exitCheckFromForm: true } : null
    // A stopped lookup reuses its entry for the form. Its original home entry
    // is still one step back, even after several attempts.
    if (current.view === 'home' && history.state?.exitCheckFromForm) history.replaceState(state, '', url)
    else history.pushState(state, '', url)
  }
}

export function stopWalletHistory({ location, history }) {
  history.replaceState(history.state, '', location.pathname)
}

function saleSearch(query, portion) {
  const params = new URLSearchParams(query)
  if (portion !== 1 && SALE_PORTIONS.includes(portion)) {
    params.set('sell', String(portion * 100))
  }
  return '?' + params.toString()
}
