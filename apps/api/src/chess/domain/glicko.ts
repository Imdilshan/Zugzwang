export type Skill = { rating: number, rd: number, volatility: number }
export const algorithm = 'scalachess-18.1.1-lila-20261218'
const gain = { ULTRABULLET: 1.01, BULLET: 1.01, BLITZ: 1.01, RAPID: 1.025, CLASSICAL: 1.02 }
const scale = 173.7178
const clamp = (rd: number) => Math.max(45, Math.min(500, rd))

export function categoryFor(baseSeconds: number, incrementSeconds: number): keyof typeof gain {
  const seconds = baseSeconds + 40 * incrementSeconds
  if (seconds < 30) return 'ULTRABULLET'
  if (seconds < 180) return 'BULLET'
  if (seconds < 480) return 'BLITZ'
  if (seconds < 1500) return 'RAPID'
  return 'CLASSICAL'
}

export function preview(player: Skill & { ratedAt: Date | null }, at: Date) {
  const elapsed = player.ratedAt ? Math.max(0, at.getTime() - player.ratedAt.getTime()) : 0
  const periods = elapsed * 0.21436 / 86400000
  const rd = clamp(Math.sqrt(player.rd ** 2 + periods * (scale * player.volatility) ** 2))
  return { rating: player.rating, rd, volatility: player.volatility, provisional: rd >= 110 }
}

function volatility(sigma: number, phi: number, variance: number, delta: number) {
  const tau = 0.75
  const origin = Math.log(sigma ** 2)
  const total = phi ** 2 + variance
  function f(x: number) {
    const exp = Math.exp(x)
    return exp * (delta ** 2 - total - exp) / (2 * (total + exp) ** 2) - (x - origin) / tau ** 2
  }

  let a = origin
  let b = delta ** 2 > total ? Math.log(delta ** 2 - total) : a - tau
  if (delta ** 2 <= total) {
    while (f(b) < 0) b -= tau
  }
  let fa = f(a)
  let fb = f(b)
  for (let i = 0; i < 1000; i++) {
    if (Math.abs(b - a) <= 1e-6) return Math.exp(a / 2)
    const c = a + (a - b) * fa / (fb - fa)
    const fc = f(c)
    if (fc * fb <= 0) {
      a = b
      fa = fb
    } else {
      fa /= 2
    }
    b = c
    fb = fc
  }
  throw new Error('Glicko volatility failed to converge')
}

// Both players already include elapsed inactivity in their preview.
function update(player: Skill, opponent: Skill, score: number, advantage: number, multiplier: number): Skill {
  const phi = player.rd / scale
  const g = 1 / Math.sqrt(1 + 3 * (opponent.rd / scale / Math.PI) ** 2)
  const expected = 1 / (1 + Math.exp(-g * (player.rating - opponent.rating + advantage) / scale))
  const variance = 1 / (g ** 2 * expected * (1 - expected))
  const residual = g * (score - expected)
  const sigma = volatility(player.volatility, phi, variance, variance * residual)
  const nextPhi = 1 / Math.sqrt(1 / phi ** 2 + 1 / variance)
  const change = scale * nextPhi ** 2 * residual
  const adjusted = change > 0 ? change * multiplier : change
  const rating = Math.max(400, player.rating + Math.max(-700, Math.min(700, adjusted)))
  return { rating, rd: clamp(scale * nextPhi), volatility: Math.min(0.1, sigma) }
}

export function rateGame(white: Skill, black: Skill, score: 0 | 0.5 | 1, category: keyof typeof gain) {
  return {
    white: update(white, black, score, 11.782457, gain[category]),
    black: update(black, white, 1 - score, -11.782457, gain[category]),
  }
}
