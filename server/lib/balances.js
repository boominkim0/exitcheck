import { isValidSolanaAddress } from '../../utils/exitmath.js'

export const WSOL_MINT = 'So11111111111111111111111111111111111111112'
export { USDC_MINT } from '../../utils/jupiter-quote.js'
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const STAKE_PROGRAM = 'Stake11111111111111111111111111111111111111'
const MINT_CHECK_LIMIT = 100
const MAX_U64 = 18446744073709551615n

// Keep raw integer strings for quotes. Convert to decimal only for display and USD math.
function mergeBalances(lamports, accounts) {
  const byMint = new Map()
  const nonTransferableMints = new Set()
  let skipped = false
  function add(mint, raw, decimals, native = false) {
    if (!isValidSolanaAddress(mint) || typeof raw !== 'string' || !/^\d{1,20}$/.test(raw) ||
        !Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
      skipped = true
      return
    }
    const units = BigInt(raw)
    if (!units) return
    const prev = byMint.get(mint)
    if (prev && prev.decimals !== decimals) { skipped = true; return }
    const total = units + BigInt(prev?.rawAmount ?? 0)
    byMint.set(mint, { mint, decimals, rawAmount: total.toString(), amount: Number(total) / 10 ** decimals,
      native: native || !!prev?.native })
  }
  if (lamports !== null) add(WSOL_MINT, lamports, 9, true)
  for (const account of accounts) {
    const info = account?.account?.data?.parsed?.info
    // The account extension reflects a restriction on the mint, including its other accounts.
    if (Array.isArray(info?.extensions) && info.extensions.some(item => item?.extension === 'nonTransferableAccount')) {
      nonTransferableMints.add(info.mint)
    }
    if (info?.state === 'frozen') {
      if (info.tokenAmount?.amount !== '0') skipped = true
      continue
    }
    add(info?.mint, info?.tokenAmount?.amount, info?.tokenAmount?.decimals)
  }
  const holdings = [...byMint.values()]
  for (const holding of holdings) {
    if (nonTransferableMints.has(holding.mint)) holding.nonTransferable = true
  }
  return { holdings, skipped }
}

const isSingleWholeToken = holding => holding.decimals === 0 && holding.rawAmount === '1'
const eligibleBalance = holding => !isSingleWholeToken(holding) || holding.mintSupply !== undefined

// Without mint data, the offline demo keeps the conservative single-unit filter.
export function collectBalances(lamports, accounts) {
  const { holdings, skipped } = mergeBalances(lamports, accounts)
  return { holdings: holdings.filter(eligibleBalance), skipped }
}

function wholeMintSupply(account) {
  if (account?.owner !== TOKEN_PROGRAM && account?.owner !== TOKEN_2022_PROGRAM) return null
  const parsed = account.data?.parsed
  const info = parsed?.info
  if (parsed?.type !== 'mint' || info?.decimals !== 0 || info.isInitialized !== true) return null
  const supply = info.supply
  // A balance of one needs a positive supply. Keep the exact RPC string.
  return typeof supply === 'string' && /^[1-9]\d{0,19}$/.test(supply) && BigInt(supply) <= MAX_U64 ? supply : null
}

async function checkSingleUnitSupplies(holdings, rpc) {
  const candidates = holdings.filter(isSingleWholeToken)
  if (!candidates.length) return null
  const batch = candidates.slice(0, MINT_CHECK_LIMIT)
  const omitted = { supplyOne: 0, unavailable: 0, overLimit: candidates.length - batch.length }
  let rows
  try {
    rows = await rpc('getMultipleAccounts', [batch.map(h => h.mint), { encoding: 'jsonParsed' }])
  } catch {
    // This extra lookup must not discard balances already read from the wallet.
  }
  // The reply identifies mints by position. Do not match a shortened list.
  if (!Array.isArray(rows) || rows.length !== batch.length) {
    omitted.unavailable = batch.length
  } else {
    for (const [i, holding] of batch.entries()) {
      const supply = wholeMintSupply(rows[i])
      if (supply === null) omitted.unavailable++
      else if (supply === '1') omitted.supplyOne++
      else holding.mintSupply = supply
    }
  }
  return omitted.supplyOne || omitted.unavailable || omitted.overLimit ? omitted : null
}

async function readTokenProgramAccount(address, program, rpc) {
  // The small header already confirms who controls the SOL. Only this address
  // needs a second read to distinguish a token account from a mint or multisig.
  let parsed
  try {
    const account = await rpc('getAccountInfo', [address, { encoding: 'jsonParsed' }])
    if (account?.owner === program) parsed = account.data?.parsed
  } catch {
    // Keep the balances already read even if the owner lookup failed.
  }
  if (parsed?.type === 'mint') return { type: 'mint' }
  if (parsed?.type !== 'account') return { type: 'other' }
  const info = parsed.info
  if ((info?.state === 'initialized' || info?.state === 'frozen') && isValidSolanaAddress(info.mint) &&
      isValidSolanaAddress(info.owner) && info.owner !== address) {
    return { type: 'account', ownerAddress: info.owner }
  }
  return { type: 'account' }
}

export async function readWalletBalances(owner, rpc) {
  const tokenAccounts = programId => rpc('getTokenAccountsByOwner', [owner, { programId }, { encoding: 'jsonParsed' }])
  const [nativeSol, splToken, token2022] = await Promise.allSettled([
    rpc('getAccountInfo', [owner, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }]),
    tokenAccounts(TOKEN_PROGRAM),
    tokenAccounts(TOKEN_2022_PROGRAM),
  ])
  const sources = { nativeSol, splToken, token2022 }
  const missingBalanceSources = Object.keys(sources).filter(source => sources[source].status === 'rejected')
  if (missingBalanceSources.length === 3) return null

  const account = nativeSol.status === 'fulfilled' ? nativeSol.value : null
  const isStakeAccount = account?.owner === STAKE_PROGRAM
  const isTokenProgram = account?.owner === TOKEN_PROGRAM || account?.owner === TOKEN_2022_PROGRAM
  const nativeLamports = nativeSol.status === 'fulfilled' && !isStakeAccount && !isTokenProgram ? (account?.lamports ?? '0') : null
  const { holdings, skipped } = mergeBalances(nativeLamports, [
    ...(splToken.status === 'fulfilled' ? splToken.value : []),
    ...(token2022.status === 'fulfilled' ? token2022.value : []),
  ])
  const [singleUnitOmissions, tokenProgramAccount] = await Promise.all([
    checkSingleUnitSupplies(holdings, rpc),
    isTokenProgram ? readTokenProgramAccount(owner, account.owner, rpc) : null,
  ])
  return { holdings: holdings.filter(eligibleBalance), nativeLamports,
    ...(isStakeAccount && { stakeAccountLamports: account.lamports }),
    ...(tokenProgramAccount && { tokenProgramAccount }),
    partial: missingBalanceSources.length > 0 || skipped, missingBalanceSources, skippedAccounts: skipped,
    ...(singleUnitOmissions && { singleUnitOmissions }) }
}
