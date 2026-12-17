export const donationUrl = 'https://donate.stripe.com/aFa28sd199jZ5Yubdnew800'

// One-time USD amounts in integer cents, shared by the checkout form and host.
export const supportPresets = [500, 1000, 2500] as const
export const supportMin = 100
export const supportMax = 50000
export type SupportStatus = { enabled: boolean; test: boolean }
export type SupportPayment = { status: 'paid' | 'pending' | 'expired'; amount: number }
export type SupportCheckout = { url: string }

export function supportValue(value: string) {
  const parts = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(value.trim())
  if (!parts) return
  const total = Number(parts[1]) * 100 + Number((parts[2] || '').padEnd(2, '0'))
  if (total >= supportMin && total <= supportMax) return total
}
export function stripeDestination(value: string) {
  try {
    if (!value.startsWith('https://checkout.stripe.com/c/pay/') || /[\s\\\p{Cc}]/u.test(value)) return false
    const url = new URL(value)
    return (
      url.origin === 'https://checkout.stripe.com' &&
      url.pathname.startsWith('/c/pay/') &&
      !url.username &&
      !url.password
    )
  } catch {
    return false
  }
}
