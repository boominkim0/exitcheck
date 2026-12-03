// Keep the last two successful checks only while this wallet is open.
export class WalletLookup {
  wallet = null
  previousWallet = null
  loading = false
  error = ''
  requestId = 0
  controller = null

  constructor(fetchWallet) {
    this.fetchWallet = fetchWallet
  }

  reset(wallet = null) {
    this.requestId++
    this.controller?.abort()
    this.controller = null
    if (wallet !== this.wallet || !wallet) this.previousWallet = null
    this.wallet = wallet
    this.loading = false
    this.error = ''
  }

  async check(address) {
    const sameWallet = this.wallet?.address === address
    if (sameWallet && this.loading) return
    const id = ++this.requestId
    this.controller?.abort()
    const controller = new AbortController()
    this.controller = controller
    if (!sameWallet) {
      this.previousWallet = null
      this.wallet = null
    }
    this.loading = true
    this.error = ''
    try {
      const result = await this.fetchWallet(address, controller.signal)
      if (id !== this.requestId) return
      if (result?.address !== address || !Array.isArray(result.tokens) ||
          typeof result.fetchedAt !== 'string' || !Number.isFinite(Date.parse(result.fetchedAt))) {
        throw new Error('Missing wallet result')
      }
      this.previousWallet = this.wallet
      this.wallet = result
    } catch (e) {
      if (id !== this.requestId) return
      this.error = (e?.response?.status ?? e?.statusCode) === 429 ? 'busyError' : 'walletError'
    }
    this.controller = null
    this.loading = false
    return id
  }
}
