import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

const PAYHERO_BASE = 'https://backend.payhero.co.ke/api/v2'

export const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

export function requiredEnv(name: string): string {
  const value = Deno.env.get(name)
  if (!value) throw new Error(`Missing secret ${name}`)
  return value
}

/** Service-role client. Server only: the key never reaches the browser. */
export function adminClient(): SupabaseClient {
  return createClient(requiredEnv('SUPABASE_URL'), requiredEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  })
}

function authHeader(): string {
  const token = btoa(`${requiredEnv('PAYHERO_API_USERNAME')}:${requiredEnv('PAYHERO_API_PASSWORD')}`)
  return `Basic ${token}`
}

export const isUuid = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)

/** Accepts 07XXXXXXXX, 01XXXXXXXX, 2547XXXXXXXX, +2547XXXXXXXX. Returns 0XXXXXXXXX or null. */
export function normalisePhone(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const digits = input.replace(/[\s\-()+]/g, '')
  const local = digits.startsWith('254') ? `0${digits.slice(3)}` : digits
  return /^0[17]\d{8}$/.test(local) ? local : null
}

export interface QueuedPayment {
  reference: string
  checkoutRequestId: string
}

export async function sendStkPush(args: {
  amount: number
  phone: string
  externalReference: string
  callbackUrl: string
}): Promise<QueuedPayment> {
  const response = await fetch(`${PAYHERO_BASE}/payments`, {
    method: 'POST',
    headers: { Authorization: authHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: Math.round(args.amount),
      phone_number: args.phone,
      channel_id: Number(requiredEnv('PAYHERO_CHANNEL_ID')),
      provider: 'm-pesa',
      external_reference: args.externalReference,
      customer_name: 'ParkSense driver',
      callback_url: args.callbackUrl,
    }),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body?.success || !body?.reference) {
    console.error('PayHero rejected the STK push', response.status)
    throw new Error('PayHero rejected the payment request')
  }
  return { reference: String(body.reference), checkoutRequestId: String(body.CheckoutRequestID ?? '') }
}

export type PayheroState = 'success' | 'failed' | 'pending'

export async function fetchTransactionState(reference: string): Promise<{ state: PayheroState; receipt: string }> {
  const response = await fetch(`${PAYHERO_BASE}/transaction-status?reference=${encodeURIComponent(reference)}`, {
    headers: { Authorization: authHeader() },
  })
  if (!response.ok) return { state: 'pending', receipt: '' }
  const body = await response.json().catch(() => null)
  const status = String(body?.status ?? '').toUpperCase()
  if (status === 'SUCCESS') {
    return { state: 'success', receipt: String(body?.provider_reference ?? body?.third_party_reference ?? '') }
  }
  if (status === 'FAILED') return { state: 'failed', receipt: '' }
  return { state: 'pending', receipt: '' }
}

/**
 * Ask PayHero for the real result of one of our payments and record it.
 * Used by the webhook and by polling, so a lost webhook never strands a driver.
 * Callers never supply the outcome: only PayHero's answer is trusted.
 */
export async function reconcilePayment(db: SupabaseClient, paymentId: string): Promise<string> {
  const { data: payment, error } = await db
    .from('payments')
    .select('status, payhero_reference')
    .eq('id', paymentId)
    .single()
  if (error || !payment) throw new Error('Unknown payment')
  if (payment.status !== 'pending' || !payment.payhero_reference) return payment.status

  const { state, receipt } = await fetchTransactionState(payment.payhero_reference)
  if (state === 'pending') return 'pending'

  const { data, error: completeError } = await db.rpc('complete_payment', {
    p_payment_id: paymentId,
    p_success: state === 'success',
    p_receipt: receipt,
    p_reason: state === 'failed' ? 'Payment was declined or cancelled' : null,
  })
  if (completeError) throw new Error('Could not record the payment result')
  return String(data)
}
