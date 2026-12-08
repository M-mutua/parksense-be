import { adminClient, corsHeaders, isUuid, json, normalisePhone, requiredEnv, sendStkPush } from '../_shared/payhero.ts'

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const body = await req.json().catch(() => null)
  const ticketId = body?.ticket_id
  const phone = normalisePhone(body?.phone)
  if (!isUuid(ticketId)) return json({ error: 'Invalid ticket.' }, 400)
  if (!phone) return json({ error: 'Enter a valid Safaricom number, for example 0712345678.' }, 400)

  const db = adminClient()
  const { data, error } = await db.rpc('begin_payment', { p_ticket_id: ticketId, p_phone_last4: phone.slice(-4) })
  if (error) {
    if (error.message.includes('already pending')) {
      return json({ error: 'A payment prompt was just sent. Check your phone, or wait a minute and retry.' }, 409)
    }
    if (error.message.includes('not ready') || error.message.includes('Nothing to pay')) {
      return json({ error: 'This ticket is not ready for payment.' }, 409)
    }
    console.error('begin_payment failed')
    return json({ error: 'We could not start the payment. Please try again.' }, 500)
  }
  const payment = Array.isArray(data) ? data[0] : data
  const amount = Number(payment?.amount)
  if (!payment || !isUuid(payment.payment_id) || !Number.isFinite(amount) || amount <= 0) {
    console.error('begin_payment returned invalid data')
    return json({ error: 'We could not start the payment. Please try again.' }, 500)
  }

  try {
    // PAYHERO_CALLBACK_URL lets a custom domain forward to the payhero-callback function.
    const callbackBase = Deno.env.get('PAYHERO_CALLBACK_URL')
      || `${requiredEnv('SUPABASE_URL')}/functions/v1/payhero-callback`
    const callbackUrl = `${callbackBase}?secret=${encodeURIComponent(requiredEnv('PAYHERO_CALLBACK_SECRET'))}`
    const queued = await sendStkPush({
      amount,
      phone,
      externalReference: payment.payment_id,
      callbackUrl,
    })
    let { error: attachError } = await db.rpc('attach_payhero_ref', {
      p_payment_id: payment.payment_id,
      p_reference: queued.reference,
      p_checkout_request_id: queued.checkoutRequestId,
    })
    if (attachError) {
      ({ error: attachError } = await db.rpc('attach_payhero_ref', {
        p_payment_id: payment.payment_id,
        p_reference: queued.reference,
        p_checkout_request_id: queued.checkoutRequestId,
      }))
    }
    if (attachError) {
      console.error('attach_payhero_ref failed')
      return json({ error: 'We could not finish setting up the payment. Please try again.' }, 502)
    }
    return json({ payment_id: payment.payment_id, amount })
  } catch (_error) {
    await db.rpc('complete_payment', {
      p_payment_id: payment.payment_id,
      p_success: false,
      p_receipt: null,
      p_reason: 'Could not send the M-Pesa prompt',
    })
    return json({ error: 'We could not send the M-Pesa prompt. Please try again.' }, 502)
  }
})
