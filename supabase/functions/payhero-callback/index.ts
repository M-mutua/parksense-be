import { adminClient, isUuid, reconcilePayment, requiredEnv } from '../_shared/payhero.ts'

function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/**
 * PayHero webhook. The body is NOT trusted: it only tells us which payment to
 * look at. The outcome comes from asking PayHero directly (reconcilePayment).
 */
Deno.serve(async (req) => {
  const secret = new URL(req.url).searchParams.get('secret') ?? ''
  if (!sameSecret(secret, requiredEnv('PAYHERO_CALLBACK_SECRET'))) {
    return new Response('Forbidden', { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const paymentId = body?.response?.ExternalReference
  if (!isUuid(paymentId)) return new Response('ok')

  try {
    await reconcilePayment(adminClient(), paymentId)
  } catch (_error) {
    console.error('callback reconcile failed')
    return new Response('retry', { status: 500 })
  }
  return new Response('ok')
})
